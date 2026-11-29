cask "privacyguard" do
  version "0.1.0-preview.1"
  sha256 "0ac39f794ec207333daae760c5fc8db9b9a4d5dd3a616163abca6fa2c9651885"

  url "https://github.com/Gerafftes/homebrew-privacyguard/releases/download/v#{version}/privacyguard-#{version}-macos-arm64.tar.gz"
  name "PrivacyGuard Preview"
  desc "Local browser preview for text redaction and form review"
  homepage "https://github.com/Gerafftes/homebrew-privacyguard"

  depends_on arch: :arm64
  depends_on macos: :sonoma
  depends_on formula: ["python@3.12", "llama.cpp"]

  command_wrapper "privacyguard", content: <<~SH
    #!/bin/sh
    export PRIVACYGUARD_LLAMA_SERVER="#{HOMEBREW_PREFIX}/opt/llama.cpp/bin/llama-server"
    export PRIVACYGUARD_EXECUTABLE="#{HOMEBREW_PREFIX}/bin/privacyguard"
    exec "#{HOMEBREW_PREFIX}/opt/python@3.12/bin/python3.12" -E -B "#{staged_path}/privacyguard/privacyguard.py" "$@"
  SH

  caveats "Run privacyguard setup, then privacyguard start."
end
