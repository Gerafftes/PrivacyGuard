#!/bin/sh
set -eu

cd "$(dirname "$0")"
cargo build --locked --bin local
cargo build --locked --lib --no-default-features --target wasm32-unknown-unknown --release
mkdir -p dist
cp web/index.html web/app.css dist/
printf '%s\n' "import init from '/privacyguard_person2.js';" 'await init();' > dist/run.js
wasm-bindgen --target web --no-typescript --out-dir dist target/wasm32-unknown-unknown/release/privacyguard_person2.wasm
