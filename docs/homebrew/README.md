# PrivacyGuard on Apple Silicon

PrivacyGuard runs a local browser app for redacting text PDFs and filling AcroForms. Review changes in the browser and download a verified PDF. Codex and Claude Code can start jobs by document ID over MCP.

## Install on an Apple Silicon Mac

Requires Homebrew 7 or later on an Apple Silicon Mac. The Homebrew bottle is built from the published sources and includes the pinned inference runtime. Compatible Macs install that bottle directly.

```sh
brew tap gerafftes/privacyguard https://github.com/Gerafftes/PrivacyGuard.git
brew install --formula gerafftes/privacyguard/privacyguard
privacyguard setup
privacyguard start
```

For MCP, install the client first and use `privacyguard setup codex` or `privacyguard setup claude` in place of the plain setup command. Setup downloads and verifies the S1 model once, about 1.27 GB. Start prints the local browser URL and the path to its login code. Keep that terminal running while using the app. You can stop it with Ctrl+C.

## Switch from the former tap

If you already installed the formula from `Gerafftes/homebrew-privacyguard`, change the tap URL once and upgrade.

```sh
brew tap --custom-remote gerafftes/privacyguard https://github.com/Gerafftes/PrivacyGuard.git
brew update
brew upgrade --formula gerafftes/privacyguard/privacyguard
```

The upgrade to `0.1.0_1` changes the model download URLs and reuses verified model files already in the cache. For an existing cask installation, first run `brew uninstall --cask privacyguard`. Run the tap and update commands above, then run `brew install --formula gerafftes/privacyguard/privacyguard`.

## Run a job

1. Open **PDF & AcroForm** in the browser. Import a text PDF and register it for local inference. You can also select one of the bundled synthetic examples under **Documents**.
2. Start the job in the browser, or give Codex or Claude Code the **Document ID** shown under **Documents** and ask it to use the PrivacyGuard tool. The MCP response contains the job ID and status.
3. Refresh **Jobs** in the browser, open the matching job and review any proposed changes. Download the verified PDF when it is ready.

[Release archive, SHA-256 and AGPL corresponding source](https://github.com/Gerafftes/PrivacyGuard/releases/tag/v0.1.0)

The release bundles [llama.cpp b11669](https://github.com/ggml-org/llama.cpp/releases/tag/b11669). The S1 model derives from [Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) under Apache 2.0. Documents and model inference stay local. The [earlier text preview checks](OFFLINE-TEST.md) cover the separate 0.1.0 preview.
