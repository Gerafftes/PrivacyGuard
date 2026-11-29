#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")"
mkdir -p s1/distil/model-adapter
cd s1
preview=https://github.com/Gerafftes/homebrew-privacyguard/releases/download/v0.1.0-preview.1
runtime=llama-b11669-bin-ubuntu-x64.tar.gz

download() {
  local url=$1 destination=$2 digest=$3
  if printf '%s  %s\n' "$digest" "$destination" | sha256sum --check --status; then
    return
  fi
  local temporary
  temporary=$(mktemp "${destination}.XXXXXX")
  if curl --fail --location --retry 3 --output "$temporary" "$url" &&
     printf '%s  %s\n' "$digest" "$temporary" | sha256sum --check --status; then
    mv -- "$temporary" "$destination"
  else
    rm -f -- "$temporary"
    echo "Download or SHA-256 verification failed: $destination" >&2
    return 1
  fi
}

download "$preview/model.gguf" privacyguard-s1-Q4_K_M.gguf \
  98d2c385061fef452a53a3996afc49d9c09809bfa416c079e85218e56092da7a
download "$preview/system-prompt.txt" system-prompt.txt \
  eb8df2e3a2f4c6af2f9b07726ddff4ac47842f889308c81b45d90c151395ce0b
download "$preview/chat-template.jinja" distil/model-adapter/chat_template.jinja \
  273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80
download "$preview/QWEN-LICENSE.txt" QWEN-LICENSE.txt \
  bbedc3fda3305820b977265f01b8619d87570a6739de3a5582c3464840f1e57a
download "https://github.com/ggml-org/llama.cpp/releases/download/b11669/$runtime" "$runtime" \
  cf07c1c112d709bd67e522017471de57ed0ec8bea031d732c5422351c07f65ac
tar -xzf "$runtime" --no-same-owner
test -x llama-b11669/llama-server
