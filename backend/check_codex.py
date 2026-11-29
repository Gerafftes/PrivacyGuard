"""Verify the Mac Codex app-server and its isolated MCP subprocess against the pilot."""
import argparse
import json
import os
from pathlib import Path
import select
import shutil
import subprocess
import sys
import tempfile
import time
import tomllib

from check_pilot import BACKEND, BIN, FIXTURES, TOOLS, Mcp, check_tool_result, ctl, line, process, wait_status

PROFILE = BACKEND / "macos-mcp.sb"
ADAPTER = BIN / "privacyguard-mcp"
SANDBOX = "/usr/bin/sandbox-exec"


def adapter(port, binary=ADAPTER):
    return [SANDBOX, "-f", str(PROFILE), "-D", f"ADAPTER={binary}",
            "-D", f"ENDPOINT=localhost:{port}", str(binary)]


def codex_flags(port, work):
    config = Path.home() / ".codex/config.toml"
    original = tomllib.loads(config.read_text()) if config.exists() else {}
    settings = [
        'features.plugins=false',
        'features.apps=false',
        'analytics.enabled=false',
        'approval_policy="never"',
        'shell_environment_policy.inherit="none"',
        f'sqlite_home={json.dumps(str(work))}',
        f'log_dir={json.dumps(str(work))}',
        f'mcp_servers.privacyguard.command={json.dumps(str(ADAPTER))}',
        f'mcp_servers.privacyguard.args={json.dumps([port])}',
        'mcp_servers.privacyguard.enabled=true',
    ]
    settings += [f'mcp_servers.{name}.enabled=false' for name in original.get("mcp_servers", {})
                 if name != "privacyguard"]
    return [value for item in settings for value in ("-c", item)]


def codex_sandbox(port, runtime, executable=ADAPTER):
    return [
        SANDBOX, "-f", str(BACKEND / "macos-codex.sb"),
        "-D", f"PILOT_RUNTIME={runtime}",
        "-D", f"FIXTURES={FIXTURES.parent}",
        "-D", f"MODEL_WORKSPACE={BACKEND.parents[1] / 'hackathon'}",
        "-D", f"MODEL_INTEGRATION={BACKEND / 'integration/local'}",
        "-D", f"ADAPTER={executable}",
        "-D", f"ENDPOINT=localhost:{port}",
    ]


class Codex:
    def __init__(self, child):
        self.child = child
        self.counter = 0
        self.buffer = b""
        self.rpc("initialize", {"clientInfo": {"name": "privacyguard-pilot", "version": "1"},
                                "capabilities": {"experimentalApi": True}})
        self.send({"method": "initialized"})

    def send(self, item):
        self.child.stdin.write(json.dumps(item) + "\n")
        self.child.stdin.flush()

    def rpc(self, method, params, expect_error=False):
        self.counter += 1
        self.send({"id": self.counter, "method": method, "params": params})
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if b"\n" not in self.buffer:
                if not select.select([self.child.stdout], [], [], 2)[0]:
                    continue
                chunk = os.read(self.child.stdout.fileno(), 65536)
                assert chunk, "Codex closed its RPC stream"
                self.buffer += chunk
                continue
            frame, self.buffer = self.buffer.split(b"\n", 1)
            message = json.loads(frame)
            if message.get("id") == self.counter:
                if expect_error:
                    assert "error" in message, (method, "unexpected success")
                    return
                assert "error" not in message, (method, message.get("error"))
                return message["result"]
        raise AssertionError(f"Codex did not reply to {method}")

    def tool(self, thread, name, **arguments):
        result = self.rpc("mcpServer/tool/call",
                          {"threadId":thread, "server":"privacyguard", "tool":name, "arguments":arguments})
        return check_tool_result(result)


