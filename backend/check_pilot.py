"""Exercise the fixed D2 cases and independent process restarts over the real transports."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

BACKEND = Path(__file__).resolve().parent
BIN = BACKEND / "target/debug"
FIXTURES = BACKEND.parent / "private/issue-1-demo-cases.json"
TOOLS = {"fill_form", "redact_document", "get_job_status"}
MARKER = "[GESCHWÄRZT]"


@contextmanager
def process(*command):
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
        try:
            yield child
        finally:
            stop(child)


def stop(child):
    if child.poll() is None:
        child.terminate()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(timeout=5)


def line(child):
    assert select.select([child.stdout], [], [], 10)[0], "child startup or RPC timed out"
    response = child.stdout.readline().strip()
    assert response, "child exited before replying"
    return response


class Mcp:
    def __init__(self, child):
        self.child = child
        self.sequence = 0
        self.rpc("initialize", {"protocolVersion": "2025-06-18"})
        self.send({"method": "notifications/initialized"})
        assert {item["name"] for item in self.rpc("tools/list")["tools"]} == TOOLS

    def send(self, message):
        self.child.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        self.child.stdin.flush()

    def rpc(self, method, params=None):
        self.sequence += 1
        self.send({"id": self.sequence, "method": method, "params": params or {}})
        response = json.loads(line(self.child))
        assert response["id"] == self.sequence
        return response["result"]

    def tool(self, name, **arguments):
        result = self.rpc("tools/call", {"name": name, "arguments": arguments})
        keys = {"content", "isError"} if result.get("isError") else {"content"}
        assert set(result) == keys, "unexpected MCP result fields"
        return check_tool_result(result)


def check_tool_result(result):
    assert result.get("structuredContent") is None and result.get("_meta") is None
    assert len(result["content"]) == 1, "unexpected MCP content blocks"
    block = result["content"][0]
    assert block["type"] == "text" and set(block) == {"type", "text"}
    if result.get("isError"):
        assert result["isError"] is True
        return block["text"]
    summary = json.loads(block["text"])
    assert set(summary) == {"job_id", "status"}
    return summary


class Browser:
    def __init__(self, child, runtime):
        self.url = line(child)
        self.opener = build_opener(ProxyHandler({}))
        self.token = None
        self.bootstrap = (runtime / "browser-token").read_text().strip()

    def request(self, path, body=None, **headers):
        headers = {"Origin": self.url, "Content-Type": "application/json", **headers}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        payload = json.dumps(body).encode() if body is not None else None
        request = Request(self.url + path, payload, headers)
        try:
            with self.opener.open(request, timeout=5) as response:
                return response.status, response.read().decode()
        except HTTPError as error:
            return error.code, error.read().decode()

    def login(self):
        status, reply = self.request("/login", {"token": self.bootstrap})
        assert status == 200
        self.token = json.loads(reply)["result"]["token"]

    def rpc(self, op, **kwargs):
        status, text = self.request("/api", {"op": op, **kwargs})
        reply = json.loads(text)
        assert status == 200 and reply["ok"], (status, reply)
        return reply["result"]


def ctl(runtime, *args, expect_ok=True):
    command = [BIN / "privacyguardctl", *args]
    env = {**os.environ, "PRIVACYGUARD_SOCKET": str(runtime / "operator.sock")}
    result = subprocess.run(command, env=env, text=True, capture_output=True, timeout=8)
    if expect_ok:
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)
    assert result.returncode != 0 and 'export_failed' in result.stderr


def wait_status(read_status, expected):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        status = read_status()
        if status["status"] == expected:
            return status
        assert status["status"] in {"queued", "running"}, status
        time.sleep(0.02)
    raise AssertionError(f"Job did not reach {expected}")


def tcp_request(port, **request):
    with socket.create_connection(("127.0.0.1", int(port)), timeout=5) as connection:
        connection.sendall(json.dumps(request).encode() + b"\n")
        return json.load(connection.makefile("rb"))


def assert_form(text, form, approved):
    model = form["expected"]
    target = form["model_input"].split("\nTARGET:\n", 1)[1]
    expected = {**model["fills"], **{label: model["ask_confirm"][label] for label in approved}}
    for label, value in expected.items():
        target = target.replace(f"{label}: ____", f"{label}: {value}")
    assert text == target


def assert_redaction(text, case):
    target = case["model_input"].split("\nTARGET:\n", 1)[1]
    for span in case["expected"]["redactions"]:
        target = target.replace(span["text"], MARKER, 1)
    assert text == target and text.count(MARKER) == 7


def run(runtime, fixtures):
    form, redaction = json.loads(fixtures.read_text())["cases"]
    daemon = [BIN / "privacyguardd", fixtures, runtime / "operator.sock", "0"]
    browser = [sys.executable, "-B", BACKEND / "browser.py", runtime / "operator.sock", "--port", "0"]
    with process(*daemon) as service, process(*browser) as ui:
        port = line(service).rsplit(":", 1)[1]
        client = Browser(ui, runtime)
        assert client.request("/")[0] == 200
        assert client.request("/api", {"op": "documents"})[0] == 401
        assert client.request("/login", {"token": client.bootstrap}, Origin="http://127.0.0.1:9")[0] == 403
        client.login()
        assert client.request("/api", {"op": "documents"}, Host="invalid.local")[0] == 403
        documents = {doc["mode"]: doc["document_id"] for doc in client.rpc("documents")}
        assert set(documents) == {"fill_form", "redact"}
        assert client.rpc("documents") == ctl(runtime, "documents")

        with process(BIN / "privacyguard-mcp", port) as mcp_process:
            mcp = Mcp(mcp_process)
            assert mcp.tool("fill_form", document_id="/private/demo") == "Invalid request."
            assert mcp.tool("get_job_status", job_id=str(uuid4())) == "Job unavailable."
            assert mcp.tool("get_job_status", job_id=str(uuid4()), path="local") == "Invalid request."
            job = mcp.tool("fill_form", document_id=documents["fill_form"])["job_id"]
            detail = wait_status(lambda: client.rpc("status", job_id=job), "needs_approval")
            fields = {item["label"]: item["field_id"] for item in detail["pending"]}
            assert set(fields) == set(form["expected"]["ask_confirm"])
            assert all(set(item) == {"label", "field_id"} for item in detail["pending"])
            assert detail["blocked"] == ["IBAN"]
            assert client.request("/download/" + job)[0] != 200
            for forbidden in ("documents", "jobs", "decide", "result", "export"):
                assert tcp_request(port, op=forbidden, job_id=job) == {"ok": False, "error": "invalid_request"}
            for forbidden in ("export", "approve", "resources/read"):
                assert mcp.tool(forbidden, job_id=job) == "Invalid request."
            assert mcp.tool("get_job_status", job_id=job)["status"] == "needs_approval"

            stop(ui)
            assert mcp.tool("get_job_status", job_id=job)["status"] == "needs_approval"
            birthday, income = fields["Geburtsdatum"], fields["Nettoeinkommen"]
            detail = ctl(runtime, "approve", job, birthday)
            assert [field["field_id"] for field in detail["pending"]] == [income]
            assert ctl(runtime, "skip", job, birthday) == detail
            assert ctl(runtime, "skip", job, income)["status"] == "completed"
            exported = runtime / "form.txt"
            ctl(runtime, "export", job, str(exported))
            assert exported.stat().st_mode & 0o777 == 0o600
            assert_form(exported.read_text(), form, {"Geburtsdatum"})

            with process(*browser) as restarted_ui:
                client = Browser(restarted_ui, runtime)
                client.login()
                assert client.rpc("result", job_id=job)["text"] == exported.read_text()
                assert client.request("/download/" + job) == (200, exported.read_text())
                assert client.request("/download/" + job, Origin="http://127.0.0.1:9")[0] == 403
                token, client.token = client.token, None
                assert client.request("/download/" + job)[0] == 401
                client.token = token

                second = client.rpc("start", mode="fill_form", document_id=documents["fill_form"])["job_id"]
                detail = wait_status(lambda: client.rpc("status", job_id=second), "needs_approval")
                assert ctl(runtime, "approve", second, birthday) == detail
                stop(mcp_process)
                assert client.rpc("status", job_id=second) == detail
                for field in detail["pending"]:
                    choice = "approve" if field["label"] == "Nettoeinkommen" else "skip"
                    client.rpc("decide", job_id=second, field_id=field["field_id"], decision=choice)
                assert_form(client.rpc("result", job_id=second)["text"], form, {"Nettoeinkommen"})
                redacted = client.rpc("start", mode="redact", document_id=documents["redact"])["job_id"]
                detail = wait_status(lambda: client.rpc("status", job_id=redacted), "completed")
                assert detail["redaction_count"] == 7
                assert_redaction(client.rpc("result", job_id=redacted)["text"], redaction)

                with process(BIN / "privacyguard-mcp", port) as restarted_mcp:
                    mcp = Mcp(restarted_mcp)
                    assert mcp.tool("get_job_status", job_id=second)["status"] == "completed"
                    third = mcp.tool("redact_document", document_id=documents["redact"])["job_id"]
                    wait_status(lambda: mcp.tool("get_job_status", job_id=third), "completed")
                    assert_redaction(client.rpc("result", job_id=third)["text"], redaction)
                    ctl(runtime, "export", third, str(exported), expect_ok=False)
                    assert_form(exported.read_text(), form, {"Geburtsdatum"})
                    assert ctl(runtime, "status", third)["error"] == "export_failed"
                    assert mcp.tool("get_job_status", job_id=third)["status"] == "failed"
                    assert client.request("/download/" + third)[0] != 200

                stop(service)
                with process(*daemon) as restarted_service:
                    line(restarted_service)
                    assert client.rpc("jobs") == []
                    current = {doc["mode"]: doc["document_id"] for doc in client.rpc("documents")}
                    assert not set(current.values()) & set(documents.values())

    original = json.loads(fixtures.read_text())
    original["cases"][0]["expected"]["fills"]["IBAN"] = "SYNTHETIC BLOCKED VALUE"
    original["cases"][1]["expected"]["redactions"][0]["text"] = "absent from document"
    bad_fixtures = runtime / "invalid.json"
    bad_fixtures.write_text(json.dumps(original))
    daemon[1] = bad_fixtures
    with process(*daemon) as service:
        port = line(service).rsplit(":", 1)[1]
        with process(BIN / "privacyguard-mcp", port) as mcp_process:
            mcp = Mcp(mcp_process)
            for doc in ctl(runtime, "documents"):
                tool = "fill_form" if doc["mode"] == "fill_form" else "redact_document"
                job = mcp.tool(tool, document_id=doc["document_id"])["job_id"]
                detail = wait_status(lambda: ctl(runtime, "status", job), "failed")
                assert detail["error"] == "invalid_model_output"
                assert mcp.tool("get_job_status", job_id=job)["status"] == "failed"
    print("PASS D2-34: Browser and MCP start; both field choices; stale decisions; blocked IBAN; exact export")
    print("PASS D2-36: Browser and MCP start; exactly seven ordered redactions; unchanged rest")
    print("PASS recovery: Browser and MCP restarts preserve jobs; daemon restart resets the registry")
    print("PASS boundary: anonymous HTTP, foreign Origin/Host, pending download and local operations over TCP refused")
    print("PASS failures: invalid model output and export collision report local failure; existing file preserved")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path)
    parser.add_argument("--fixtures", type=Path, default=FIXTURES)
    args = parser.parse_args()
    os.umask(0o077)
    if args.runtime:
        run(args.runtime.resolve(), args.fixtures.resolve())
    else:
        with tempfile.TemporaryDirectory(prefix="pg-pilot.", dir="/tmp") as directory:
            run(Path(directory).resolve(), args.fixtures.resolve())


if __name__ == "__main__":
    main()
