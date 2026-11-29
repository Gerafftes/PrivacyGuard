#!/bin/sh
set -eu

if [ "$#" -ne 1 ] || [ ! -x "$1" ]; then
    echo "Usage: ./start.sh /absolute/path/to/privacyguardd" >&2
    exit 2
fi
pilot_daemon=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
cd "$(dirname "$0")"
pilot_runtime=$(mktemp -d /tmp/pg-person2.XXXXXX)

cleanup() {
    trap '' INT TERM
    if [ -n "${gateway_pid:-}" ]; then
        kill "$gateway_pid" 2>/dev/null || true
        wait "$gateway_pid" 2>/dev/null || true
    fi
    if [ -n "${pilot_pid:-}" ]; then
        kill "$pilot_pid" 2>/dev/null || true
        wait "$pilot_pid" 2>/dev/null || true
    fi
    rm -rf -- "$pilot_runtime"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
pilot_runtime=$(cd "$pilot_runtime" && pwd -P)

"$pilot_daemon" fixtures/d2.json "$pilot_runtime/operator.sock" 0 &
pilot_pid=$!
while [ ! -S "$pilot_runtime/operator.sock" ] && kill -0 "$pilot_pid" 2>/dev/null; do sleep 1; done
test -S "$pilot_runtime/operator.sock"
printf 'Zugangscode-Datei %s\n' "$pilot_runtime/browser-token"
target/debug/local "$pilot_runtime/operator.sock" dist "$pilot_runtime/browser-token" fixtures &
gateway_pid=$!
wait "$gateway_pid"
