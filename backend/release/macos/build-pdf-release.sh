#!/bin/bash
set -euo pipefail

cd -- "$(dirname -- "$0")/../../.."
if [[ "$(uname -s)-$(uname -m)" != Darwin-arm64 ]]; then
    echo 'Build the product on an Apple Silicon Mac.' >&2
    exit 1
fi

tag=${1:?Usage: build-pdf-release.sh vVERSION /absolute/path/to/new-output-directory}
output=${2:?Provide a new output directory.}
stage=$(mktemp -d "${TMPDIR:-/tmp}/privacyguard-product.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT

# Use portable source paths in the native executables.
cargo_dir=${CARGO_HOME:-$HOME/.cargo}
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$PWD=."$'\x1f'"--remap-path-prefix=$cargo_dir=cargo-home"

cargo build --release --locked --manifest-path backend/Cargo.toml --bins
cargo build --release --locked --manifest-path apps/pdf-app/Cargo.toml --bin local
npm --prefix apps/workspace ci --no-audit --no-fund
npm --prefix apps/workspace run lint
npm --prefix apps/workspace run build
install -m 0755 apps/pdf-app/target/release/local backend/target/release/privacyguard-pdf-gateway

product="$stage/product"
mkdir -p "$product/runtime" "$product/licenses"
install -m 0755 backend/release/macos/start-product "$product/start-product"
install -m 0644 backend/release/macos/model-manifest.json "$product/model-manifest.json"
cp -R apps/workspace/dist "$product/app"
cp -R backend/windows/test-fixtures "$product/fixtures"
rm -- "$product/fixtures/.gitattributes"
install -m 0644 LICENSE "$product/licenses/AGPL-3.0.txt"

for library in react react-dom scheduler lucide-react pdfjs-dist; do
    install -m 0644 "apps/workspace/node_modules/$library/LICENSE" "$product/licenses/$library.txt"
done

llama_version=b11669
llama_asset="llama-$llama_version-bin-macos-arm64.tar.gz"
llama_archive="$stage/$llama_asset"
if [[ -n "${PRIVACYGUARD_LLAMA_ARCHIVE:-}" ]]; then
    cp -- "$PRIVACYGUARD_LLAMA_ARCHIVE" "$llama_archive"
else
    curl --fail --location --silent --show-error --retry 2 \
        "https://github.com/ggml-org/llama.cpp/releases/download/$llama_version/$llama_asset" \
        --output "$llama_archive"
fi
printf '%s  %s\n' 'dbed55493d72bc1ba2babc8770d669c2289b5bc4ee9fb2a4dfc158d45b7d13fd' "$llama_archive" | shasum -a 256 -c
tar -xzf "$llama_archive" -C "$stage"
install -m 0755 "$stage/llama-$llama_version/llama-server" "$product/runtime/llama-server"
cp -P "$stage/llama-$llama_version/"*.dylib "$product/runtime/"
install -m 0644 "$stage/llama-$llama_version/LICENSE" "$product/licenses/llama.cpp.txt"

python3 -B backend/release/build_macos.py --tag "$tag" --product "$product" --out "$output"
