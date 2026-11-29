<h1 align="center">PrivacyGuard</h1>

<p align="center">
  PrivacyGuard redacts personal data from text and PDFs. It fills PDF forms with values from a local vault. Documents, vault data, and results stay on your device.
</p>

<p align="center">
  <a href="https://youtu.be/eLX2YbvIyY4">How it works</a>
</p>

<p align="center">
  <a href="#getting-started"><img src="https://img.shields.io/badge/Processing-local-176B52" alt="Local processing"></a>
  <a href="#codex-and-claude-code"><img src="https://img.shields.io/badge/MCP-Codex%20%2B%20Claude%20Code-3158A0" alt="Codex and Claude Code via MCP"></a>
  <a href="#models"><img src="https://img.shields.io/badge/Model-S1%20GGUF-6554A4" alt="S1 GGUF model"></a>
</p>

<p align="center">
  <a href="docs/demo/README.md">Workflow diagram</a>
</p>

## Getting started

### Homebrew installation

Use an Apple Silicon Mac with [Homebrew](https://brew.sh/). The prebuilt Homebrew bottle supports macOS 15 and later.

1. Install PrivacyGuard.

   ```sh
   brew tap gerafftes/privacyguard https://github.com/Gerafftes/PrivacyGuard.git
   brew install --formula gerafftes/privacyguard/privacyguard
   ```

2. Download and verify S1 (about 1.27 GB).

   ```sh
   privacyguard setup
   ```

   For MCP, install the client first and use `privacyguard setup codex` or `privacyguard setup claude` instead.

3. Start the local browser app and MCP service.

   ```sh
   privacyguard start
   ```

4. Open the printed local URL and use the login code from the file named in Terminal. Start with the bundled synthetic examples or import a PDF. For an MCP job, use the document ID shown under **Documents**.

If you installed PrivacyGuard from the former tap or used the cask, [switch to the new tap first](docs/homebrew/README.md#switch-from-the-former-tap).

[macOS release, checksums and corresponding source](https://github.com/Gerafftes/PrivacyGuard/releases/tag/v0.1.0) · [Homebrew usage guide](docs/homebrew/README.md)

### Windows installation (WSL2)

Use Windows 11 x64 with Ubuntu 24.04 on WSL2. You need access to this private GitHub repository.

1. Download `privacyguard-windows-wsl2-test.zip` and `SHA256SUMS`. In Ubuntu, run `cd ~ && explorer.exe .` and copy both files into the folder that opens. [Windows test release](https://github.com/Gerafftes/PrivacyGuard/releases/tag/windows-wsl2-test.1)

2. In Ubuntu, install the dependencies and verify the ZIP before extracting it.

   ```bash
   cd ~
   sudo apt update && sudo apt install unzip curl libgomp1
   sha256sum -c SHA256SUMS && unzip privacyguard-windows-wsl2-test.zip
   ```

3. Start PrivacyGuard from the extracted folder. Leave this terminal open.

   ```bash
   cd ~/privacyguard-windows-wsl2-test && bash start-test.sh
   ```

4. Open the printed URL in your Windows browser. In a second Ubuntu terminal, use `cat` to read the login code from the file listed after `Zugangscode-Datei`. Enter the code in the browser.

[Full Windows setup, including WSL2 and optional S1](https://github.com/Gerafftes/PrivacyGuard/releases/download/windows-wsl2-test.1/WINDOWS-SETUP.md)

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

Redaction errors count the exact text, type, and occurrence of each span. The warning comparison counts an unreadable flag as no warning.

The recorded 0.8B trainer runs took 66.51 s on Windows WSL2 with an RTX 4070 SUPER and 225.83 s on Distil.
