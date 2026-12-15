class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.5.1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.1/opentg-darwin-arm64.tar.gz"
      sha256 "0ed05a5f22479e4a937f9b7338f8c5c1497bf64a72e1ef05be1120cf98412bc0"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.1/opentg-darwin-x64.tar.gz"
      sha256 "0f63797d862d6819f5dcc39eca386781e137ecde2f44cb8e15d2b165a53296c6"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.1/opentg-linux-arm64.tar.gz"
      sha256 "108150deee436291011ad2ce4335fff989227daad79540e9374f94a28d200d6a"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.1/opentg-linux-x64.tar.gz"
      sha256 "a716deb5d7f8224dae1d05441d7f55e96ae33c0823d03421fceee4e2f6c75c74"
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
