"""PrivacyGuard release launcher for macOS."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import webbrowser

from models import load_manifest, model_files

ROOT = Path(__file__).resolve().parent
PORT = "18767"
SERVER = "privacyguard-release"


def setup(client, executable, root, cache):
    program = shutil.which(client) if client else None
    if client and not program:
        raise ValueError(f"Install {client} before running setup {client}.")
    manifest = root / "model-manifest.json"
    if manifest.is_file():
        model_files(load_manifest(manifest), cache, fetch=True)
    if client:
        register(client, program, executable)
    print("Setup complete.")


def register(client, program, executable):
    launch = [str(executable), "mcp"]
    command = [program, "mcp"]
    lookup = [*command, "get", SERVER]
    if client == "codex":
        lookup.append("--json")
    current = subprocess.run(lookup, capture_output=True, text=True, timeout=15)
    if current.returncode == 0:
        if client == "codex":
            entry = json.loads(current.stdout)
            if entry.get("enabled") is False:
                raise ValueError(f"{SERVER} is disabled in Codex.")
            settings = entry.get("transport", {})
            same_entry = settings.get("command") == launch[0] and settings.get("args") == launch[1:]
        else:
            fields = {key.strip(): value.strip() for line in current.stdout.splitlines()
                      if ":" in line for key, value in [line.split(":", 1)]}
            same_entry = fields.get("Command") == launch[0] and fields.get("Args") == "mcp"
        if not same_entry:
            raise ValueError(f"{SERVER} is already configured with a different command.")
        return
    options = ["--scope", "user", "--transport", "stdio"] if client == "claude" else []
    subprocess.run([*command, "add", *options, SERVER, "--", *launch], check=True, timeout=30)


def stop(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def start_process(cleanup, *command):
    process = subprocess.Popen(command, stdout=subprocess.PIPE, text=True)
    cleanup.callback(stop, process)
    if not select.select([process.stdout], [], [], 8)[0]:
        raise ValueError("PrivacyGuard timed out during startup.")
    address = process.stdout.readline().strip()
    if not address:
        raise ValueError("A PrivacyGuard process failed to start.")
    return process, address


def demo(root, open_browser):
    print("PrivacyGuard synthetic demo", flush=True)
    with tempfile.TemporaryDirectory(prefix="pg-demo.", dir="/tmp") as directory, ExitStack() as cleanup:
        runtime = Path(directory).resolve()
        socket = runtime / "operator.sock"
        start_process(cleanup, root / "bin/privacyguardd", root / "demo-fixtures.json", socket, PORT)
        browser, address = start_process(cleanup, sys.executable, "-E", "-B", root / "browser.py",
                                         socket, "--port", "0")
        print(f"Browser: {address}", flush=True)
        token = runtime / "browser-token"
        if sys.stdout.isatty():
            print(f"Browser login code: {token.read_text().strip()}", flush=True)
        else:
            print(f"Browser login code file: {token}", flush=True)
        print("MCP document IDs:", flush=True)
        subprocess.run([root / "bin/privacyguardctl", "documents"],
                       env={**os.environ, "PRIVACYGUARD_SOCKET": str(socket)}, check=True)
        if open_browser:
            webbrowser.open(address)
        if browser.wait() != 0:
            raise ValueError("The browser server exited unexpectedly.")


def start_product(root, cache):
    manifest_file = root / "model-manifest.json"
    if not manifest_file.is_file():
        raise ValueError("This is a demo package. Run privacyguard demo.")
    files = model_files(load_manifest(manifest_file), cache)
    program = root / "product/start-product"
    env = {
        **os.environ,
        "PRIVACYGUARD_MCP_PORT": PORT,
        "PRIVACYGUARD_MODEL": str(files["model.gguf"]),
        "PRIVACYGUARD_SYSTEM_PROMPT": str(files["system-prompt.txt"]),
        "PRIVACYGUARD_CHAT_TEMPLATE": str(files["chat-template.jinja"]),
        "PRIVACYGUARD_LLAMA_SERVER": str(root / "product/runtime/llama-server"),
    }
    os.execve(program, [str(program)], env)


def interrupt(_signal, _frame):
    raise KeyboardInterrupt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    installer = commands.add_parser("setup", help="install the pinned model and optionally register MCP")
    installer.add_argument("client", choices=("codex", "claude"), nargs="?")
    demo_parser = commands.add_parser("demo", help="start the synthetic demo")
    demo_parser.add_argument("--no-open", action="store_true")
    commands.add_parser("start", help="start an installed model release")
    commands.add_parser("mcp", help="run the stdio adapter")
    args = parser.parse_args()
    cache = Path(os.environ.get("PRIVACYGUARD_DATA_DIR", Path.home() / ".local/share/privacyguard"))
    try:
        if args.command == "setup":
            executable = Path(os.environ.get("PRIVACYGUARD_EXECUTABLE", ROOT / "privacyguard")).absolute()
            setup(args.client, executable, ROOT, cache)
        elif args.command == "demo":
            signal.signal(signal.SIGTERM, interrupt)
            demo(ROOT, not args.no_open)
        elif args.command == "start":
            start_product(ROOT, cache)
        else:
            adapter = ROOT / "bin/privacyguard-mcp"
            os.execv("/usr/bin/sandbox-exec", [
                "/usr/bin/sandbox-exec", "-f", str(ROOT / "macos-mcp.sb"),
                "-D", f"ADAPTER={adapter}", "-D", f"ENDPOINT=localhost:{PORT}", str(adapter), PORT,
            ])
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(f"PrivacyGuard: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
