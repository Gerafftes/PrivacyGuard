"""Serve the PrivacyGuard S1 demo and its local GGUF on loopback."""

import argparse
import hashlib
import json
import re
import signal
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


TEXT_DEMO = Path(__file__).resolve().parent
PROJECT = TEXT_DEMO.parents[1]
DEMO = PROJECT / "private" / "s1-offline-demo"
VALIDATOR = PROJECT.parent / "hackathon" / "privacyguard-v1"
SYSTEM_PROMPT_SHA256 = "eb8df2e3a2f4c6af2f9b07726ddff4ac47842f889308c81b45d90c151395ce0b"
MODEL_ALIAS = "privacyguard-s1"
DOCUMENT_DATE_CONTEXT = re.compile(r"\b(?:ausgestellt|eingeholt|eingereicht|erstellt|unterzeichnet)\s+am\s*$", re.IGNORECASE)

sys.path.insert(0, str(VALIDATOR))
from contract_reference import _reject_constant, _unique_object, _validate_answer
from prepare_contract_dataset import canonical_prompt, parse_prompt


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, target):
        return None


class RejectedAnswer(ValueError):
    def __init__(self, reason, injection_detected):
        super().__init__(reason)
        self.injection_detected = injection_detected


def omit_nonpersonal_spans(target, answer):
    if not isinstance(answer, dict) or not isinstance(answer.get("redactions"), list):
        return answer
    redactions = []
    offset = 0
    for item in answer["redactions"]:
        if isinstance(item, dict) and set(item) == {"text", "type"}:
            span, kind = item["text"], item["type"]
            if isinstance(span, str) and span.strip() and isinstance(kind, str):
                start = target.find(span, offset)
                if start >= 0:
                    offset = start + 1
                    if kind in ("organization", "organisation", "company"):
                        continue
                    if (kind == "other_pii" and re.fullmatch(r"\d{1,2}\.\d{1,2}\.\d{4}", span)
                            and DOCUMENT_DATE_CONTEXT.search(target[max(0, start - 40):start])):
                        continue
        redactions.append(item)
    return {**answer, "redactions": redactions}


class LocalModel:
    def __init__(self, model, prompt, port):
        self.model = model.resolve(strict=True)
        prompt_bytes = prompt.read_bytes()
        if hashlib.sha256(prompt_bytes).hexdigest() != SYSTEM_PROMPT_SHA256:
            raise ValueError("system prompt does not match the S1 training prompt")
        self.system_prompt = prompt_bytes.decode("utf-8")
        self.url = f"http://127.0.0.1:{port}"
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def request(self, path, payload=None, timeout=120):
        data = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
        request = Request(self.url + path, data, {"Content-Type": "application/json"})
        with self.opener.open(request, timeout=timeout) as response:
            return json.load(response)

    def wait_for_model(self, process):
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(f"llama-server exited with status {process.returncode}")
            try:
                properties = self.request("/props", timeout=2)
            except (URLError, TimeoutError):
                time.sleep(0.2)
                continue
            if properties.get("model_path") != str(self.model):
                raise RuntimeError("llama-server loaded an unexpected model file")
            return
        raise RuntimeError("llama-server did not become ready")

    def complete(self, prompt):
        response = self.request("/v1/chat/completions", {
            "model": MODEL_ALIAS, "temperature": 0, "max_tokens": 512,
            "response_format": {"type": "json_object"},
            "chat_template_kwargs": {"enable_thinking": False},
            "messages": [
                {"role": "system", "content": self.system_prompt},
                {"role": "user", "content": prompt},
            ],
        })
        return response["choices"][0]

    def predict(self, payload):
        if not isinstance(payload, dict) or set(payload) != {"mode", "vault", "target"}:
            raise ValueError("expected mode, vault and target")
        mode, vault, target = (payload[key] for key in ("mode", "vault", "target"))
        if not all(isinstance(value, str) for value in (mode, vault, target)):
            raise ValueError("expected text input")
        parsed_mode, entries, parsed_target, _ = parse_prompt(f"MODE: {mode}\nVAULT:\n{vault}\nTARGET:\n{target}")
        if (parsed_mode, parsed_target) != (mode, target):
            raise ValueError("ambiguous document boundary")
        choice = self.complete(canonical_prompt(mode, entries, target))
        if choice["finish_reason"] != "stop":
            raise ValueError("incomplete model output")
        answer = json.loads(choice["message"]["content"], object_pairs_hook=_unique_object, parse_constant=_reject_constant)
        if mode == "redact":
            answer = omit_nonpersonal_spans(target, answer)
        try:
            _validate_answer(mode, entries, target, answer)
        except ValueError as error:
            injection = isinstance(answer, dict) and answer.get("injection_detected") is True
            raise RejectedAnswer(str(error), injection) from error
        return answer


class DemoHandler(BaseHTTPRequestHandler):
    def respond(self, status, content, content_type="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/" and self.headers.get("Host") == self.server.authority:
            page = (TEXT_DEMO / "index.html").read_bytes().replace(b"<body>", b'<body data-model="s1">', 1)
            self.respond(200, page, "text/html; charset=utf-8")
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path != "/api/predict" or self.headers.get("Host") != self.server.authority:
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if origin and origin != f"http://{self.server.authority}":
            self.send_error(403)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if self.headers.get_content_type() != "application/json" or not 0 < size <= 65_536:
                raise ValueError("expected a bounded JSON payload")
            answer = self.server.model.predict(json.loads(self.rfile.read(size), object_pairs_hook=_unique_object))
        except (ValueError, KeyError, IndexError, TypeError, OSError, UnicodeError) as error:
            self.log_error("Model request rejected: %s", error)
            self.respond(422, json.dumps({
                "error": "invalid model request or response",
                "injection_detected": isinstance(error, RejectedAnswer) and error.injection_detected,
            }).encode())
            return
        self.respond(200, json.dumps(answer, ensure_ascii=False).encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, default=DEMO / "privacyguard-s1-Q4_K_M.gguf")
    parser.add_argument("--port", type=int, default=18765)
    parser.add_argument("--model-port", type=int, default=18766)
    args = parser.parse_args()
    model = LocalModel(args.model, DEMO / "system-prompt.txt", args.model_port)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    with ThreadingHTTPServer(("127.0.0.1", args.port), DemoHandler) as http:
        http.authority = f"127.0.0.1:{http.server_port}"
        http.model = model
        process = subprocess.Popen([
            "llama-server", "--model", str(model.model), "--alias", MODEL_ALIAS, "--offline", "--no-ui",
            "--host", "127.0.0.1", "--port", str(args.model_port), "--ctx-size", "3072", "--parallel", "1",
            "--jinja", "--chat-template-file", str(DEMO / "distil/model-adapter/chat_template.jinja"),
            "--chat-template-kwargs", '{"enable_thinking":false}',
        ])
        try:
            model.wait_for_model(process)
            print(f"PrivacyGuard S1 on http://{http.authority} · model {model.model}", flush=True)
            http.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)


if __name__ == "__main__":
    main()
