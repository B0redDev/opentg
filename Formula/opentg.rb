class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.4.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.4.0/opentg-darwin-arm64.tar.gz"
      sha256 "8a2d0f3fb1f060334acec6103ce7633e418f07a317ab21a523ffc18e962d17e2"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.4.0/opentg-darwin-x64.tar.gz"
      sha256 "459617ac134d83f574ebc3dc8232939f4a3ebfd4bd42e9271811bdba390aae1b"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.4.0/opentg-linux-arm64.tar.gz"
      sha256 "0c87b112161e5b71824b2398718e213340345515c3bd615184cbcad201c47758"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.4.0/opentg-linux-x64.tar.gz"
      sha256 "c1a3cb601c96d9bb7ffbbb089d8117023d9ab78f9f722ac2b52e60e313df503c"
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
