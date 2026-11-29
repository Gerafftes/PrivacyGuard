#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")/../.."
if [[ "$(uname -s)-$(uname -m)" != Linux-x86_64 ]]; then
  echo 'Build this package on x64 Linux.' >&2
  exit 1
fi
output=${1:?Usage: build-test-package.sh /absolute/path/to/new-output-directory}
mkdir -- "$output"
output=$(cd -- "$output" && pwd)
bundle="$output/privacyguard-windows-wsl2-test"

cargo build --locked --manifest-path backend/Cargo.toml --bins
bash apps/pdf-app/build.sh
npm --prefix apps/workspace run lint

install -D -m 0644 backend/windows/TEST-PACKAGE.md "$bundle/README.md"
install -D -m 0755 backend/windows/start-test.sh "$bundle/start-test.sh"
install -D -m 0755 backend/windows/setup-model.sh "$bundle/setup-model.sh"
install -D -m 0755 apps/pdf-app/start.sh "$bundle/apps/pdf-app/start.sh"
install -D -m 0755 apps/pdf-app/target/debug/local "$bundle/apps/pdf-app/target/debug/local"
for executable in privacyguardd privacyguardctl privacyguard-mcp; do
  install -D -m 0755 "backend/target/debug/$executable" "$bundle/backend/target/debug/$executable"
done
strip --strip-debug "$bundle/apps/pdf-app/target/debug/local" "$bundle/backend/target/debug/"privacyguard*

mkdir -p "$bundle/apps/workspace"
cp -R backend/windows/test-fixtures "$bundle/apps/pdf-app/fixtures"
cp -R apps/workspace/dist "$bundle/apps/workspace/dist"
cargo_registry="${CARGO_HOME:-$HOME/.cargo}/registry/src"
mupdf_license=$(find "$cargo_registry" -path '*/mupdf-sys-0.8.0/mupdf/COPYING' -print -quit)
install -D -m 0644 "$mupdf_license" "$bundle/licenses/MuPDF-AGPL.txt"
git rev-parse HEAD > "$bundle/SOURCE-COMMIT"

cd -- "$output"
zip -q -r privacyguard-windows-wsl2-test.zip privacyguard-windows-wsl2-test
sha256sum privacyguard-windows-wsl2-test.zip > SHA256SUMS
