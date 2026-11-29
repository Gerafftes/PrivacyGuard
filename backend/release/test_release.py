import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import models
import privacyguard


class Download(io.BytesIO):
    def geturl(self):
        return "https://release.example.test/asset"


class ModelTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.payloads = {name: name.encode() for name in models.MODEL_FILES}
        files = {name: {"url": "https://release.example.test/" + name,
                        "sha256": hashlib.sha256(data).hexdigest()}
                 for name, data in self.payloads.items()}
        self.manifest_path = self.root / "model-manifest.json"
        self.manifest_path.write_text(json.dumps({"schema": 1, "version": "fixture-v1", "files": files}))
        self.manifest = models.load_manifest(self.manifest_path)

    def download(self, url, **_):
        return Download(self.payloads[url.rsplit("/", 1)[1]])

    def test_setup_reuses_verified_files_and_start_is_offline(self):
        with patch.object(models, "urlopen", side_effect=self.download) as transfer:
            paths = models.model_files(self.manifest, self.root, fetch=True)
            self.assertEqual(transfer.call_count, 3)
            for name, asset in self.manifest["files"].items():
                asset["url"] = "https://mirror.example.test/" + name
            relative_cache = Path(os.path.relpath(self.root))
            self.assertEqual(models.model_files(self.manifest, relative_cache, fetch=True), paths)
            self.assertEqual(transfer.call_count, 3)
        with patch.object(models, "urlopen") as transfer, patch.object(privacyguard.os, "execve") as launch:
            privacyguard.start_product(self.root, self.root)
            transfer.assert_not_called()
            entry, argv, env = launch.call_args.args
            self.assertEqual(entry, self.root / "product/start-product")
            self.assertEqual(argv, [str(entry)])
            self.assertEqual(env["PRIVACYGUARD_MODEL"], str(paths["model.gguf"]))
            self.assertEqual(env["PRIVACYGUARD_SYSTEM_PROMPT"], str(paths["system-prompt.txt"]))
            self.assertEqual(env["PRIVACYGUARD_CHAT_TEMPLATE"], str(paths["chat-template.jinja"]))
            self.assertEqual(env["PRIVACYGUARD_LLAMA_SERVER"], str(self.root / "product/runtime/llama-server"))
            paths["model.gguf"].write_bytes(b"changed")
            launch.reset_mock()
            with self.assertRaisesRegex(ValueError, "missing or altered"):
                privacyguard.start_product(self.root, self.root)
            launch.assert_not_called()

    def test_failed_download_is_not_installed_and_blocks_registration(self):
        with patch.object(models, "urlopen", return_value=Download(b"wrong")), \
             patch.object(privacyguard.shutil, "which", return_value="/usr/local/bin/codex"), \
             patch.object(privacyguard, "register") as register:
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                privacyguard.setup("codex", self.root / "privacyguard", self.root, self.root)
            self.assertEqual(list((self.root / "models").glob("*/*")), [])
            register.assert_not_called()
        with patch.object(models, "urlopen", side_effect=self.download):
            self.assertEqual(len(models.model_files(self.manifest, self.root, fetch=True)), 3)

    def test_manifest_rejects_extra_paths_and_non_https_urls(self):
        raw = json.loads(self.manifest_path.read_text())
        raw["files"]["../other"] = raw["files"]["model.gguf"]
        self.manifest_path.write_text(json.dumps(raw))
        with self.assertRaisesRegex(ValueError, "Invalid model manifest"):
            models.load_manifest(self.manifest_path)
        del raw["files"]["../other"]
        raw["files"]["model.gguf"]["url"] = "file:///tmp/model.gguf"
        self.manifest_path.write_text(json.dumps(raw))
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            models.load_manifest(self.manifest_path)


class RegistrationTests(unittest.TestCase):
    def test_register_adds_the_stable_path_in_each_client(self):
        exe = Path("/opt/homebrew/opt/privacyguard/bin/privacyguard")
        for client in ("codex", "claude"):
            with self.subTest(client=client), patch.object(privacyguard.subprocess, "run") as run:
                run.side_effect = [subprocess.CompletedProcess([], 1), subprocess.CompletedProcess([], 0)]
                privacyguard.register(client, client, exe)
                add = run.call_args.args[0]
                self.assertEqual(add[:3], [client, "mcp", "add"])
                self.assertEqual(add[-4:], [privacyguard.SERVER, "--", str(exe), "mcp"])
                if client == "claude":
                    self.assertEqual(add[3:7], ["--scope", "user", "--transport", "stdio"])

    def test_existing_entry_is_preserved(self):
        exe = Path("/opt/homebrew/opt/privacyguard/bin/privacyguard")
        matching = json.dumps({"transport": {"command": str(exe), "args": ["mcp"]}})
        with patch.object(privacyguard.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, stdout=matching)
            privacyguard.register("codex", "codex", exe)
            run.assert_called_once()
            run.reset_mock()
            disabled = json.dumps({**json.loads(matching), "enabled": False})
            run.return_value = subprocess.CompletedProcess([], 0, stdout=disabled)
            with self.assertRaisesRegex(ValueError, "disabled in Codex"):
                privacyguard.register("codex", "codex", exe)
            run.assert_called_once()
            for client, output in (
                ("codex", '{"transport":{"command":"/usr/bin/false","args":[]}}'),
                ("claude", "Command: /usr/bin/false\nArgs: other"),
            ):
                run.reset_mock()
                run.return_value = subprocess.CompletedProcess([], 0, stdout=output)
                with self.assertRaisesRegex(ValueError, "already configured"):
                    privacyguard.register(client, client, exe)
                run.assert_called_once()


if __name__ == "__main__":
    unittest.main()
