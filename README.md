# PrivacyGuard Preview

PrivacyGuard helps fill forms and redact personal data from pasted text in a local browser. This Apple Silicon preview uses the S1 Q4_K_M model.

## Install on macOS 14 or newer

```sh
brew install --cask gerafftes/privacyguard/privacyguard
privacyguard setup
privacyguard start
```

Setup downloads and verifies the model files once. Open the loopback URL printed by `privacyguard start` to use the preview. The model runs locally on the CPU using Homebrew’s llama.cpp. The supplied form and rental-agreement examples use synthetic data. See the [installed preview offline checks](OFFLINE-TEST.md).

[Preview downloads and checksums](https://github.com/Gerafftes/homebrew-privacyguard/releases/tag/v0.1.0-preview.1)

The model derives from [Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) under Apache 2.0. The runtime is provided by the [Homebrew llama.cpp package](https://formulae.brew.sh/formula/llama.cpp).
