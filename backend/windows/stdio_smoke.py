"""Probe the native stdio adapter and its restricted loopback service."""
import argparse
import json
from pathlib import Path
import subprocess
import time
from uuid import UUID

TOOLS = {"redact_document", "fill_form", "get_job_status"}
STATUSES = {"queued", "running", "needs_approval", "completed", "failed"}


def exchange(adapter, port, calls):
    frames = [
        {"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
        {"method": "notifications/initialized"},
    ]
    frames.extend({"id": index, "method": method, "params": params}
                  for index, (method, params) in enumerate(calls, 2))
    wire = "".join(json.dumps({"jsonrpc": "2.0", **frame}) + "\n" for frame in frames)
    result = subprocess.run([str(adapter), str(port)], input=wire, encoding="utf-8",
                            capture_output=True, timeout=18, check=True)
    assert not result.stderr, "adapter wrote unexpected stderr"
    replies = [json.loads(line) for line in result.stdout.splitlines()]
    assert [reply.get("id") for reply in replies] == list(range(1, len(calls) + 2))
    assert replies[0]["result"]["protocolVersion"] == "2025-06-18"
    return [reply["result"] for reply in replies[1:]]


def tool(name, **arguments):
    return "tools/call", {"name": name, "arguments": arguments}


def tool_response(result, error=False):
    assert set(result) == ({"content", "isError"} if error else {"content"})
    assert len(result["content"]) == 1
    block = result["content"][0]
    assert set(block) == {"type", "text"} and block["type"] == "text"
    if error:
        assert result["isError"] is True
        return block["text"]
    summary = json.loads(block["text"])
    assert set(summary) == {"job_id", "status"}
    assert UUID(summary["job_id"]).version == 4
    assert summary["status"] in STATUSES
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("adapter", type=lambda path: Path(path).resolve(strict=True))
    parser.add_argument("port", type=int)
    parser.add_argument("form_id", type=UUID)
    parser.add_argument("redaction_id", type=UUID)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be in 1..65535")
    catalog, invalid, form, redaction = exchange(args.adapter, args.port, [
        ("tools/list", {}),
        tool("fill_form", document_id="SYNTHETIC_PATH_PROBE"),
        tool("fill_form", document_id=str(args.form_id)),
        tool("redact_document", document_id=str(args.redaction_id)),
    ])
    assert len(catalog["tools"]) == len(TOOLS)
    assert {item["name"] for item in catalog["tools"]} == TOOLS
    assert tool_response(invalid, error=True) == "Invalid request."
    form_id, redaction_id = (tool_response(result)["job_id"] for result in (form, redaction))
    assert form_id != redaction_id
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        results = exchange(args.adapter, args.port, [tool("get_job_status", job_id=job_id)
                                                     for job_id in (form_id, redaction_id)])
        replies = [tool_response(result) for result in results]
        assert [reply["job_id"] for reply in replies] == [form_id, redaction_id]
        statuses = [reply["status"] for reply in replies]
        if statuses == ["needs_approval", "completed"]:
            print("PASS: stdio tool list, fixed error, both starts and status after adapter restart")
            return
        assert all(status in {"queued", "running", expected}
                   for status, expected in zip(statuses, ("needs_approval", "completed")))
        time.sleep(0.05)
    raise AssertionError("demo statuses did not settle")


if __name__ == "__main__":
    main()
