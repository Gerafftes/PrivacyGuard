#!/bin/sh
set -eu

cd "$(dirname "$0")"
cargo build --locked --bin local
cargo build --locked --lib --no-default-features --target wasm32-unknown-unknown --release
mkdir -p web-dist
cp web/index.html web/app.css web-dist/
printf '%s\n' "import init from '/privacyguard_pdf_app.js';" 'await init();' > web-dist/run.js
wasm-bindgen --target web --no-typescript --out-dir web-dist target/wasm32-unknown-unknown/release/privacyguard_pdf_app.wasm
