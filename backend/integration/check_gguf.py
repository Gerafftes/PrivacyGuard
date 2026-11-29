"""Verify and exercise the local S1 Q4_K_M package with the existing PoC."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread


INTEGRATION = Path(__file__).resolve().parent
PROJECT = INTEGRATION.parents[1]
TEXT_DEMO = PROJECT / "apps/text-demo"
PRIVATE = PROJECT / "private"
DEMO = PRIVATE / "s1-offline-demo"
MODEL_PORT = 18766
APP_PORT = 18765
MODEL_NAME = "privacyguard-s1-Q4_K_M.gguf"
PACKAGE = {
    MODEL_NAME: "98d2c385061fef452a53a3996afc49d9c09809bfa416c079e85218e56092da7a",
    "system-prompt.txt": "eb8df2e3a2f4c6af2f9b07726ddff4ac47842f889308c81b45d90c151395ce0b",
    "distil/model-adapter/chat_template.jinja": "273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80",
}

sys.dont_write_bytecode = True
sys.path.insert(0, str(TEXT_DEMO))
from serve import DemoHandler, LocalModel, MODEL_ALIAS


class Probe(LocalModel):
    def complete(self, prompt):
        self.last_choice = super().complete(prompt)
        return self.last_choice


def prepare(run):
    checksums = {}
    for relative, expected in PACKAGE.items():
        target = run / Path(relative).name
        subprocess.run(["/bin/cp", "-c", str(DEMO / relative), str(target)], check=True)
        target.chmod(0o400)
        with target.open("rb") as file:
            actual = hashlib.file_digest(file, "sha256").hexdigest()
        if actual != expected:
            raise ValueError(f"SHA-256 mismatch for {target.name}")
        checksums[target.name] = actual
    return checksums


def check_cases(model):
    fixtures = json.loads((PRIVATE / "issue-1-demo-cases.json").read_text(encoding="utf-8"))["cases"]
    if sorted(fixture["source_test_row"] for fixture in fixtures) != [34, 36]:
        raise ValueError("expected the two synthetic fixtures D2-34 and D2-36")
    for fixture in fixtures:
        header, remainder = fixture["model_input"].split("\nVAULT:\n", 1)
        vault, target = remainder.split("\nTARGET:\n", 1)
        answer = model.predict({"mode": header.removeprefix("MODE: "), "vault": vault, "target": target})
        choice = model.last_choice
        raw = choice["message"]["content"]
        decoded = json.loads(raw)
        expected = fixture["expected"]
        raw_matches = decoded == expected
        normalized_matches = answer == expected
        print(f"D2-{fixture['source_test_row']}: raw exact {raw_matches}, validated exact {normalized_matches}", flush=True)
        yield {
            "d2_row": fixture["source_test_row"],
            "finish_reason": choice["finish_reason"],
            "raw_reply": raw,
            "raw_matches_expected": raw_matches,
            "removed_redactions": [span for span in decoded["redactions"] if span not in answer["redactions"]],
            "validated_reply": answer,
            "validated_matches_expected": normalized_matches,
        }


def check_browser(app, run, model):
    server = Thread(target=app.serve_forever, daemon=True)
    server.start()
    env = {**os.environ, "TMPDIR": str(run), "PRIVACYGUARD_GGUF": str(model.model)}
    try:
        with (run / "browser.log").open("w", encoding="utf-8") as log:
            return subprocess.run(["node", str(TEXT_DEMO / "check_offline.cjs")], cwd=run, env=env,
                                  stdout=log, stderr=subprocess.STDOUT, timeout=150).returncode
    finally:
        app.shutdown()
        server.join()


def main():
    local = INTEGRATION / "local"
    local.mkdir(mode=0o700, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="s1-q4-", dir=local))
    print(run, flush=True)
    checksums = prepare(run)
    executable = shutil.which("llama-server")
    if executable is None:
        raise RuntimeError("llama-server b11669 is required on PATH")
    executable = str(Path(executable).resolve())
    version = subprocess.check_output([executable, "--version"], stderr=subprocess.STDOUT,
                                      text=True, timeout=10).strip()
    if "build 11669, commit 620d2225c" not in version:
        raise RuntimeError(f"expected llama-server b11669 (620d2225c), got {version}")

    model = Probe(run / MODEL_NAME, run / "system-prompt.txt", MODEL_PORT)
    command = [
        executable, "--model", str(model.model), "--alias", MODEL_ALIAS, "--offline", "--no-ui",
        "--host", "127.0.0.1", "--port", str(MODEL_PORT), "--ctx-size", "3072", "--parallel", "1",
        "--jinja", "--chat-template-file", str(run / "chat_template.jinja"),
        "--chat-template-kwargs", '{"enable_thinking":false}',
    ]
    report = {"model_version": "PrivacyGuard S1 Q4_K_M", "llama_cpp_version": version,
              "sha256": checksums, "server_command": command, "cases": []}
    try:
        with ThreadingHTTPServer(("127.0.0.1", APP_PORT), DemoHandler) as app:
            app.authority = f"127.0.0.1:{APP_PORT}"
            app.model = model
            with (run / "llama-server.log").open("w", encoding="utf-8") as log:
                server = subprocess.Popen(command, cwd=run, stdout=log, stderr=subprocess.STDOUT)
                try:
                    model.wait_for_model(server)
                    report["loaded_model_path"] = str(model.model)
                    report["cases"].extend(check_cases(model))
                    report["browser_exit_code"] = check_browser(app, run, model)
                finally:
                    if server.poll() is None:
                        server.terminate()
                        try:
                            server.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            server.kill()
                            server.wait()
    finally:
        (run / "SMOKE.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    passed = all(case["validated_matches_expected"] for case in report["cases"]) and report["browser_exit_code"] == 0
    print("PASS" if passed else "FAIL", flush=True)
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
