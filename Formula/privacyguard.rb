class Privacyguard < Formula
  desc "Local PDF redaction and form filling with browser review and MCP"
  homepage "https://github.com/Gerafftes/PrivacyGuard"
  url "https://github.com/Gerafftes/PrivacyGuard/releases/download/v0.1.0/privacyguard-0.1.0-corresponding-source.tar.gz"
  sha256 "151e15aa1a9f30d2ee7c981ca4b0481b27786da90575d238aaf67faf78db4a0e"
  license "AGPL-3.0-only"

  revision 1

  bottle do
    root_url "https://github.com/Gerafftes/PrivacyGuard/releases/download/v0.1.0"
    sha256 cellar: :any_skip_relocation, arm64_sequoia: "87fb9d164b3bb40e96664bdad4f4e8dabee0a5e5c073c3e26288009892763281"
  end

  depends_on "cmake" => :build
  depends_on "node@22" => :build
  depends_on "rust" => :build
  depends_on arch: :arm64
  depends_on macos: :sonoma
  depends_on "python@3.12"

  resource "llama.cpp" do
    url "https://codeload.github.com/ggml-org/llama.cpp/tar.gz/620d2225cc436ab0b001e3200e590e3b286ef9ab"
    sha256 "1d4a987d9bd048f6e93107e838026438df70fbde237fc0c69c63d600512b4bd9"
  end

  def fetch
    %w[backend apps/pdf-app].each do |project|
      system "cargo", "fetch", "--manifest-path", "#{project}/Cargo.toml", *std_cargo_fetch_args
    end
    cd "apps/workspace" do
      system "npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"
    end
  end

  def install
    # The original source archive pins the same model files in the former tap.
    inreplace "backend/release/macos/model-manifest.json",
              "github.com/Gerafftes/homebrew-privacyguard/releases/",
              "github.com/Gerafftes/PrivacyGuard/releases/"

    system "cargo", "build", "--release", "--locked", "--offline", "--bins",
                    "--manifest-path", "backend/Cargo.toml"
    system "cargo", "build", "--release", "--locked", "--offline", "--bin", "local",
                    "--manifest-path", "apps/pdf-app/Cargo.toml"
    cd "apps/workspace" do
      system "npm", "run", "lint"
      system "npm", "run", "build"
    end

    libexec.install "backend/release/privacyguard.py", "backend/release/models.py",
                    "backend/release/demo-fixtures.json", "backend/browser.py", "backend/pilot.html",
                    "backend/macos-mcp.sb", "backend/release/macos/model-manifest.json"
    (libexec/"bin").install %w[privacyguardd privacyguardctl privacyguard-mcp].map { |name| "backend/target/release/#{name}" }
    (libexec/"bin").install "apps/pdf-app/target/release/local" => "privacyguard-pdf-gateway"

    product = libexec/"product"
    product.install "backend/release/macos/start-product", "apps/workspace/dist" => "app",
                    "backend/windows/test-fixtures" => "fixtures"

    licenses = pkgshare/"licenses"
    licenses.install "LICENSE" => "AGPL-3.0.txt"
    %w[react react-dom scheduler lucide-react pdfjs-dist].each do |library|
      licenses.install "apps/workspace/node_modules/#{library}/LICENSE" => "#{library}.txt"
    end

    resource("llama.cpp").stage do
      system "cmake", "-S", ".", "-B", "build", *std_cmake_args,
                      "-DBUILD_SHARED_LIBS=OFF", "-DGGML_METAL=OFF", "-DGGML_NATIVE=OFF", "-DGGML_OPENMP=OFF",
                      "-DLLAMA_BUILD_EXAMPLES=OFF", "-DLLAMA_BUILD_TESTS=OFF", "-DLLAMA_BUILD_APP=OFF",
                      "-DLLAMA_BUILD_UI=OFF", "-DLLAMA_USE_PREBUILT_UI=OFF", "-DLLAMA_OPENSSL=OFF",
                      "-DLLAMA_BUILD_NUMBER=11669", "-DLLAMA_BUILD_COMMIT=620d2225c"
      system "cmake", "--build", "build", "--target", "llama-server", "--parallel", ENV.make_jobs.to_s
      (product/"runtime").install "build/bin/llama-server"
      licenses.install "LICENSE" => "llama.cpp.txt"
    end

    (bin/"privacyguard").write <<~SH
      #!/bin/sh
      export PRIVACYGUARD_EXECUTABLE="#{HOMEBREW_PREFIX}/bin/privacyguard"
      exec "#{Formula["python@3.12"].opt_bin}/python3.12" -E -B "#{opt_libexec}/privacyguard.py" "$@"
    SH
  end

  def caveats
    <<~EOS
      Run privacyguard setup, then privacyguard start.
      Use privacyguard setup codex or privacyguard setup claude to also register MCP.
    EOS
  end

  test do
    assert_match "start an installed model release", shell_output("#{bin}/privacyguard --help")
    protocol = <<~JSON
      {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}
      {"jsonrpc":"2.0","method":"notifications/initialized"}
      {"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
    JSON
    assert_match "get_job_status", pipe_output("#{libexec}/bin/privacyguard-mcp 18767", protocol)
  end
end
