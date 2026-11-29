"""Read the release manifest and install its verified model files."""
import hashlib
import json
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import urlsplit
from urllib.request import urlopen

MODEL_FILES = {"model.gguf", "system-prompt.txt", "chat-template.jinja"}
VERSION = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}")
SHA256 = re.compile(r"[0-9a-f]{64}")


def load_manifest(path):
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or set(manifest) != {"schema", "version", "files"}:
        raise ValueError("Invalid model manifest.")
    version = manifest["version"]
    files = manifest["files"]
    if (type(manifest["schema"]) is not int or manifest["schema"] != 1
            or not isinstance(version, str) or not VERSION.fullmatch(version)
            or not isinstance(files, dict) or set(files) != MODEL_FILES):
        raise ValueError("Invalid model manifest.")
    for asset in files.values():
        if not isinstance(asset, dict) or set(asset) != {"url", "sha256"}:
            raise ValueError("Invalid model asset.")
        url = urlsplit(asset["url"]) if isinstance(asset["url"], str) else None
        digest = asset["sha256"]
        if (url is None or url.scheme != "https" or not url.hostname or url.username is not None
                or not isinstance(digest, str) or not SHA256.fullmatch(digest)):
            raise ValueError("Each model asset needs an HTTPS URL and SHA-256.")
    return manifest


def matches(path, expected):
    if not path.is_file() or path.is_symlink():
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == expected


def model_files(manifest, cache: Path, *, fetch=False):
    digests = {name: asset["sha256"] for name, asset in manifest["files"].items()}
    content = json.dumps(digests, sort_keys=True).encode()
    fingerprint = hashlib.sha256(content).hexdigest()[:16]
    bundle = cache.expanduser().resolve() / "models" / f'{manifest["version"]}-{fingerprint}'
    if fetch:
        bundle.mkdir(parents=True, exist_ok=True, mode=0o700)
    paths = {name: bundle / name for name in manifest["files"]}
    for name, asset in manifest["files"].items():
        path = paths[name]
        if matches(path, asset["sha256"]):
            continue
        if not fetch:
            raise ValueError(f"{name} is missing or altered. Run privacyguard setup first.")
        print(f"Downloading {name}…", flush=True)
        with tempfile.TemporaryDirectory(prefix=".download-", dir=bundle) as directory:
            partial = Path(directory) / name
            with urlopen(asset["url"], timeout=60) as response, partial.open("wb") as target:
                if urlsplit(response.geturl()).scheme != "https":
                    raise ValueError(f"Invalid download redirect for {name}.")
                shutil.copyfileobj(response, target)
            if not matches(partial, asset["sha256"]):
                raise ValueError(f"SHA-256 mismatch for {name}.")
            partial.replace(path)
    return paths
