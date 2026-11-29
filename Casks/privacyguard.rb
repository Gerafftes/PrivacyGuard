cask "privacyguard" do
  version "0.1.0"
  sha256 "cacaf5b9a0d5b5cb4ff1a300a3223622169cff4f05370ea606fc04bb516e886c"

  url "https://github.com/Gerafftes/homebrew-privacyguard/releases/download/v#{version}/privacyguard-0.1.0-macos-arm64.tar.gz"
  name "PrivacyGuard"
  desc "Local PDF redaction and form filling with browser review and MCP"
  homepage "https://github.com/Gerafftes/homebrew-privacyguard"

  depends_on arch: :arm64
  depends_on macos: :sonoma
  depends_on formula: "python@3.12"

  command_wrapper "privacyguard", content: <<~SH
    #!/bin/sh
    export PRIVACYGUARD_EXECUTABLE="#{HOMEBREW_PREFIX}/bin/privacyguard"
    exec "#{HOMEBREW_PREFIX}/opt/python@3.12/bin/python3.12" -E -B "#{staged_path}/privacyguard/privacyguard.py" "$@"
  SH

  caveats <<~EOS
    Run privacyguard setup, then privacyguard start.
    Use privacyguard setup codex or privacyguard setup claude to also register MCP.
    Corresponding source: https://github.com/Gerafftes/homebrew-privacyguard/releases/tag/v0.1.0
  EOS
end
