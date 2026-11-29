"""Exercise the extracted Linux package before publishing the WSL2 release."""

import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.request import ProxyHandler, Request, build_opener


def available_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return str(listener.getsockname()[1])


def wait_for(check):
    deadline = monotonic() + 75
    while monotonic() < deadline:
        value = check()
        if value:
            return value
        sleep(0.25)
    raise TimeoutError("The package did not reach the expected state.")


def check_bundle(bundle, options, scratch):
    origin = "http://127.0.0.1:" + available_port()
    environment = dict(os.environ, PRIVACYGUARD_WEB_PORT=origin.rsplit(":", 1)[1])
    log = scratch / "startup.log"
    opener = build_opener(ProxyHandler({}))
    session = None

    def request(path, data=None):
        headers = {"Origin": origin, "Content-Type": "application/json"}
        if session:
            headers["Authorization"] = "Bearer " + session
        body = json.dumps(data).encode() if data is not None else None
        with opener.open(Request(origin + path, data=body, headers=headers), timeout=8) as response:
            return response.read()

    def api(operation, **params):
        payload = json.loads(request("/api", {"op": operation, **params}))
        assert payload["ok"], payload
        return payload["result"]

    def start(mode):
        document = next(document for document in api("documents") if document["mode"] == mode)
        return api("start", document_id=document["document_id"], mode=mode)["job_id"]

    def status(job, expected):
        def check():
            result = api("status", job_id=job)
            assert result["status"] != "failed", result
            return result if result["status"] == expected else None
        return wait_for(check)

    def pdf(job, filename):
        data = request("/pdf", {"job_id": job})
        assert data.startswith(b"%PDF-")
        path = scratch / filename
        path.write_bytes(data)
        subprocess.run(["qpdf", "--check", path], check=True, stdout=subprocess.DEVNULL)
        return path

    with log.open("w") as output:
        process = subprocess.Popen(["bash", "start-test.sh", *options], cwd=bundle, env=environment,
                                   stdout=output, stderr=subprocess.STDOUT)
        try:
            def startup():
                trace = log.read_text()
                assert process.poll() is None, trace
                if origin in trace.splitlines():
                    code_path = re.search(r"^Zugangscode-Datei (.+)$", trace, re.M)[1]
                    return Path(code_path).read_text().strip()
                return None

            code = wait_for(startup)
            html = request("/").decode()
            script = re.search(r'<script[^>]+src="(/assets/[^"]+\.js)"', html)[1]
            assert b"PrivacyGuard" in request(script)
            session = json.loads(request("/login", {"token": code}))["result"]["token"]

            redact = start("redact")
            detail = status(redact, "completed")
            assert detail["redaction_count"] == 7, detail
            pdf(redact, "redacted.pdf")

            form = start("fill_form")
            detail = status(form, "needs_approval")
            assert detail["blocked"] == ["IBAN"] and len(detail["pending"]) == 2, detail
            for field in detail["pending"]:
                decision = "approve" if field["label"] == "Geburtsdatum" else "skip"
                api("decide", job_id=form, field_id=field["field_id"], decision=decision)
            status(form, "completed")
            filled = pdf(form, "filled.pdf")
            metadata = subprocess.check_output(["qpdf", "--json", filled])
            fields = {field["fullname"]: field["value"] for field in json.loads(metadata)["acroform"]["fields"]}
            assert fields["email"] == "u:mika@example.test", fields
            assert fields["geburtsdatum"] == "u:01.01.1990", fields
            assert fields["iban"] == fields["nettoeinkommen"] == "u:", fields
            print("PASS: extracted package serves the React assets and exports both synthetic PDFs.")
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)


if __name__ == "__main__":
    with TemporaryDirectory() as workspace:
        check_bundle(Path(sys.argv[1]).resolve(), sys.argv[2:], Path(workspace))
