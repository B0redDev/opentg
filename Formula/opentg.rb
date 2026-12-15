class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.6.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.6.0/opentg-darwin-arm64.tar.gz"
      sha256 "111ccfd5c03309135624a00a9cf694a05dc35e35438b96b1c89bf2e4102e8c8e"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.6.0/opentg-darwin-x64.tar.gz"
      sha256 "7f82e262dd767733237f556df2c77de6fc2314b49a7bca20ae599bbb3a67d627"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.6.0/opentg-linux-arm64.tar.gz"
      sha256 "9e1e98480e22f0df31b0da6ecb9457faa3db45a6093fd0cc9804bfca464ee7f8"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.6.0/opentg-linux-x64.tar.gz"
      sha256 "7a0f31e4e3ff13c1f975feacb8239716dbe0e78175cec48f71b242f46d86cbbd"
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
