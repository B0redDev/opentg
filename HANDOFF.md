# Handoff: the approval window in Native Shell

Work in progress on the branch `nsh-window`. Delete this file before the branch is merged.

## Goal

Replace the three ways opentg shows its approval window (JXA on macOS, a Chromium app window on Linux, nothing on
Windows) with one small native program, `opentg-window`, written in Rust on [Native Shell](https://nsh.dev) (NSH,
the framework Torii is built on). It must look like the current window (`src/approve.html.txt`, the screenshots in
`docs/`): frameless, dithered, three layouts (`slip`, `chat`, `corner`). It is also the first step towards Windows
support, and a trial of NSH before deciding whether to rewrite all of opentg on it.

The rest of opentg (Bun, mtcute, the daemon, the CLI) stays as it is. A full rewrite is a later decision: mtcute
cannot run inside an NSH app (its TSX runs on QuickJS, without Node or Bun APIs), so the Telegram client would have
to become Rust (grammers), whose coverage of forum topics, drafts, scheduled messages, reactions and QR login nobody
has checked yet.

## Rules of this repo

- The repo is public and English only: code, comments, docs, commit messages, test data, examples.
- Examples never use real people or chats: the placeholder is `Mario Rossi (@mariorossi)`.
- Commits use the owner's GitHub noreply address, never a work address. A fresh clone does not have it, so set it
  first: `git config user.name "Matteo Serafini"` and
  `git config user.email "41230255+B0redDev@users.noreply.github.com"`.
- Almost no code comments: one short line for a why the code cannot show.
- Checks before any commit: `bun run check` and `bun test`. A source change restarts the daemon on its next call.
- Never run a write (`send`, `edit`, `delete`, `forward`, `react`, `mark-read`) without the owner's approval.

## State

- `main` is released as `v0.2.0` (binaries, `install.sh`, Homebrew formula). Nothing on `main` is half done.
- This branch adds `window/`, the Rust app (`cargo build --manifest-path window/Cargo.toml`, 47 s the first time
  on an M-series Mac). Try it with a request on stdin: `window/target/debug/opentg-window < request.json`. A development host
  (`nsh run window`, then `nsh test --attach` for a screenshot) has no stdin to give: name the file in
  `OPENTG_WINDOW_REQUEST` instead.
- Written: reading the request, the answer on stdout, the `slip` layout without icons (title, text, files, notes,
  the dithered wash and countdown bar, Deny and Approve, Escape and Cmd+Enter, the countdown that denies).
- Seen on macOS, by its bounds only (no screenshot was possible): the window opens frameless at 480 × 246, as tall
  as its content, above the other windows, and prints `deny` when the countdown ends. It did not come up focused.
- Nobody has looked at it yet: check how it is drawn first (NSH tests can run headless, see `nsh test` and
  `nsh_testing`), then why it does not take the focus (`activate`, the `Accessory` policy in `src/main.rs`).
- Not written: icons, the `chat` and `corner` layouts, today-only times, the 400 ms before a key may approve, the
  daemon side.

## Plan

1. `window/`: rename the package to `opentg-window`; read the request as JSON on stdin (the `Approval` object of
   `src/approval.ts` plus `seconds`); show it; print one line, `approve` or `deny`, and exit. Closing the window,
   Escape and the countdown reaching zero are a deny.
2. The `slip` layout first, with the dithered wash and the countdown bar, to prove the frameless window sized to
   its content. Then `chat` (bubbles, pixel avatar, dithered paper) and `corner` (hold the button, approve on
   release when it is full; it must never take the keyboard).
3. `src/approval.ts`: when `opentg-window` is found (next to the executable, or on PATH), spawn it and read its
   verdict; otherwise keep today's paths (JXA on macOS, Chromium or a browser tab on Linux). `ask()` keeps its
   contract and its one-window-at-a-time queue; the tests inject a fake.
4. Release: build `opentg-window` for each target and ship it next to `opentg` (the release workflow, `install.sh`,
   the formula). Then the README.
5. Windows needs more than the window: the daemon's transport (Bun's HTTP server has no named pipes, so loopback
   TCP with a token file), the state directory under `%APPDATA%`, `start` for `open`/`xdg-open`, hidden input
   without `stty`, the agents' paths, a PowerShell installer.

## What the window must do, and how the current one does it

Read `src/approve.html.txt` (the page) and `src/window.js.txt` (the macOS host) for the exact behaviour:

- Tokens, light and dark: surface `#f4f2eb`/`#101011`, raised `#fffefa`/`#19191b`, line `#c6c2b4`/`#303033`, ink
  `#161614`/`#eceae4`, muted `#5c5a52`/`#a09e95`, accent `#1d4fd8`/`#5b97ff`, danger `#b3261a`/`#ff6f61`, text on
  the accent `#ffffff`/`#0a0a0b`. A deletion uses danger where the others use accent.