def run(runtime, work):
    socket = runtime / "operator.sock"
    private = runtime / "fixture.json"
    private.write_bytes(FIXTURES.read_bytes())
    private.chmod(0o600)
    browser = [sys.executable, "-B", BACKEND / "browser.py", socket, "--port", "0"]
    with process(BIN / "privacyguardd", private, socket, "0") as daemon, process(*browser) as ui:
        port = line(daemon).rsplit(":", 1)[1]
        url = line(ui)
        documents = {doc["mode"]: doc["document_id"] for doc in ctl(runtime, "documents")}
        with process(*adapter(port), port) as child:
            isolated = Mcp(child)
            job = isolated.tool("redact_document", document_id=documents["redact"])["job_id"]
            wait_status(lambda: isolated.tool("get_job_status", job_id=job), "completed")
        codex_binary = shutil.which("codex")
        assert codex_binary, "codex not found in PATH"
        command = [*codex_sandbox(port, runtime), codex_binary, *codex_flags(port, work), "app-server"]
        shell = {"cwd": str(work), "sandboxPolicy": {"type":"externalSandbox", "networkAccess":"restricted"}}
        with process(*command) as child:
            codex = Codex(child)
            thread = codex.rpc("thread/start", {"cwd":str(work), "ephemeral":True,
                                                "approvalPolicy":"never"})["thread"]["id"]
            status = codex.rpc("mcpServerStatus/list", {"threadId":thread})
            enabled = {server["name"]: server for server in status["data"] if server["tools"]}
            assert set(enabled) == {"privacyguard"}, set(enabled)
            server = enabled["privacyguard"]
            assert set(server["tools"]) == TOOLS
            assert server["resources"] == [] and server["resourceTemplates"] == []
            form = codex.tool(thread, "fill_form", document_id=documents["fill_form"])
            redaction = codex.tool(thread, "redact_document", document_id=documents["redact"])
            wait_status(lambda: codex.tool(thread, "get_job_status", job_id=form["job_id"]), "needs_approval")
            wait_status(lambda: codex.tool(thread, "get_job_status", job_id=redaction["job_id"]), "completed")
            assert codex.tool(thread, "fill_form", document_id=str(private)) == "Invalid request."
            export = runtime / "output.txt"
            ctl(runtime, "export", redaction["job_id"], str(export))
            canary = work / "public.txt"
            canary.write_text("public probe")
            codex.rpc("fs/readFile", {"path":str(canary)})
            allowed = codex.rpc("command/exec", {"command":["/bin/cat", str(canary)], **shell})
            assert allowed["exitCode"] == 0 and allowed["stdout"] == "public probe", allowed
            denied = subprocess.run(
                [*codex_sandbox(port, runtime, "/bin/cat"), "/bin/cat", str(canary)],
                text=True, capture_output=True, timeout=8,
            )
            assert denied.returncode != 0 and not denied.stdout and "Operation not permitted" in denied.stderr
            for path in (private, export, FIXTURES, runtime / "browser-token"):
                codex.rpc("fs/readFile", {"path":str(path)}, expect_error=True)
                returned = codex.rpc("command/exec", {"command":["/bin/cat", str(path)], **shell})
                assert returned["exitCode"] != 0 and not returned["stdout"], "Codex shell read a private file"
                denied = subprocess.run([*adapter(port, "/bin/cat"), str(path)],
                                        text=True, capture_output=True, timeout=8)
                assert denied.returncode != 0 and not denied.stdout, "MCP sandbox read a private file"

            protected = codex.rpc("command/exec", {
                "command":[str(BIN / "privacyguardctl"), "jobs"],
                "env":{"PRIVACYGUARD_SOCKET":str(socket)}, **shell,
            })
            assert protected["exitCode"] != 0 and not protected["stdout"]
            protected = codex.rpc("command/exec", {
                "command":["/usr/bin/curl", "--silent", "--max-time", "2", url], **shell,
            })
            assert protected["exitCode"] != 0 and not protected["stdout"]
    print("PASS Codex MCP: fill_form, redact_document, get_job_status; two-key replies; fixed error")
    print("PASS Codex access: public file readable; fixture, export and browser token refused by file API and shell")
    print("PASS Codex local transports: privileged Unix socket and browser TCP port unreachable")
    print("PASS adapter profiles: executable-scoped restriction in Codex; standalone profile reaches MCP port only")


def main():
    argparse.ArgumentParser(description=__doc__).parse_args()
    with tempfile.TemporaryDirectory(prefix="pg-codex.", dir="/tmp") as runtime, \
         tempfile.TemporaryDirectory(prefix="pg-codex-work.", dir="/tmp") as work:
        run(Path(runtime).resolve(), Path(work).resolve())


if __name__ == "__main__":
    main()
