class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.5.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.0/opentg-darwin-arm64.tar.gz"
      sha256 "dc973c88037d3e05baf9d60a37b7e1627b6a93ad79fb2447f4b6ea06fea733a2"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.0/opentg-darwin-x64.tar.gz"
      sha256 "80c40a17cc9db5db891ee0c4f3cb597aefec02c3a7e16753f27384e77bf33fec"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.0/opentg-linux-arm64.tar.gz"
      sha256 "6054baa847f4ed49476fe6414b81cf583fcfba1a6233728cb3663c654e981f21"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.5.0/opentg-linux-x64.tar.gz"
      sha256 "156d71951d21029759b543b7dad36b7ddef1c5a598375a09de45d72e5d3dedb1"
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