- Dither: ordered, 8×8 Bayer matrix, a density field drawn as square cells (3 px; 2 px for progress).
- Widths: slip 480, chat 420, corner 340; the height follows the content, up to 640.
- slip and chat take the keyboard: Escape denies, Cmd+Enter (Ctrl+Enter off macOS) approves, and nothing approves
  in the first 400 ms. corner sits at the top right of the screen, 16 px in, and never takes the keyboard.
- Message times arrive as `2026-12-02 14:02` in local time: show only the time when it is today's.

## NSH notes (v0.9.0), verified in its sources and docs

Docs are markdown: <https://nsh.dev/llms.txt> lists them, every page has a `.md` form
(`https://nsh.dev/modules/nsh-desktop.md`, `/docs/rust.md`, `/docs/canvas.md`, `/elements/view.md`). The framework
is at `github.com/longbridge/nsh`; `examples/tasks-rs` and `examples/gallery-rs/native` are Rust apps to copy from.
`curl -fsSL https://nsh.dev/install.sh | sh` installs the `nsh` command, which plain `cargo` does not need.

- Entry (`src/main.rs`): `platform::run_app(AppSource::Rust(Root::of::<App>()), AppOptions { .. })`, with
  `nsh_platform_macos|linux|windows` as `platform`. `AppOptions` has `title`, `size`, `transparent`, and on macOS
  `activation_policy` (`Accessory`: no Dock icon) and `background` (never becomes the active app, so its window
  does not take the keyboard); `app_id` on Linux and Windows.
- The root component returns `nsh_core::element::desktop::window().id("main")…content(|| ..)`. Builder: `.kind(..)`,
  `.default_size(..)`, `.default_position(WindowPosition::Center | At(point))`, `.title(..)`, `.attributes(..)`,
  `.on_close_press(..)`.
- `WindowKind`: `Normal`, `Dialog`, `Panel` (an NSPanel on macOS, does not activate the app), `Popup`, `Overlay`.
- `WindowAttributes` (every field an `Option`): `frame` (`WindowFrameStyle::None`: no title bar or border),
  `size_to_content` (`SizeToContent::Both | Width | Height`), `resizable`, `movable`, `focusable`, `activate`,
  `close_on_escape`, `close_on_blur`, `level` (`WindowLevel::Floating`), `workspaces` (`Workspaces::All`),
  `transparent`, `shadow`, `backdrop`, `min_size`, `max_size`, `title_bar`, `taskbar`, `pointer_events`.
  `current_window()` gives the `WindowRef` (`set`, `close`, `focus`, `set_bounds`, `center`).
- On Linux the window manager places and stacks windows itself: positions and levels may have no effect there.
- `displays()` lists the displays (`bounds`, `visible_bounds`, `primary`); `quit()` ends the app.
- Elements are builders: `view()`, `text(..)`, typed styles (`.w(px(480.0))`, `.rounded(..)`, `.border_1()`,
  `.bg(..)`, `.text_color(..)`, `.text_size(..)`, `.tabular_nums()`, `.number_of_lines(..)`), state styles
  (`.active(|s| ..)`, `.hover(..)`), children with `.child(..)`.
- Presses: `.on_press`, `.on_press_down`, `.on_press_up` (lifted or left), `.on_long_press`.
- Keys, bound to the window whose content calls them: `on_key("escape", |_| ..)`, `on_key("mod+enter", |_| ..)`.
- Time: `set_interval(Duration, f)`, `set_timeout(Duration, f)`. State: `signal(..)`, `.get()`, `.set()`,
  `.update(..)`.
- Colours: `rgb(0xRRGGBB)`, `AdaptiveColor::rgb(light, dark)`, `dark()` for the current appearance.
- Canvas: `canvas(move || Painter::new().fill_color(..).begin_path().rect(bounds(point(px(x), px(y)),
  size(px(w), px(h)))).fill())`, with `.on_layout(|frame: &Bounds<Points>| ..)` to learn its size. The painter
  records, the platform draws: one path of many small rects is how a dither is drawn.

## Not verified

- Whether a `Panel` with `activate` and `focusable` off still takes clicks on the first press on macOS (the JXA
  window needed `acceptsFirstMouse` and a non-activating panel for that).
- `size_to_content` on a frameless transparent window, on any platform.
- Anything on Linux or Windows: no NSH app of this repo has run there. Linux needs GTK 4.14 or later.

## Resuming on another machine

```sh
git clone https://github.com/B0redDev/opentg && cd opentg && git switch nsh-window
git config user.name "Matteo Serafini"
git config user.email "41230255+B0redDev@users.noreply.github.com"
bun install && bun run check && bun test
cargo build --manifest-path window/Cargo.toml
```

Needs Bun 1.4.5, a Rust toolchain, and on Linux the GTK 4 development packages. `opentg setup` logs in on that
machine (it has its own session, kept where you choose there).
