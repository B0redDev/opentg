#!/bin/bash
# Drives a built opentg against tools/server.mjs, a Telegram on this machine: reads, a file, the store, the phone.
# usage: tools/smoke.sh ./opentg   (after `bun install`)
set -euo pipefail
cd "$(dirname "$0")/.."
opentg=$PWD/${1#./}
OPENTG_HOME=$(mktemp -d)
export OPENTG_HOME
unset DISPLAY WAYLAND_DISPLAY
PRESS=1:approve WRITES=dialog bun tools/server.mjs . "$OPENTG_HOME" >"$OPENTG_HOME/server.log" &
server=$!
finish() {
  status=$?
  [ $status = 0 ] || tail -n 30 "$OPENTG_HOME"/{server,daemon}.log || true
  "$opentg" daemon stop >/dev/null 2>&1 || true
  kill $server 2>/dev/null || true
  [ -z "${kept:-}" ] || security delete-generic-password -s opentg -a telegram >/dev/null
  rm -rf "$OPENTG_HOME"
  exit $status
}
trap finish EXIT
until grep -q READY "$OPENTG_HOME/server.log"; do kill -0 $server; sleep 0.1; done

has() { # what the command must say, then the command
  want=$1; shift
  got=$("$opentg" "$@" 2>&1) || true
  if [[ $got != *"$want"* ]]; then echo "✗ opentg $*: no \"$want\" in: $got"; exit 1; fi
  echo "✓ opentg $*"
}
has 'Mario Rossi (@mariorossi)' chats
has 'ciao 👋' messages --chat-id 42
has '#2' inbox
has 'big.pdf' download --chat-id 42 --message-id 2
rm -f "$HOME"/Downloads/opentg/42/2-*
rmdir "$HOME/Downloads/opentg/42" 2>/dev/null || true
has 'on your phone, through @owner_opentg_bot' doctor
if [ "$(uname)" = Darwin ] && [ -n "${CI:-}" ]; then
  # Only on a machine that is thrown away: the entry is the one a real opentg uses.
  kept=1
  has 'The session moved to the system keychain' setup --store keychain --agents none
  ! grep -q '"session":"[^"]' "$OPENTG_HOME/secrets.json" || { echo '✗ the session is still in the file'; exit 1; }
  has 'Mario Rossi (@mariorossi)' chats
fi
has 'Logged out.' auth logout
