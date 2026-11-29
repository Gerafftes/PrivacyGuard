class Privacyguard < Formula
  desc "Local PrivacyGuard document assistant and MCP adapter"
  homepage "https://github.com/Gerafftes/homebrew-privacyguard"
  url "https://github.com/Gerafftes/homebrew-privacyguard/releases/download/v0.1.0-preview.1/privacyguard-0.1.0-preview.1-macos-arm64.tar.gz"
  version "0.1.0-preview.1"
  sha256 "d0181b015c49c07754333592bda64734fbb43edf2d9db7a4752b557c0c44cfbb"
  depends_on :macos
  depends_on arch: :arm64
  depends_on "python@3.12"

  def install
    libexec.install Dir["*"]
    (bin/"privacyguard").write <<~SH
      #!/bin/sh
      export PRIVACYGUARD_EXECUTABLE="#{opt_bin}/privacyguard"
      exec "#{Formula["python@3.12"].opt_bin}/python3.12" -E -B "#{opt_libexec}/privacyguard.py" "$@"
    SH
  end

  def caveats
    <<~EOS
      privacyguard setup && privacyguard start
    EOS
  end

  test do
    input = <<~JSON
      {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}
      {"jsonrpc":"2.0","method":"notifications/initialized"}
      {"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
    JSON
    assert_match '"name":"get_job_status"', pipe_output(%("#{libexec}/bin/privacyguard-mcp" 18767), input, 0)
  end
end
