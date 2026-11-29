#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")"
root=$PWD
start="$root/apps/pdf-app/start.sh"
daemon="$root/backend/target/debug/privacyguardd"

if (( $# == 0 )); then
  exec bash "$start" "$daemon"
fi
if (( $# != 1 )) || [[ "$1" != --s1 ]]; then
  echo 'Usage: bash start-test.sh [--s1]' >&2
  exit 2
fi

model="$root/s1"
runtime="$model/llama-b11669"
if [[ ! -x "$runtime/llama-server" ]]; then
  echo 'Run bash setup-model.sh first.' >&2
  exit 1
fi
export PRIVACYGUARD_LLAMA_SERVER="$runtime/llama-server"
export LD_LIBRARY_PATH="$runtime${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec bash "$start" "$daemon" "$model" "$root/apps/pdf-app/fixtures/model/agent.example.md"
