class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.7.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.7.0/opentg-darwin-arm64.tar.gz"
      sha256 "fdf15833930049556286cf9256f11741c43537dfb125ae1e1b28643e29d2c049"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.7.0/opentg-darwin-x64.tar.gz"
      sha256 "8eedfe87230d59b304bb1596a0c052370622593ab00a381450ce16c952b2d328"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.7.0/opentg-linux-arm64.tar.gz"
      sha256 "40c7e67d3329005c594463dcc1112827f314233670476eeb548cdcc50c900c89"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.7.0/opentg-linux-x64.tar.gz"
      sha256 "ca80fae0577c313f00e5746bd62817a6c722596b21e575e068aa00ea94867a6b"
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
