"""Build two local transfer archives for the isolated Windows pilot accounts."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent
PROJECT = BACKEND.parent
FIXTURE_HASH = "1a460cb3ba7dbee794bfbfc9f03424f479560bb6786f50fe6d591502c84c9ae8"
BACKEND_FILES = (
    "Cargo.toml", "Cargo.lock", "src/lib.rs", "src/bin/privacyguardd.rs",
    "src/bin/privacyguardd/model.rs",
    "src/bin/privacyguardctl.rs", "src/bin/privacyguard-mcp.rs", "browser.py",
    "pilot.html", "check_pilot.py", "windows/README.md",
)
VALIDATOR = "vendor/privacyguard-contract"
VALIDATOR_FILES = ("Cargo.toml", "Cargo.lock", "build.rs", "src/lib.rs", "src/port.rs")


def x64_executable(data):
    if data[:2] != b"MZ" or len(data) < 64:
        return False
    offset = int.from_bytes(data[60:64], "little")
    coff = data[offset:offset + 24]
    return (len(coff) == 24 and coff[:6] == b"PE\0\0\x64\x86"
            and int.from_bytes(coff[22:24], "little") & 0x2002 == 0x0002)


def archive(files):
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as bundle:
        hashes = []
        for name, content in sorted(files.items()):
            bundle.writestr(name, content)
            hashes.append(f"{sha256(content).hexdigest()}  {name}")
        bundle.writestr("SHA256SUMS", "\n".join(hashes) + "\n")
    return output.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("adapter", type=Path, help="native Windows x86_64 privacyguard-mcp.exe")
    parser.add_argument("output", type=Path, help="new local directory for the two archives")
    args = parser.parse_args()
    fixture = (PROJECT / "private/issue-1-demo-cases.json").read_bytes()
    if sha256(fixture).hexdigest() != FIXTURE_HASH:
        parser.error("the fixture differs from the reviewed synthetic D2-34/D2-36 file")
    adapter = args.adapter.read_bytes()
    if not x64_executable(adapter):
        parser.error("the adapter is not a Windows x86_64 PE executable")
    operator_files = {f"PrivacyGuard/backend/{name}": (BACKEND / name).read_bytes()
                      for name in BACKEND_FILES}
    operator_files["PrivacyGuard/private/issue-1-demo-cases.json"] = fixture
    for name in VALIDATOR_FILES:
        member = f"PrivacyGuard/{VALIDATOR}/{name}"
        operator_files[member] = (PROJECT / VALIDATOR / name).read_bytes()
    harness_files = {"privacyguard-mcp.exe": adapter, "stdio_smoke.py": (HERE / "stdio_smoke.py").read_bytes(),
                     "README.md": (HERE / "README.md").read_bytes()}
    bundles = {"privacyguard-wsl-operator.zip": archive(operator_files),
               "privacyguard-windows-harness.zip": archive(harness_files)}
    args.output.mkdir(mode=0o700, parents=True, exist_ok=False)
    for name, data in bundles.items():
        (args.output / name).write_bytes(data)
        print(f"{sha256(data).hexdigest()}  {name}")


if __name__ == "__main__":
    main()
