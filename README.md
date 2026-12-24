# opentg

Your own Telegram account from the command line, for you and for the coding agents you let use it.

opentg logs in as you (a user session, not a bot), so it reads and writes what you can: private chats, groups,
channels, forum topics, files, voice messages. Agents drive it like any other CLI, and nothing is sent as you
without your approval.

<img src="docs/hero.webp" alt="An agent runs opentg send in a terminal; opentg's approval window shows the message and waits for Send or Deny" width="820">

```sh
opentg chats --unread
opentg messages --chat-id 5550123 --since 2026-12-01
opentg messages --chat-id 5550123 --unread
opentg send --chat-id 5550123 --chat-name "Mario Rossi (@mariorossi)" --text "See you Thursday at 3."
```

## Install

macOS 15 or later and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/B0redDev/opentg/main/install.sh | sh
```

or with Homebrew (recent versions ask you to trust a tap that is not theirs):

```sh
brew tap b0reddev/opentg https://github.com/B0redDev/opentg
brew trust b0reddev/opentg
brew install opentg
```

opentg is written in [Blood](https://github.com/anomalyco/blood) since 0.8.0. On Windows, in PowerShell, this installs
0.7.0, the last version in TypeScript, which has neither `inbox` nor [approval on the phone](#on-your-phone):

```powershell
irm https://raw.githubusercontent.com/B0redDev/opentg/main/install.ps1 | iex
```

> **Not audited.** The Telegram protocol (MTProto) and the cryptography under it are opentg's own since 0.8.0, and no
> security expert has reviewed them. 0.7.0 uses [mtcute](https://mtcute.dev) for both.

Then run the setup, in a terminal:

```sh
opentg setup
```

It asks where to keep your Telegram session, logs you in with a QR code, and wires the agents it finds on your
machine. Telegram wants every client to bring its own app: the setup opens <https://my.telegram.org/apps> and asks
for the `api_id` and `api_hash` you get there.

## What it does

| Reading | |
| --- | --- |
| `chats` | Your chats, filtered by name, unread, kind, or who is waiting for an answer |
| `inbox` | Every unread message of every chat, in one go |
| `topics` | The topics of a forum |
| `messages` | A chat's messages: a date range, around a message, one topic |
| `search` | Messages by text, in one chat or everywhere |
| `scheduled` | The messages scheduled in a chat |
| `wait` | Blocks until someone answers in a chat, or writes in any chat |
| `download` | Saves the file of a message |
| `transcribe` | Turns a voice or video message into text |

| Writing | |
| --- | --- |
| `send` | Text and files, replies, scheduled and silent messages |
| `draft` | Leaves text as the chat's draft, unsent, for you to finish |
| `edit`, `delete`, `unschedule`, `forward`, `react`, `mark-read` | |

Every command takes its arguments as flags: `opentg send --help`. `--text -` reads the text from stdin.
`opentg mcp` serves the same tools to MCP clients. Under the `agent` policy, a write that comes through MCP still goes through opentg's window or your phone: an MCP client can stop asking without you noticing. Name the server `telegram`.

A daemon holds the session in memory, so commands answer at once; it starts on the first command and
`opentg daemon stop` ends it.

## Who approves a write

You choose at setup, and change it later with `opentg setup --writes <policy>`. A change towards fewer checks
(`readonly` → `draft` → `dialog` → `agent`) opens the window and waits for your yes, so an agent cannot loosen it
for itself:

| Policy | Before a message goes out as you |
| --- | --- |
| `dialog` (default) | opentg shows it to you, in a window or [on your phone](#on-your-phone), and waits for you |
| `agent` | only your agent's own permission prompt, which the setup wires |
| `draft` | nothing is ever sent: agents can only leave drafts |
| `readonly` | agents write nothing |

The policy is kept with the session, not in the config file, and the daemon applies it, so it holds for anything
that talks to it: a script, an MCP client, an agent that found a way around its own prompt.

Only `dialog` holds against an agent that tries to get around you. Under `agent`, the rules opentg adds match the
command as typed: an agent that runs opentg some other way (another path, `bun src/cli.ts`, its socket) meets no
prompt. And no policy holds against an agent that can rewrite your files: one that replaces the installed `opentg`
or `opentg-window`, or reads the session out of where it is kept, is past what a program running as you can
stop. Run such agents as another user, or in a sandbox.

The window comes in three layouts, `opentg setup --window slip|chat|corner`:

- **slip**: who gets the message in the title and the whole text under it. `esc` denies, `⌘↵` approves.
- **chat**: the message in its chat, after the last ones there.
- **corner**: a small card at the top right of the screen that leaves the keyboard where it is; you hold its button
  down until it is full to approve.

<img src="docs/layouts.webp" alt="Three approval windows: a deletion in the slip layout, a scheduled message with files and a reply in the chat layout" width="820">

<img src="docs/corner.webp" alt="The corner card over an editor, its hold-to-send button half filled" width="820">

Closing the window is a no, and so are two minutes without an answer. The window is `opentg-window`, a native program
installed next to `opentg`, and only there: never from your PATH. A window that crashes or is killed is a no too. On
Linux it needs GTK 4.14 or later (Ubuntu 24.04, Fedora 40 and newer); where it cannot start at all, and when opentg
runs from a checkout, opentg shows the same window as a page: on macOS in a window without a frame, on Linux in a
Chromium app window when a Chromium browser is installed, in a tab of your browser otherwise.

The window shows a file by where it really is, links resolved, and opentg reads it before asking, so what goes is
the file as it was when you approved it. Logging out asks too, unless the policy is `agent`.

### On your phone

`opentg setup --ask phone` asks on your phone instead, which is how `dialog` works on a server with no screen:

```sh
opentg setup --ask phone --writes dialog
```

It has you make a bot of your own with [@BotFather](https://t.me/BotFather), paste its token and press Start. From
then on the bot sends you each write, whole, with two buttons: Deny, and one that names what it does. After five
minutes without an answer it is a no, and the buttons go away. `opentg setup --ask window` goes back to the window.

- Telegram says who pressed, and only your own account counts. opentg has no command that presses a button, so an
  agent cannot answer for you through it.
- The bot logs in over the same connection as opentg does. Its token is not kept; its session is, next to yours.
- What you are asked to approve goes through Telegram as a bot's message, which its servers can read, as they can
  any chat that is not a secret one.

Whatever the policy:

- a write names its chat twice, by id and by name, and is refused when the two disagree;
- a write that names messages acts only on messages of that chat;
- the chat where Telegram sends login codes can't be read or written to;
- every write is logged when it is tried and when it is sent, denied or fails, and more than 30 messages in an hour
  are refused;
- one write touches at most 30 messages or 10 files, and a scheduled send takes a local `YYYY-MM-DDTHH:MM`.

`opentg writes` shows that log: what was tried, sent, denied or failed, newest last.

## Agents

`opentg setup` finds omp, Claude Code and Codex, gives each the opentg skill, and adds the rules that make it ask
you before `send`, `edit`, `delete`, `unschedule`, `forward`, `react` and `mark-read`. It also finds Claude Desktop
and Cursor, which have no shell to run the CLI from, and adds opentg's MCP server to them, named `telegram`. Pick
them yourself with `--agents omp,claude,codex,claude-desktop,cursor` or `--agents none`: later runs of `setup` and
`opentg doctor` keep to that pick. `opentg doctor` tells you what is wired and what is not.

## Where the session is kept

Whoever has the session can act as you, so it never sits in a plain config file unless you ask for that:

- `keychain`: the system keychain: on macOS the login keychain, on Linux libsecret, through its `secret-tool` command;
- `1password`: an item in a vault, through the `op` command (`--vault`, `--item`, `--account`);
- `file`: a file only you can read, for machines with neither.

`opentg setup --store <kind>` moves the session to another store and clears it from the old one.
`opentg auth logout` ends the Telegram session and forgets it.

## Voice messages

`transcribe` runs a speech-to-text command of yours on the audio file and prints what it says. It uses
[Hex](https://github.com/anomalyco/hex) when installed; set `"transcribe"` in the config to any command that takes an
audio file as its last argument (quote arguments that hold spaces). It gets five minutes per message.
Downloads go to `~/Downloads/opentg`, up to 1 GB a file.

## Development

```sh
blood check && blood lint
blood test
blood build -o opentg
bun install && tools/smoke.sh ./opentg
```

It takes Blood 0.0.21 and Clang 16 or later. The last line drives the program against a small Telegram on your machine.

`OPENTG_HOME` moves the config and the daemon's state. `tools/` holds what generates the tables, the assets and the
expected values of the tests; most of it reads the schema and the code of [mtcute](https://mtcute.dev) (`bun install`,
then `bun tools/<name> .`). After changing `agent/` or `src/approve.html.txt`, run `bun tools/assets.ts`.

`bun tools/server.mjs . /tmp/opentg-try` is a small Telegram on this machine: it prepares that folder, and
`OPENTG_HOME=/tmp/opentg-try ./opentg chats` talks to it, with no account. `PRESS=1:approve` in its environment adds
a bot and presses its buttons.

## License

MIT
