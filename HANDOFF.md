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
  on an M-series Mac or on Linux). Try it with a request on stdin:
  `window/target/debug/opentg-window < window/requests/chat.json`; `window/requests/` has one request per layout.
- To see it drawn, light and dark, run in `window/`:
  `OPENTG_WINDOW_REQUEST=requests/chat.json nsh test look.test.ts --target linux` (or `macos`, `windows`), which
  saves `.nsh/look-light.png` and `.nsh/look-dark.png`. A development host has no stdin to give: it reads the file
  `OPENTG_WINDOW_REQUEST` names (debug builds only). `nsh` 0.9.0 builds its hosts only for a crate with a
  `#[native_module]`, hence the one in `src/lib.rs`. `bunfig.toml` keeps `bun test` to `test/`, since
  `look.test.ts` is nsh's.
- Written, the whole window: the three layouts with their icons, avatars and dithers; times shown without the date
  when they are today's; Escape, Cmd+Enter (Ctrl+Enter off macOS) and nothing approving in the first 400 ms; the
  chat layout marking the write approved for 180 ms before it goes; the corner's hold button (650 ms to fill, 180 ms
  to empty, approving as soon as it is full, without waiting for the release); the corner at the top right of the primary display, 16 px in;
  the height following the content up to 640, the chat scrolled to its newest message.
- Written, the daemon side (plan step 3): `ask(request, window, expired)` takes a `Window`, `native(path)` or
  `page(open)`; by default the native one when `opentg-window` is next to the executable or on PATH, the page
  otherwise. A window that ends without a line (no GTK 4.14, no display, a crash) hands the question to the page;
  one closed because its time is up does not. `test/approval.test.ts` runs these with fake executables.
- Written, the release (plan step 4): `release.yml` builds `opentg-window` on native runners (`macos-latest` for
  both darwin targets, `ubuntu-24.04` and `ubuntu-24.04-arm` with `libgtk-4-dev`) and packs it into each tarball
  next to `opentg`; `install.sh` and the formula install both; `ci.yml` runs clippy on the window; the README says
  where the window comes from. The release profile strips and uses LTO: 12.5 MB on linux-x64, against 21.7.
  Checked locally: the packing and `install.sh` (from a `file://` copy of a release), the lookup beside a compiled
  binary, and the page taking over with no display.
- Released as the prerelease `v0.3.0-rc.1`: a tag with a dash is published as a prerelease, so the installers keep
  taking `v0.2.0`, and the Homebrew formula is left alone. All five packages came out with both programs, for the
  right architectures; the linux-x64 and windows-x64 ones ran here (`--version`, `deny` when the time is up). The
  next real release sets `package.json` back to a plain version, such as `0.3.0`, and tags it from `main`.
- Seen on Linux (WSL2, GTK 4.22): all three layouts drawn as in `docs/`, light and dark; a long chat capped at 640
  and scrolled to its end; the countdown printing `deny`; a 500 ms hold not approving and a full one approving; a
  Cmd+Enter in the first 400 ms ignored and one after it approving; the daemon spawning the real binary and killing
  it when its time is up.
- Seen on macOS 26.7.3 (Intel, in a QEMU/KVM VM made with simbox, VMware SVGA with no GPU), with the darwin-x64
  package of `v0.3.0-rc.1`: all three layouts drawn as in `docs/`, light and dark, sized to their content, frameless
  and on top; `⌘↵` in the key hints; the corner at the top right, 16 px in; the corner leaving the keyboard to the
  app in front, a short press doing nothing and a full hold approving on the first press; a click on Deny answering.
- Found there and fixed: slip and chat took the keyboard only while the terminal that started them was in front.
  nsh shows a window with `NSApplication.activate()`, which since macOS 14 only asks, and macOS refused it with
  another app in front or for a window started over SSH. They now call `current_window().focus()` once shown, which
  nsh does with `activateIgnoringOtherApps`, as the JXA window did. Built in the VM and seen: Escape and `⌘↵`
  reach the window with Calculator in front and over SSH, the keyboard returns to Calculator after, and the corner
  still never takes it. Not in a release yet.
- Checked on arm64 by CI: the `window-macos` job (`macos-latest`) builds the window and runs
  `window/macos-probe.js`, which opens each layout with Calculator in front, posts keys and screenshots it (the
  `macos-window-shots` artifact). It passes: slip and chat take the keyboard, Escape denies, `⌘↵` approves, the
  keyboard returns to Calculator, the corner leaves it there, and a `⌘↵` as chat shows and one 150 ms later approve
  nothing (which cannot tell the guard from a key that still went to Calculator).
  Against `v0.3.0-rc.1` it failed where it should (slip and chat left the keyboard to Calculator). The probe starts
  the window through a shell: an NSTask of the script itself got the keyboard only for its first window.
