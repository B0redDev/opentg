class Opentg < Formula
  desc "Your own Telegram account from the command line, for you and your agents"
  homepage "https://github.com/B0redDev/opentg"
  version "0.2.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.2.0/opentg-darwin-arm64.tar.gz"
      sha256 "954968dc1d9b2e5a9a04bc24af47246043dbaa9b3248dc974a4cbe647c960a34"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.2.0/opentg-darwin-x64.tar.gz"
      sha256 "4f2e677c96ae352b074c9d466fb4901696669156845d01f8661fb2028d51136e"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/B0redDev/opentg/releases/download/v0.2.0/opentg-linux-arm64.tar.gz"
      sha256 "b0639b8e4d1f52f0f3c9a5b19cf3ad8958c44d4d23095ccd5cee4830a8d59b37"
    end
    on_intel do
      url "https://github.com/B0redDev/opentg/releases/download/v0.2.0/opentg-linux-x64.tar.gz"
      sha256 "b9fb8b26694ae55a344a81b48b89db006c8aa0863cadf7840e1ac85af4368fcc"
    end
  end

  def install
    bin.install "opentg"
  end

  def caveats
    "Run `opentg setup` to log in and wire your agents."
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/opentg --version")
  end
end
