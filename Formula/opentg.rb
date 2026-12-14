class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.3.2"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.2/opentg-darwin-arm64.tar.gz"
      sha256 "fbd28108a9add2867630b3662881e19a3aeaa5a306e6ced87e3f6117a52f06c8"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.2/opentg-darwin-x64.tar.gz"
      sha256 "cc5053be2ac4bc58690cafec24b2ef5644f2b4d509d3d5e276a102e74fdb001c"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.2/opentg-linux-arm64.tar.gz"
      sha256 "3ce3b60faaa7e562707e8dff11a4e37490050f7a311c5172fb5ae00f4f8b5499"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.2/opentg-linux-x64.tar.gz"
      sha256 "7776a9f44af05a4ee361666a2d8e1238e9d5f957fe4a1c546a503b1354200db3"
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