- Fixed, the 400 ms guard: it counted from when the content was built, so a window slow to show had none left (on
  one CI run a `⌘↵` 325 ms after the window showed approved; on Linux the keyboard arrived 454 ms after the build).
  A press now waits 400 ms from the first time the window is on the screen, a key 400 ms from the first time it has
  the keyboard (`Asking.shown`, `Asking.keyed`, set from `current_window().state()`; the build time until it
  reports). Seen with a build that slept 1.5 s before showing and logged each try: on macOS (the VM, real keys
  every 80 ms) the keys 25 to 360 ms after it took the keyboard were ignored and the one at 425 ms approved; on
  Linux (`nsh test --target linux`) a key 310 ms and a press 362 ms after it showed were ignored, a later one
  approved. The old rule would have approved every one of those. Not run on Windows.
- Security scan of `main..nsh-window` (omp `security_scan`, static only): three low findings. Fixed: a release
  window no longer reads `OPENTG_WINDOW_REQUEST` (it showed that file instead of the daemon's request); in
  `release.yml` only the `release` job has `contents: write`, and the `window` job's checkout keeps no token (not run
  since: the next tag is its test); on Windows, where modes do nothing, `makeHome()` (`src/paths.ts`) replaces the
  state directory's access list with one entry, the user's, which its files inherit (the socket, `secrets.json`), and
  refuses to store anything when that fails. PowerShell does it (about a second here), only while `icacls` (12 ms)
  shows another list. Seen on Windows 11: a folder under `C:\Users\Public` with entries of its own for Users and
  SYSTEM lists only the user after, and so do `secrets.json` and a file that was already in it; an entry added later
  is removed at the next call. A first try with `icacls /grant:r` left a folder's own entries in place, which CI's
  runner showed (its temp folders have SYSTEM and Administrators). Not covered: a folder another user owns. The
  scan could not tell whether a compiled `opentg` loads a `.env` from the working directory.
- Written, Windows (plan step 5): the state directory in `%APPDATA%\opentg`; `explorer` opens addresses; a
  hidden answer read by PowerShell's `Read-Host -AsSecureString`; the daemon started with `windowsHide`; a compiled
  binary recognised by its `B:/~BUN/` path; `windows-x64` in the release (`opentg.exe` and `opentg-window.exe` in a
  zip); `install.ps1`, into `%LOCALAPPDATA%\Programs\opentg` and the user's PATH, stopping an earlier daemon
  first; CI's checks and clippy on `windows-latest` too.
- The transport needed no change: Bun 1.4.5 serves and fetches over AF_UNIX sockets on Windows (only named pipes
  fail), so the daemon keeps its socket in the state directory, which only the user can open.
- The agents needed no change either: omp, Claude Code and Codex keep their files under the home folder on Windows
  too, and their tests pass there.
- Seen on Windows 11 (from WSL, with its own Bun and Rust): `bun test` (26 pass, 1 skipped: its fake windows are
  shell scripts) and clippy clean; `opentg-window.exe` built with MSVC, drawn right in all three layouts, frameless,
  on top, the corner at the top right, `deny` when its time is up; a compiled `opentg.exe` that starts its daemon,
  finds `opentg-window.exe` beside it, and `install.ps1` from a local copy of a release (installing over itself,
  refusing a bad checksum). Credential Manager keeps up to about 1200 characters: a session is about 550.
- Next: the merge and a real release.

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
5. Windows needs more than the window: the state directory under `%APPDATA%`, something for `open`/`xdg-open`,
   hidden input without `stty`, the agents' paths, a PowerShell installer. (Done; the transport turned out fine.)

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
  records, the platform draws: one path of many small rects is how a dither is drawn. Icons are `svg_path(d)`
  stroked with `stroke_path`.
- A press held past `long_press_delay` still ends in `on_press` unless the view has `on_long_press`; the release
  sends `on_press_up` first, then `on_press` when it is inside.
- `spawn(async { loop { next_frame().await; .. } })` runs once per frame; `nsh_core::time::now()` is the engine's
  clock, the one `nsh test` moves. `flex_shrink`/`flex_grow` take a factor; a scroll view sizes to its content
  unless given `flex_1` (basis 0); `element_ref()` on a `scroll()` gives `scroll_to_end(false)`.

## Not verified, or not like the page yet

- Placement: slip and chat open centred; the page put them in the upper third of the screen, which needs the height
  first (`current_window().set_bounds` once laid out).
- Times not today's show as they arrive (`2026-12-02 14:02`); the page wrote them in the user's locale.
- Windows: nobody has typed a hidden answer in a real console (PowerShell masks it there; from WSL it could not be
  driven), nor pressed the window's keys or its hold button.
- Linux needs GTK 4.14 or later; on Wayland the compositor places windows, so the corner may not land in the corner.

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
