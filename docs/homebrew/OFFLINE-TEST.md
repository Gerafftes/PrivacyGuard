# PrivacyGuard Preview 1 offline verification

Tested on Apple Silicon with Homebrew 7.0.12 and the Cask from the former Homebrew tap. Homebrew installed the exact release archive from its checksum-verified cache. The model, system prompt, and chat template were seeded into an isolated cache from the checked files. The installed `privacyguard setup` verified them before startup. The runtime was Homebrew's llama.cpp 0.7.0, build 11669 at `620d2225c`. macOS security settings remained active.

| Installed preview check | Result |
| --- | --- |
| Model from the installed preview | S1 Q4_K_M, SHA-256 `98d2c385061fef452a53a3996afc49d9c09809bfa416c079e85218e56092da7a`, loaded path confirmed |
| Rental application form | Exact validated JSON, IBAN blocked after approval and after skipping. The unmapped field stayed empty. |
| Rental agreement | Exact validated JSON, seven masks in order, all remaining text unchanged. The original comparison matched. |
| Offline execution | macOS denied a non-loopback TCP probe. Browser test observed zero external requests. |

The installed Cask archive SHA-256 is `0ac39f794ec207333daae760c5fc8db9b9a4d5dd3a616163abca6fa2c9651885`. The release exposes only the browser text preview. The test covers the two synthetic reference documents.
