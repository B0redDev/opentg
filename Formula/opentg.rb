class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.3.3"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.3/opentg-darwin-arm64.tar.gz"
      sha256 "285166317a2b77815a8a2135b8b90fbe2794a897e71adce06a55cf52b6ffc5ba"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.3/opentg-darwin-x64.tar.gz"
      sha256 "324b59fb0fcd4530f7beb0637787a48f8809fca9e5976d0ef3e160549c266c87"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.3/opentg-linux-arm64.tar.gz"
      sha256 "c36b862ea7c58bc2e9e6604cf1bf18d6964950b9eb889eba10763989723dc831"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.3.3/opentg-linux-x64.tar.gz"
      sha256 "ac4288a1bb7a2aa0ea9af02a4c603ea6d742381d67594dc32290c8b0fcd9297b"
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
