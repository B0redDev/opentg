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
mkdir -p "$dir"
# Inside the install dir, so that the final mv is a rename on one filesystem: a running opentg is replaced whole or not at all.
tmp="$(mktemp -d "$dir/.opentg-install.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
# dash skips the EXIT trap on a signal: exiting runs it.
trap 'exit 1' INT TERM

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

tar -xzf "$tmp/$asset" -C "$tmp"
chmod +x "$tmp/opentg"
mv -f "$tmp/opentg" "$dir/opentg"
# The approval window; older releases have none.
if [ -f "$tmp/opentg-window" ]; then
  chmod +x "$tmp/opentg-window"
  mv -f "$tmp/opentg-window" "$dir/opentg-window"
fi
# A daemon of the old version keeps running its old code: stop it, the next command starts the new one.
"$dir/opentg" daemon stop >/dev/null 2>&1 || true

echo "opentg $("$dir/opentg" --version) installed in $dir."
case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "Add $dir to your PATH." ;;
esac
echo "Next: opentg setup"
