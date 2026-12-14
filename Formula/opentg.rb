class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.3.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.0/opentg-darwin-arm64.tar.gz"
      sha256 "194bc9a04d47887a2ab3ffd88726ec4c0982662dc6c1e587d523c3eed735f284"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.0/opentg-darwin-x64.tar.gz"
      sha256 "d4b7dfbe6e0666029c86f2427cbafb01244b4d6315f8fe731fa2d8c8478c1318"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.0/opentg-linux-arm64.tar.gz"
      sha256 "2f757433d23fdbac9c82758b4f2b3c7c9a210a500700f57824e5e64a19008fa6"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.0/opentg-linux-x64.tar.gz"
      sha256 "b7252fcc7c59eaab987b2ef3bb3e74dcc22ce561157f5a81e02583d5a2ec9402"
    end
  end

  def install
    bin.install "opentg", "opentg-window"
  end

  def caveats
    "Run `opentg setup` to log in and wire your agents."
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/opentg --version")
  end
end
