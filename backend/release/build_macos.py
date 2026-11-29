"""Build an Apple Silicon release archive and its matching Homebrew definition."""
import argparse
import hashlib
from pathlib import Path
import re
import tarfile

from models import load_manifest

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent
REPOSITORY = "https://github.com/Gerafftes/PrivacyGuard"
TAP_REPOSITORY = "https://github.com/Gerafftes/homebrew-privacyguard"
BINARIES = ("privacyguardd", "privacyguard-mcp", "privacyguardctl")
PRODUCT_ROOT = {"app", "fixtures", "licenses", "runtime", "start-product", "model-manifest.json"}


def product_files(root):
    root = root.resolve(strict=True)
    if {p.name for p in root.iterdir()} - PRODUCT_ROOT:
        raise ValueError("Use a release staging directory with only product files.")
    manifest = root / "model-manifest.json"
    load_manifest(manifest)
    entry = root / "start-product"
    runtime = root / "runtime/llama-server"
    for executable in (entry, runtime):
        if not executable.is_file() or not executable.stat().st_mode & 0o111:
            raise ValueError(f"Expected an executable at {executable.relative_to(root)}.")
    files = {"model-manifest.json": manifest}
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root)
        if (not path.resolve().is_relative_to(root) or path.is_symlink() and path.is_dir()
                or any(part.startswith(".") or part == "private" for part in relative.parts)
                or path.suffix.lower() in {".gguf", ".safetensors", ".pem", ".key", ".p12", ".pfx"}):
            raise ValueError(f"Unsupported release member: {relative}")
        if path.is_file() and path != manifest:
            files[f"product/{relative}"] = path
        elif not path.is_dir() and path != manifest:
            raise ValueError(f"Unsupported release member: {relative}")
    return files


def formula(tag, asset, digest, has_model):
    start = "privacyguard setup codex && privacyguard start" if has_model else "privacyguard demo"
    return f'''class Privacyguard < Formula
  desc "Local PrivacyGuard document assistant and MCP adapter"
  homepage "{REPOSITORY}"
  url "{REPOSITORY}/releases/download/{tag}/{asset}"
  version "{tag[1:]}"
  sha256 "{digest}"
  depends_on :macos
  depends_on arch: :arm64
  depends_on "python@3.12"

  def install
    libexec.install Dir["*"]
    (bin/"privacyguard").write <<~SH
      #!/bin/sh
      export PRIVACYGUARD_EXECUTABLE="#{{opt_bin}}/privacyguard"
      exec "#{{Formula["python@3.12"].opt_bin}}/python3.12" -E -B "#{{opt_libexec}}/privacyguard.py" "$@"
    SH
  end

  def caveats
    <<~EOS
      {start}
    EOS
  end

  test do
    input = <<~JSON
      {{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{"protocolVersion":"2025-06-18"}}}}
      {{"jsonrpc":"2.0","method":"notifications/initialized"}}
      {{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{{}}}}
    JSON
    assert_match '"name":"get_job_status"', pipe_output(%("#{{libexec}}/bin/privacyguard-mcp" 18767), input, 0)
  end
end
'''


def cask(tag, asset, digest):
    return f'''cask "privacyguard" do
  version "{tag[1:]}"
  sha256 "{digest}"

  url "{TAP_REPOSITORY}/releases/download/v#{{version}}/{asset}"
  name "PrivacyGuard"
  desc "Local PDF redaction and form filling with browser review and MCP"
  homepage "{TAP_REPOSITORY}"

  depends_on arch: :arm64
  depends_on macos: :sonoma
  depends_on formula: "python@3.12"

  command_wrapper "privacyguard", content: <<~SH
    #!/bin/sh
    export PRIVACYGUARD_EXECUTABLE="#{{HOMEBREW_PREFIX}}/bin/privacyguard"
    exec "#{{HOMEBREW_PREFIX}}/opt/python@3.12/bin/python3.12" -E -B "#{{staged_path}}/privacyguard/privacyguard.py" "$@"
  SH

  caveats <<~EOS
    Run privacyguard setup, then privacyguard start.
    Use privacyguard setup codex or privacyguard setup claude to also register MCP.
    Corresponding source: {TAP_REPOSITORY}/releases/tag/{tag}
  EOS
end
'''


def release_metadata(info):
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    return info


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", required=True, help="GitHub release tag, for example v0.1.0")
    parser.add_argument("--out", required=True, type=Path, help="new output directory")
    parser.add_argument("--product", type=Path, help="approved final product staging directory")
    args = parser.parse_args()
    if not re.fullmatch(r"v\d+\.\d+\.\d+(?:-[A-Za-z0-9][A-Za-z0-9.-]*)?", args.tag):
        parser.error("Use a version tag like v0.1.0.")
    members = {name: HERE / name for name in ("privacyguard", "privacyguard.py", "models.py", "demo-fixtures.json")}
    members.update({name: BACKEND / name for name in ("browser.py", "pilot.html", "macos-mcp.sb")})
    binaries = (*BINARIES, "privacyguard-pdf-gateway") if args.product else BINARIES
    for name in binaries:
        source = BACKEND / "target/release" / name
        if not source.is_file():
            parser.error("Build the release binaries from backend/Cargo.toml first.")
        with source.open("rb") as stream:
            # A thin little-endian ARM64 Mach-O header.
            if stream.read(8) != bytes.fromhex("cffaedfe0c000001"):
                parser.error(f"{name} is not an Apple Silicon executable.")
        members[f"bin/{name}"] = source
    if args.product:
        members.update(product_files(args.product))
    kind = "privacyguard" if args.product else "privacyguard-demo"
    asset = f"{kind}-{args.tag[1:]}-macos-arm64.tar.gz"
    args.out.mkdir(parents=True, exist_ok=False)
    archive = args.out / asset
    with tarfile.open(archive, "x:gz", dereference=True) as package:
        for name, source in sorted(members.items()):
            package.add(source, arcname=f"privacyguard/{name}", recursive=False, filter=release_metadata)
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    (args.out / "SHA256SUMS").write_text(f"{digest}  {asset}\n", encoding="ascii")
    if args.product:
        tap = args.out / "homebrew-privacyguard/Casks"
        definition = cask(args.tag, asset, digest)
    else:
        tap = args.out / "homebrew-privacyguard/Formula"
        definition = formula(args.tag, asset, digest, False)
    tap.mkdir(parents=True)
    (tap / "privacyguard.rb").write_text(definition, encoding="utf-8")
    print(archive)


if __name__ == "__main__":
    main()
