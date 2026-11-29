# PrivacyGuard

PrivacyGuard redacts personal data from text and PDFs. It fills PDF forms with values from a local vault. Documents, vault data, and results stay on your device.

[![Local processing](https://img.shields.io/badge/Processing-local-176B52)](#getting-started)
[![Codex and Claude Code via MCP](https://img.shields.io/badge/MCP-Codex%20%2B%20Claude%20Code-3158A0)](#codex-and-claude-code)
[![S1 GGUF model](https://img.shields.io/badge/Model-S1%20GGUF-6554A4)](#models)

## Getting started

### Offline text demo

On a Mac, open the mobile chat prototype from the project directory.

```sh
open apps/text-demo/index.html
```

Choose **Schwärzung testen** to try redaction or **Formular testen** to fill a form. You can also paste your own text. The HTML prototype works offline with fixed rules.

### Local PDF app

The PDF app needs the separately supplied synthetic fixtures, a built copy of `privacyguardd`, and the S1 model directory. From the repository root, start the [PDF app](apps/pdf-app/) with the example vault.

```sh
cd apps/pdf-app

pg=../../backend/target/debug
pg_data=../../private
pg_vault=fixtures/model

./start.sh \
  "$pg/privacyguardd" \
  "$pg_data/s1-offline-demo" \
  "$pg_vault/agent.example.md"
```

Choose a text PDF or an empty AcroForm in the browser. Register it for a local model run, then start the job.

### Homebrew installation

The Apple Silicon preview runs the browser text demo. Install it with Homebrew, then download and verify the local S1 model.

```sh
pg_tap=gerafftes/privacyguard
pg=$pg_tap/privacyguard

brew install --cask "$pg" &&
privacyguard setup &&
privacyguard start
```

The installed preview passed the two synthetic offline cases. The local PDF app above covers PDF import and MCP. [Preview release](https://github.com/Gerafftes/homebrew-privacyguard/releases/tag/v0.1.0-preview.1) · [Offline test report](https://github.com/Gerafftes/homebrew-privacyguard/blob/main/OFFLINE-TEST.md)

## Browser and MCP

### Review and export

The browser shows each suggested redaction in context. You decide which ones to approve. The service checks the original file's hash and verifies the exported PDF before offering the download.

### Vault rules

The rules in `agent.md` govern which values can go into matching form fields.

| Rule | What happens |
| --- | --- |
| `[auto]` | Fill the field automatically |
| `[ask]` | Ask you before filling the field |
| `[never]` | Keep the field blocked |

### Codex and Claude Code

Codex and Claude Code can start the same jobs through MCP. They receive the job ID and status. You approve changes and download results in the local browser. [Backend setup](backend/README.md)

## Models

### S1 and the Windows adapter

The offline demo runs **Qwen3.5-2B S1**, trained on Distil Labs, as a Q4_K_M GGUF with `llama-server`. The local 2B adapter trained on 199 examples is slated for the Windows handoff. [S1 demo setup and tests](docs/guides/offline-s1-demo.md)

### Model quality on 138 D2 cases

[![Three charts showing the 2B judge score, 0.8B classification accuracy, and 2B contract, VAULT, and exact-answer passes](assets/model-metrics/model-quality.png)](assets/model-metrics/model-quality.png)

| Model and metric | Base model | After fine-tuning | Lift |
| --- | ---: | ---: | ---: |
| **Qwen3.5-2B** · Judge score | 0.216 | **0.846** | **+63.0 percentage points** on the judge scale |
| **Qwen3.5-0.8B** · Correct classifications | 80/138 (58.0%) | **115/138 (83.3%)** | **+25.4 percentage points** |

The lifts use the scores and counts before rounding. Windows 181 and Windows 199 are 2B runs named by training set size. The strict contract checks the JSON and the exact text and order of spans. The VAULT check also checks which field values the model can use.

### Errors and quantization

[![Three charts showing missed and extra redactions, missed instructions and false alarms, and S1 model size in BF16 and Q4_K_M](assets/model-metrics/model-errors-and-quantization.png)](assets/model-metrics/model-errors-and-quantization.png)

The same fine-tuned S1 model went from **3.78 GB in BF16** to **1.27 GB in Q4_K_M**, a **66.2% smaller** GGUF. Both versions returned byte-identical raw replies on two offline D2 cases, one form and one redaction. [Offline S1 comparison](docs/guides/offline-s1-demo.md)

Redaction errors count the exact text, type, and occurrence of each span. The warning comparison counts an unreadable flag as no warning. [Model and testing work](https://github.com/Gerafftes/PrivacyGuard/issues/2)

The recorded 0.8B trainer runs took 66.51 s on Windows WSL2 with an RTX 4070 SUPER and 225.83 s on Distil.

## Test status

### Verified locally

The S1 import passed with a new synthetic text PDF and an AcroForm. The tests checked the removed text, saved field values, and blocked IBAN field. A follow-up user test confirmed the import in the browser.

### Pending checks

The full-model GGUF still needs acceptance testing. So do the iPhone test in airplane mode and MCP under a standard Windows account. The Aikido scan needs the local scanner. [Project tracker](docs/tracker.html) · [App and Aikido](https://github.com/Gerafftes/PrivacyGuard/issues/1)
