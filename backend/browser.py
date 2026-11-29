"""Serve the fixed-response PrivacyGuard pilot on IPv4 loopback."""

import argparse
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import socket
import stat
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


HOST = "127.0.0.1"
LIMIT = 256 * 1024
TIMEOUT = 3
OPS = {
    "documents": (),
    "jobs": (),
    "start": ("document_id", "mode"),
    "status": ("job_id",),
    "decide": ("job_id", "field_id", "decision"),
    "result": ("job_id",),
}


def write_bootstrap(directory, token):
    parent = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(parent)
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise PermissionError("unsafe_runtime_directory")
        name = ".browser-token-" + secrets.token_hex(8)
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=parent)
        try:
            with os.fdopen(fd, "w", encoding="ascii") as file:
                os.fchmod(file.fileno(), 0o600)
                file.write(token + "\n")
            os.replace(name, "browser-token", src_dir_fd=parent, dst_dir_fd=parent)
        except OSError:
            os.unlink(name, dir_fd=parent)
            raise
    finally:
        os.close(parent)


def content_policy(page):
    directives = ["default-src 'none'", "connect-src 'self'", "form-action 'self'",
                  "base-uri 'none'", "frame-ancestors 'none'"]
    for tag in ("script", "style"):
        contents = page.split(f"<{tag}>".encode(), 1)[1].split(f"</{tag}>".encode(), 1)[0]
        digest = base64.b64encode(hashlib.sha256(contents).digest()).decode("ascii")
        directives.append(f"{tag}-src 'sha256-{digest}'")
    return "; ".join(directives)


class PilotServer(ThreadingHTTPServer):
    def __init__(self, port, socket_path):
        self.page = Path(__file__).with_name("pilot.html").read_bytes()
        self.policy = content_policy(self.page)
        self.socket_path = socket_path
        self.bootstrap = secrets.token_urlsafe(32)
        self.session = secrets.token_urlsafe(32)
        super().__init__((HOST, port), Handler)
        self.authority = f"{HOST}:{self.server_port}"
        self.origin = f"http://{self.authority}"

    def rpc(self, request):
        try:
            with socket.socket(socket.AF_UNIX) as connection:
                connection.settimeout(TIMEOUT)
                connection.connect(str(self.socket_path))
                connection.sendall(json.dumps(request).encode("utf-8") + b"\n")
                with connection.makefile("rb") as response:
                    line = response.readline(LIMIT + 1)
            if len(line) > LIMIT or not line.endswith(b"\n"):
                raise ValueError
            answer = json.loads(line.decode("utf-8"))
            if answer["ok"] is True:
                return 200, {"ok": True, "result": answer["result"]}
            if answer["ok"] is False and re.fullmatch(r"[a-z_]{1,64}", answer["error"]):
                return 400, {"ok": False, "error": answer["error"]}
        except (OSError, ValueError, TypeError, KeyError, RecursionError):
            pass
        return 503, {"ok": False, "error": "service_unavailable"}


class Handler(BaseHTTPRequestHandler):
    timeout = TIMEOUT
    server_version = "PrivacyGuard"
    sys_version = ""

    def log_message(self, *_args):
        pass

    def send_error(self, code, message=None, explain=None):
        self.close_connection = True
        if code == 501:
            self.reject(405, "method_not_allowed")
        else:
            self.reject(code, "invalid_request")

    def reply(self, status, content, content_type, **headers):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", self.server.policy)
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in headers.items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def reply_json(self, status, body, **headers):
        self.reply(status, json.dumps(body).encode("utf-8"), "application/json", **headers)

    def reject(self, status, error):
        self.reply_json(status, {"ok": False, "error": error})

    def allowed_host(self):
        if self.headers.get_all("Host") == [self.server.authority]:
            return True
        self.reject(403, "invalid_host")
        return False

    def allowed_origin(self, required):
        origin = self.headers.get_all("Origin")
        fetch_site = self.headers.get_all("Sec-Fetch-Site")
        if (origin == [self.server.origin] or (not required and origin is None)) and (
            fetch_site in (None, ["same-origin"])
        ):
            return True
        self.reject(403, "invalid_origin")
        return False

    def authorized(self):
        headers = self.headers.get_all("Authorization", [])
        expected = f"Bearer {self.server.session}"
        if len(headers) == 1 and headers[0].isascii() and hmac.compare_digest(headers[0], expected):
            return True
        self.reject(401, "unauthorized")
        return False

    def read_json(self):
        lengths = self.headers.get_all("Content-Length", [])
        if (self.headers.get_content_type() != "application/json" or
            self.headers.get("Transfer-Encoding") is not None or len(lengths) != 1 or
            not re.fullmatch(r"[0-9]{1,5}", lengths[0])):
            raise ValueError
        length = int(lengths[0])
        if not 0 < length <= 4096:
            raise ValueError
        data = self.rfile.read(length)
        if len(data) != length:
            raise ValueError
        request = json.loads(data.decode("utf-8"))
        if not isinstance(request, dict) or not all(isinstance(value, str) for value in request.values()):
            raise ValueError
        return request

    def do_POST(self):
        if not self.allowed_host() or not self.allowed_origin(required=True):
            return
        if self.path not in ("/login", "/api"):
            self.reject(404, "not_found")
            return
        if self.path == "/api" and not self.authorized():
            return
        try:
            request = self.read_json()
        except (OSError, ValueError, RecursionError):
            self.reject(400, "invalid_request")
            return
        if self.path == "/login":
            token = request.get("token", "")
            if set(request) != {"token"} or not token.isascii() or not hmac.compare_digest(token, self.server.bootstrap):
                self.reject(401, "unauthorized")
                return
            self.reply_json(200, {"ok": True, "result": {"token": self.server.session}})
            return
        fields = OPS.get(request.get("op"))
        if fields is None or set(request) != {"op", *fields}:
            self.reject(400, "invalid_request")
            return
        self.reply_json(*self.server.rpc(request))

    def do_GET(self):
        if not self.allowed_host():
            return
        if self.path == "/":
            self.reply(200, self.server.page, "text/html; charset=utf-8")
            return
        match = re.fullmatch(r"/download/([a-zA-Z0-9_-]{1,128})", self.path)
        if not match:
            self.reject(404, "not_found")
            return
        if not self.allowed_origin(required=False) or not self.authorized():
            return
        status, answer = self.server.rpc({"op": "result", "job_id": match[1]})
        if not answer["ok"]:
            self.reply_json(status, answer)
            return
        result = answer["result"]
        if not isinstance(result, dict) or not isinstance(result.get("text"), str):
            self.reject(503, "service_unavailable")
            return
        self.reply(200, result["text"].encode("utf-8"), "text/plain; charset=utf-8",
                   **{"Content-Disposition": 'attachment; filename="privacyguard-result.txt"'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("socket_path", type=Path)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("port must be between 0 and 65535")
    try:
        with PilotServer(args.port, args.socket_path.absolute()) as server:
            write_bootstrap(server.socket_path.parent, server.bootstrap)
            print(server.origin, flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        return 0
    except OSError as error:
        print("unsafe_runtime_directory" if error.args == ("unsafe_runtime_directory",)
              else "browser_start_failed", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
