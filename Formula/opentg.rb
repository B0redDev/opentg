class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.3.1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.1/opentg-darwin-arm64.tar.gz"
      sha256 "815e5a8e54ace0bd783c481af7563889c419488da2c96beaca2313c062b47051"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.1/opentg-darwin-x64.tar.gz"
      sha256 "c31184a59e3a4cffff3bf532661c5a4fd1598aebcb7e092f2b5b27f2cd3f6982"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.1/opentg-linux-arm64.tar.gz"
      sha256 "68e5b88d71de85e669528a13a532bc449faa6fece0a20aa732d2b134269724ac"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.1/opentg-linux-x64.tar.gz"
      sha256 "32dc0a32d5cc6be752e19618c2e903479da199ca696310ec0a2f30cd85a7e53d"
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
