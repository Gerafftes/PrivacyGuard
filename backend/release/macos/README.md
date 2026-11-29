# Build the PrivacyGuard macOS PDF release

The application source in this release is provided under the GNU Affero General Public License version 3. The bundled third-party components retain their licenses. The binary archive includes their license notices.

On an Apple Silicon Mac with Xcode Command Line Tools, Rust 1.96, Node.js 22, npm and Python 3.12, run from the source directory.

```sh
bash backend/release/macos/build-pdf-release.sh v0.1.0 "${TMPDIR:-/tmp}/privacyguard-release"
```

The script builds the PDF gateway, backend and MCP adapter from the Cargo lockfiles. It builds the browser app from the npm lockfile and packages the synthetic examples. It pins the upstream llama.cpp b11669 runtime by SHA-256. The runtime source is available in the [llama.cpp b11669 tag](https://github.com/ggml-org/llama.cpp/tree/b11669). The corresponding-source archive includes the exact MuPDF Rust crate distributions in `third-party/`. Their file checksums are pinned in `apps/pdf-app/Cargo.lock`, with the upstream release crates also available from [mupdf](https://crates.io/crates/mupdf/0.8.0) and [mupdf-sys](https://crates.io/crates/mupdf-sys/0.8.0).

The build produces the binary archive, a SHA-256 file and the matching Homebrew cask for [Gerafftes/homebrew-privacyguard](https://github.com/Gerafftes/homebrew-privacyguard). The versioned model, system prompt and chat template are downloaded separately by the installed `privacyguard setup` command.
