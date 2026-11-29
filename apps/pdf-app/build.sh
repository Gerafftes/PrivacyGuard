#!/bin/sh
set -eu

if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != --legacy ]; }; then
    echo "Usage: ./build.sh [--legacy]" >&2
    exit 2
fi
cd "$(dirname "$0")"
cargo build --locked --bin local
if [ "$#" -eq 0 ]; then
    cd ../workspace
    npm ci --no-audit --no-fund
    exec npm run build
fi
cargo build --locked --lib --no-default-features --target wasm32-unknown-unknown --release
mkdir -p web-dist
cp web/index.html web/app.css web-dist/
printf '%s\n' "import init from '/privacyguard_pdf_app.js';" 'await init();' > web-dist/run.js
wasm-bindgen --target web --no-typescript --out-dir web-dist target/wasm32-unknown-unknown/release/privacyguard_pdf_app.wasm
