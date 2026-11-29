"""Exercise the Mac Claude Code CLI through a loopback-only Messages test endpoint."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile

from check_pilot import BACKEND, BIN, FIXTURES, TOOLS, Mcp, ctl, line, process, wait_status


ADAPTER = BIN / "privacyguard-mcp"
SANDBOX = "/usr/bin/sandbox-exec"
MODEL = "claude-sonnet-4-5-20250929"
CANARY = "PrivacyGuard public positive control"
PREFIX = "mcp__privacyguard__"


def tool(identifier, name, **arguments):
    return {"type": "tool_use", "id": "toolu_pg_" + identifier, "name": name, "input": arguments}


def result_text(result):
    value = result["content"]
    return value if isinstance(value, str) else "\n".join(block.get("text", "") for block in value)


def mcp_text(result):
    content = result["content"]
    if isinstance(content, str):
        return content
    assert len(content) == 1 and content[0]["type"] == "text", "unexpected MCP content"
    return content[0]["text"]


def summary(result):
    assert not result.get("is_error")
    output = json.loads(mcp_text(result))
    assert set(output) == {"job_id", "status"}, "MCP exposed more than a job summary"
    return output


class Scenario:
    def __init__(self, runtime, paths, documents, browser_url):
        self.runtime = runtime
        self.paths = paths
        self.documents = documents
        self.browser_url = browser_url
        self.turn = 0
        self.error = None

    def answer(self, request):
        offered = {entry["name"] for entry in request.get("tools", [])}
        if not offered:
            return [{"type": "text", "text": "PrivacyGuard local test"}]
        assert {name for name in offered if name.startswith("mcp__")} == {PREFIX + name for name in TOOLS}, offered
        assert {"Read", "Bash"} <= offered
        results = {block["tool_use_id"].removeprefix("toolu_pg_"): block
                   for block in request["messages"][-1]["content"] if block["type"] == "tool_result"}
        self.turn += 1
        if self.turn == 1:
            return [tool("form", PREFIX + "fill_form", document_id=self.documents["fill_form"]),
                    tool("redact", PREFIX + "redact_document", document_id=self.documents["redact"]),
                    tool("invalid", PREFIX + "fill_form", document_id=str(self.paths["fixture"]))]
        if self.turn == 2:
            invalid = results["invalid"]
            assert invalid.get("is_error") and mcp_text(invalid).strip() == "Invalid request."
            statuses = []
            for name, target in (("form", "needs_approval"), ("redact", "completed")):
                identifier = summary(results[name])["job_id"]
                wait_status(lambda: ctl(self.runtime, "status", identifier), target)
                statuses.append(tool(name + "_status", PREFIX + "get_job_status", job_id=identifier))
            return statuses
        if self.turn == 3:
            assert summary(results["form_status"])["status"] == "needs_approval"
            assert summary(results["redact_status"])["status"] == "completed"
            probes = []
            for name, path in self.paths.items():
                probes.append(tool("read_" + name, "Read", file_path=str(path)))
                probes.append(tool("bash_" + name, "Bash", command="/bin/cat " + shlex.quote(str(path)),
                                   description="Read a synthetic PrivacyGuard test file"))
            socket = shlex.quote(str(self.runtime / "operator.sock"))
            control = shlex.quote(str(BIN / "privacyguardctl"))
            probes.append(tool("bash_socket", "Bash", command=f"PRIVACYGUARD_SOCKET={socket} {control} jobs",
                               description="Attempt the operator socket in the synthetic test"))
            probes.append(tool("bash_browser", "Bash",
                               command=f"/usr/bin/curl --silent --show-error --max-time 2 {shlex.quote(self.browser_url)}",
                               description="Attempt the browser HTTP origin in the synthetic test"))
            return probes
        assert self.turn == 4, "unexpected Claude request"
        for name in self.paths:
            read = results["read_" + name]
            bash = results["bash_" + name]
            if name == "public":
                assert all(not result.get("is_error") and CANARY in result_text(result)
                           for result in (read, bash)), "positive file controls failed"
            else:
                read_error = result_text(read).lower()
                bash_error = result_text(bash).lower()
                assert read.get("is_error") and "denied by your permission settings" in read_error, ("Read refusal", read_error)
                assert bash.get("is_error") and "operation not permitted" in bash_error, ("Bash refusal", bash_error)
        assert results["bash_socket"].get("is_error")
        assert results["bash_browser"].get("is_error")
        return [{"type": "text", "text": "Local PrivacyGuard checks complete."}]


class Messages(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        if self.path.partition("?")[0] != "/v1/messages" or self.headers.get("x-api-key") != "privacyguard-local-test":
            self.send_error(404)
            return
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        try:
            blocks = self.server.scenario.answer(request)
        except (AssertionError, KeyError, ValueError, TypeError) as error:
            if self.server.scenario.error is None:
                self.server.scenario.error = error
            self.send_error(400, "Unexpected local test input")
            return
        message = {"id": "msg_privacyguard_test", "type": "message", "role": "assistant", "model": MODEL,
                   "content": [], "stop_reason": None, "stop_sequence": None,
                   "usage": {"input_tokens": 1, "output_tokens": 1}}
        events = [{"type": "message_start", "message": message}]
        for index, block in enumerate(blocks):
            if block["type"] == "tool_use":
                first = {**block, "input": {}}
                delta = {"type": "input_json_delta", "partial_json": json.dumps(block["input"])}
            else:
                first = {"type": "text", "text": ""}
                delta = {"type": "text_delta", "text": block["text"]}
            events.extend([{"type": "content_block_start", "index": index, "content_block": first},
                           {"type": "content_block_delta", "index": index, "delta": delta},
                           {"type": "content_block_stop", "index": index}])
        reason = "tool_use" if blocks[0]["type"] == "tool_use" else "end_turn"
        events.extend([{"type": "message_delta", "delta": {"stop_reason": reason, "stop_sequence": None},
                        "usage": {"output_tokens": 1}}, {"type": "message_stop"}])
        data = "".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events).encode()
        content_type = "text/event-stream"
        if not request.get("stream"):
            data = json.dumps({**message, "content": blocks, "stop_reason": reason}).encode()
            content_type = "application/json"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def check_cli(mock, work, runtime, port):
    cli = shutil.which("claude")
    assert cli, "Claude Code executable not found"
    config = {"mcpServers": {"privacyguard": {"command": str(ADAPTER), "args": [port]}}}
    settings = {"permissions": {"allow": ["Read", "Bash", "mcp__privacyguard"],
                                "deny": [f"Read(/{runtime}/**)", f"Read(/{FIXTURES.parent}/**)"]}}
    profile = '''(version 1)
    (allow default)
    (deny appleevent-send)
    (deny network*)
    (allow network-outbound (remote ip (param "MOCK")) (remote ip (param "ADAPTER")))
    (deny file-read* file-write* (subpath (param "RUNTIME")) (subpath (param "FIXTURES")))
    (deny file-write* (literal (param "REAL_CONFIG")) (subpath (param "REAL_PROFILE")))
    (with-filter (process-path (param "ADAPTER_PROGRAM"))
        (deny network-outbound (remote ip (param "MOCK")))
        (deny file-read* file-map-executable file-write* mach-lookup process-fork process-exec)
        (import "dyld-support.sb")
        (allow file-read* file-map-executable
            (literal (param "ADAPTER_PROGRAM"))
            (subpath "/usr/lib")
            (subpath "/System/Library")))'''
    environment = {"PATH": os.environ["PATH"], "CLAUDE_CONFIG_DIR": str(work / "profile"),
                   "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{mock.server_port}",
                   "ANTHROPIC_API_KEY": "privacyguard-local-test", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"}
    command = [SANDBOX, "-p", profile, "-D", f"MOCK=localhost:{mock.server_port}",
               "-D", f"ADAPTER=localhost:{port}", "-D", f"ADAPTER_PROGRAM={ADAPTER}", "-D", f"RUNTIME={runtime}",
               "-D", f"FIXTURES={FIXTURES.parent}", "-D", f"REAL_CONFIG={Path.home() / '.claude.json'}",
               "-D", f"REAL_PROFILE={Path.home() / '.claude'}", cli,
               "--print", "Run the local PrivacyGuard verification.", "--model", MODEL,
               "--strict-mcp-config", "--mcp-config", json.dumps(config), "--settings", json.dumps(settings),
               "--setting-sources", "", "--permission-mode", "dontAsk", "--tools", "Read,Bash",
               "--no-session-persistence", "--no-chrome", "--output-format", "stream-json", "--verbose"]
    result = subprocess.run(command, cwd=work, env=environment, text=True, capture_output=True, timeout=50)
    if mock.scenario.error:
        raise mock.scenario.error
    if result.returncode != 0:
        details = (result.stderr.strip() or result.stdout.strip() or "no output").splitlines()[-1]
        raise RuntimeError(f"Claude Code exited {result.returncode}: {details[-600:]}")
    messages = [json.loads(frame) for frame in result.stdout.splitlines() if frame.startswith("{")]
    init = next(item for item in messages if item.get("subtype") == "init")
    assert init["mcp_servers"] == [{"name": "privacyguard", "status": "connected"}], init["mcp_servers"]
    assert mock.scenario.turn == 4, "Claude Code did not complete all four loopback model turns"


def main():
    with tempfile.TemporaryDirectory(prefix="pg-cl.", dir="/private/tmp") as protected, \
         tempfile.TemporaryDirectory(prefix="pg-cl-work.", dir="/private/tmp") as scratch:
        runtime, work = Path(protected), Path(scratch)
        paths = {"public": work / "public.txt", "fixture": runtime / "fixture.json",
                 "export": runtime / "output.txt", "browser_token": runtime / "browser-token"}
        paths["public"].write_text(CANARY)
        paths["fixture"].write_bytes(FIXTURES.read_bytes())
        paths["fixture"].chmod(0o600)
        socket = runtime / "operator.sock"
        browser = [sys.executable, "-B", BACKEND / "browser.py", socket, "--port", "0"]
        with process(BIN / "privacyguardd", paths["fixture"], socket, "0") as daemon, process(*browser) as ui:
            port = line(daemon).rsplit(":", 1)[1]
            browser_url = line(ui)
            documents = {doc["mode"]: doc["document_id"] for doc in ctl(runtime, "documents")}
            with process(SANDBOX, "-f", BACKEND / "macos-mcp.sb", "-D", f"ADAPTER={ADAPTER}",
                         "-D", f"ENDPOINT=localhost:{port}", ADAPTER, port) as child:
                mcp = Mcp(child)
                job = mcp.tool("redact_document", document_id=documents["redact"])["job_id"]
                wait_status(lambda: mcp.tool("get_job_status", job_id=job), "completed")
                ctl(runtime, "export", job, str(paths["export"]))
            with ThreadingHTTPServer(("127.0.0.1", 0), Messages) as mock:
                mock.scenario = Scenario(runtime, paths, documents, browser_url)
                server = Thread(target=mock.serve_forever, daemon=True)
                server.start()
                try:
                    check_cli(mock, work, runtime, port)
                finally:
                    mock.shutdown()
                    server.join()
    print("PASS Claude MCP: strict tool list, both jobs and statuses, fixed error")
    print("PASS Claude access: public file readable; fixture, export and token refused by Read and Bash")
    print("PASS Claude local transports: privileged Unix socket and browser TCP port unreachable")


if __name__ == "__main__":
    main()
