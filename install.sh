#!/bin/sh
# Installs the latest opentg release into ~/.local/bin (or $OPENTG_INSTALL_DIR).
set -eu

repo="B0redDev/opentg"
dir="${OPENTG_INSTALL_DIR:-$HOME/.local/bin}"

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) echo "opentg runs on macOS and Linux." >&2; exit 1 ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64 ;;
  *) echo "No opentg build for $(uname -m)." >&2; exit 1 ;;
esac

asset="opentg-$os-$arch.tar.gz"
base="https://github.com/$repo/releases/latest/download"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

curl -fsSL "$base/$asset" -o "$tmp/$asset"
curl -fsSL "$base/checksums.txt" -o "$tmp/checksums.txt"
expected="$(grep " $asset\$" "$tmp/checksums.txt" | cut -d' ' -f1)"
if command -v sha256sum >/dev/null 2>&1; then
  actual="$(sha256sum "$tmp/$asset" | cut -d' ' -f1)"
else
  actual="$(shasum -a 256 "$tmp/$asset" | cut -d' ' -f1)"
fi
if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
  echo "The download does not match its checksum: nothing was installed." >&2
  exit 1
fi

mkdir -p "$dir"
tar -xzf "$tmp/$asset" -C "$tmp"
mv "$tmp/opentg" "$dir/opentg"
chmod +x "$dir/opentg"
# The approval window; older releases have none.
if [ -f "$tmp/opentg-window" ]; then
  mv "$tmp/opentg-window" "$dir/opentg-window"
  chmod +x "$dir/opentg-window"
fi

echo "opentg $("$dir/opentg" --version) installed in $dir."
case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "Add $dir to your PATH." ;;
esac
echo "Next: opentg setup"
