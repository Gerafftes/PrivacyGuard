# PrivacyGuard

PrivacyGuard redacts personal data from text and PDFs. It fills PDF forms with values from a local vault. Documents, vault data, and results stay on your device.

[![Local processing](https://img.shields.io/badge/Processing-local-176B52)](#try-it-locally)
[![Codex and Claude Code via MCP](https://img.shields.io/badge/MCP-Codex%20%2B%20Claude%20Code-3158A0)](#browser-and-mcp)
[![S1 GGUF model](https://img.shields.io/badge/Model-S1%20GGUF-6554A4)](#models)

## Try it locally

On a Mac, open the mobile chat prototype from the repository directory.

```sh
open poc/index.html
```

Choose **Schwärzung testen** to try redaction or **Formular testen** to fill a form. You can also paste your own text. The HTML prototype works offline with fixed rules.

The PDF app needs the local app package, a built copy of `privacyguardd`, and the S1 model directory. Run this command from the unpacked package to use the example vault.

```sh
./start.sh /path/to/privacyguardd /path/to/s1-offline-demo ./fixtures/model/agent.example.md
```

Choose a text PDF or an empty AcroForm in the browser. Register it for a local model run, then start the job.

## Homebrew setup

The Apple Silicon product release and tap are pending. Once both are published, use Homebrew and Codex on your Mac to run this command.

```sh
brew install gerafftes/privacyguard/privacyguard && privacyguard setup codex && privacyguard start
```

`setup codex` downloads the release's GGUF, system prompt, and chat template. It checks their SHA-256 hashes and registers MCP. `start` launches PrivacyGuard with the local model. Use `privacyguard setup claude` for Claude Code or `privacyguard setup` for browser-only use.

The unpacked Apple Silicon demo passed both synthetic cases and MCP discovery. Download, cache reuse, and offline startup were tested with synthetic model files. The product installer still needs a run on a fresh Mac. The full local checkout includes release instructions in `backend/release/README.md`.

## Browser and MCP

The browser shows each suggested redaction in context. You decide which ones to approve. The service checks the original file's hash and verifies the exported PDF before offering the download.

The rules in `agent.md` govern which values can go into matching form fields.

| Rule | What happens |
| --- | --- |
| `[auto]` | Fill the field automatically |
| `[ask]` | Ask you before filling the field |
| `[never]` | Keep the field blocked |

Codex and Claude Code can start the same jobs through MCP. They receive the job ID and status. You approve changes and download results in the local browser. The full local checkout includes backend setup in `backend/README.md`.

## Models

The offline demo runs **Qwen3.5-2B S1**, trained on Distil Labs, as a Q4_K_M GGUF with `llama-server`. The local 2B adapter trained on 199 examples is slated for the Windows handoff. The full local checkout includes S1 setup and tests in `poc/OFFLINE-DEMO.md`.

### Model quality on 138 D2 cases

[![Three charts showing the 2B judge score, 0.8B classification accuracy, and 2B contract, VAULT, and exact-answer passes](assets/model-metrics/model-quality.png)](assets/model-metrics/model-quality.png)

| Model and metric | Base model | After fine-tuning | Lift |
| --- | ---: | ---: | ---: |
| **Qwen3.5-2B** · Judge score | 0.216 | **0.846** | **+63.0 percentage points** on the judge scale |
| **Qwen3.5-0.8B** · Correct classifications | 80/138 (58.0%) | **115/138 (83.3%)** | **+25.4 percentage points** |

The lifts use the scores and counts before rounding. Windows 181 and Windows 199 are 2B runs named by training set size. The strict contract checks the JSON and the exact text and order of spans. The VAULT check also checks which field values the model can use.

### Errors and trainer time

[![Three charts showing missed and extra redactions, missed instructions and false alarms, and 0.8B trainer time](assets/model-metrics/model-errors-and-time.png)](assets/model-metrics/model-errors-and-time.png)

Redaction errors count the exact text, type, and occurrence of each span. The warning comparison counts an unreadable flag as no warning. Trainer times are from one run per setup. The Windows run used WSL2 and an RTX 4070 SUPER. [Model and testing work](https://github.com/Gerafftes/PrivacyGuard/issues/2)

## Test status

The S1 import passed with a new synthetic text PDF and an AcroForm. The tests checked the removed text, saved field values, and blocked IBAN field. A follow-up user test confirmed the import in the browser.

The full-model GGUF still needs acceptance testing. So do the iPhone test in airplane mode and MCP under a standard Windows account. The Aikido scan needs the local scanner. [App and Aikido](https://github.com/Gerafftes/PrivacyGuard/issues/1)
