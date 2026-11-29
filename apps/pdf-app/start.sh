#!/bin/sh
set -eu

if [ "$#" -lt 1 ] || [ "$#" -gt 3 ] || [ ! -x "$1" ]; then
    echo "Usage: ./start.sh /path/to/privacyguardd [/path/to/s1-offline-demo [/path/to/agent.md]]" >&2
    exit 2
fi
pilot_daemon=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
if [ "$#" -ge 2 ]; then
    s1=$(cd "$2" && pwd -P)
    gguf="$s1/privacyguard-s1-Q4_K_M.gguf"
    template="$s1/distil/model-adapter/chat_template.jinja"
    PRIVACYGUARD_MODEL_PROMPT="$s1/system-prompt.txt"
    PRIVACYGUARD_MODEL_PORT=${PRIVACYGUARD_MODEL_PORT:-18766}
    export PRIVACYGUARD_MODEL_PROMPT PRIVACYGUARD_MODEL_PORT
    case "$PRIVACYGUARD_MODEL_PORT" in
        ""|*[!0-9]*) echo "Invalid local model port." >&2; exit 2 ;;
    esac
    if [ "${#PRIVACYGUARD_MODEL_PORT}" -gt 5 ] ||
       [ "$PRIVACYGUARD_MODEL_PORT" -lt 1 ] || [ "$PRIVACYGUARD_MODEL_PORT" -gt 65535 ]; then
        echo "Invalid local model port." >&2
        exit 2
    fi
    for model_input in "$gguf" "$template" "$PRIVACYGUARD_MODEL_PROMPT"; do
        test -f "$model_input"
    done
    unset PRIVACYGUARD_VAULT_FILE
    if [ "$#" -eq 3 ]; then
        PRIVACYGUARD_VAULT_FILE=$(cd "$(dirname "$3")" && pwd -P)/$(basename "$3")
        export PRIVACYGUARD_VAULT_FILE
    fi
else
    unset PRIVACYGUARD_MODEL_PORT PRIVACYGUARD_MODEL_PROMPT PRIVACYGUARD_VAULT_FILE
fi
cd "$(dirname "$0")"
web_dist=${PRIVACYGUARD_WEB_DIST:-../workspace/dist}
if [ ! -x target/debug/local ] || [ ! -f "$web_dist/index.html" ]; then
    echo "Build the browser assets and gateway first (./build.sh)." >&2
    exit 1
fi
pilot_runtime=$(mktemp -d /tmp/pg-pdf-app.XXXXXX)

cleanup() {
    trap '' INT TERM
    for child in "${gateway_pid:-}" "${pilot_pid:-}" "${model_pid:-}"; do
        if [ -n "$child" ]; then
            kill "$child" 2>/dev/null || true
            wait "$child" 2>/dev/null || true
        fi
    done
    rm -rf -- "$pilot_runtime"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
pilot_runtime=$(cd "$pilot_runtime" && pwd -P)

if [ "$#" -ge 2 ]; then
    health="http://127.0.0.1:$PRIVACYGUARD_MODEL_PORT/health"
    if curl -q --noproxy '*' -s --max-time 1 "$health" >/dev/null 2>&1; then
        echo "Local model port already in use." >&2
        exit 1
    fi
    "${PRIVACYGUARD_LLAMA_SERVER:-llama-server}" \
        --model "$gguf" --alias privacyguard-s1 --offline --no-ui \
        --host 127.0.0.1 --port "$PRIVACYGUARD_MODEL_PORT" --ctx-size 8192 --parallel 1 \
        --jinja --chat-template-file "$template" --chat-template-kwargs '{"enable_thinking":false}' \
        --no-cache-prompt --log-disable >/dev/null 2>&1 &
    model_pid=$!
    tries=0
    until curl -q --noproxy '*' -fs --max-time 1 "$health" >/dev/null 2>&1; do
        if [ "$tries" -ge 60 ] || ! kill -0 "$model_pid" 2>/dev/null; then
            echo "S1 did not start. Check llama-server, model files and local port." >&2
            exit 1
        fi
        tries=$((tries+1))
        sleep 1
    done
    kill -0 "$model_pid" 2>/dev/null
fi

"$pilot_daemon" fixtures/d2.json "$pilot_runtime/operator.sock" 0 &
pilot_pid=$!
while [ ! -S "$pilot_runtime/operator.sock" ] && kill -0 "$pilot_pid" 2>/dev/null; do sleep 1; done
test -S "$pilot_runtime/operator.sock"
printf 'Zugangscode-Datei %s\n' "$pilot_runtime/browser-token"
target/debug/local "$pilot_runtime/operator.sock" "$web_dist" "$pilot_runtime/browser-token" fixtures &
gateway_pid=$!
wait "$gateway_pid"
