#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")"
root=$PWD
model_args=()
if (( $# > 1 )) || { (( $# == 1 )) && [[ "$1" != --s1 ]]; }; then
  echo 'Usage: bash start-test.sh [--s1]' >&2
  exit 2
fi
if (( $# == 1 )); then
  model="$root/s1"
  runtime="$model/llama-b11669"
  if [[ ! -x "$runtime/llama-server" ]]; then
    echo 'Run bash setup-model.sh first.' >&2
    exit 1
  fi
  export PRIVACYGUARD_LLAMA_SERVER="$runtime/llama-server"
  export LD_LIBRARY_PATH="$runtime${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  model_args=("$model" "$root/apps/pdf-app/fixtures/model/agent.example.md")
fi

exec bash "$root/apps/pdf-app/start.sh" "$root/backend/target/debug/privacyguardd" "${model_args[@]}"
