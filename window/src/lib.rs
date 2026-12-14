//! The approval window: one write, shown to the user, answered with Approve or Deny.

use std::io::{Read, Write};
use std::sync::LazyLock;
use std::time::{Duration, SystemTime};

use chrono::{Datelike, NaiveDate, NaiveDateTime};
use nsh_core::canvas::{LineCap, LineJoin, svg_path};
use nsh_core::desktop::{
    SizeToContent, WindowAttributes, WindowFrameStyle, WindowKind, WindowLevel, WindowPosition,
    Workspaces,
};
use nsh_core::element::desktop::{current_window, displays, window as app_window};
use nsh_core::prelude::*;
use nsh_core::time::{Instant, now as clock_now};
use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    /// Who gets it in the title, the whole text under it.
    Slip,
    /// A piece of the chat, with what came before.
    Chat,
    /// A card in the corner of the screen that never takes the keyboard.
    Corner,
}

impl Layout {
    pub fn width(self) -> i32 {
        match self {
            Layout::Slip => 480,
            Layout::Chat => 420,
            Layout::Corner => 340,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Chat {
    pub name: String,
    pub detail: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Bubble {
    pub out: bool,
    pub from: String,
    pub text: String,
    pub at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Note {
    pub icon: String,
    pub text: String,
}

/// What the daemon asks the user: its `Approval`, plus how long the window waits.
#[derive(Debug, Clone, Deserialize)]
pub struct Request {
    pub layout: Layout,
    pub title: String,
    pub action: String,
    pub danger: bool,
    pub chat: Chat,
    pub before: Vec<Bubble>,
    pub subject: Vec<Bubble>,
    pub text: String,
    pub files: Vec<String>,
    pub notes: Vec<Note>,
    pub seconds: u32,
}

/// What the window reads of a request: more would only stall it, and the text cut at this fails to parse.
const REQUEST_LIMIT: u64 = 1 << 20;

fn parse(input: impl Read) -> Result<Request, String> {
    let mut json = String::new();
    input
        .take(REQUEST_LIMIT)
        .read_to_string(&mut json)
        .map_err(|error| error.to_string())?;
    serde_json::from_str(&json).map_err(|error| error.to_string())
}

/// The request, on stdin. A debug build reads the file `OPENTG_WINDOW_REQUEST` names instead (a development host
/// has no stdin to give). A release build never does: whoever set it would choose what the user approves.
static REQUEST: LazyLock<Request> = LazyLock::new(|| {
    let file = std::env::var_os("OPENTG_WINDOW_REQUEST").filter(|_| cfg!(debug_assertions));
    let request = match file {
        Some(path) => std::fs::File::open(path)
            .map_err(|error| error.to_string())
            .and_then(parse),
        None => parse(std::io::stdin()),
    };
    request.unwrap_or_else(|error| {
        eprintln!("opentg-window: no request to show: {error}");
        std::process::exit(2)
    })
});

pub fn request() -> &'static Request {
    &REQUEST
}

/// Prints the answer and ends the program: the daemon reads the line and needs nothing else.
pub fn answer(approve: bool) -> ! {
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{}", if approve { "approve" } else { "deny" });
    let _ = out.flush();
    std::process::exit(0)
}

const SURFACE: AdaptiveColor = AdaptiveColor::rgb(0xf4f2eb, 0x101011);
const RAISED: AdaptiveColor = AdaptiveColor::rgb(0xfffefa, 0x19191b);
const LINE: AdaptiveColor = AdaptiveColor::rgb(0xc6c2b4, 0x303033);
const INK: AdaptiveColor = AdaptiveColor::rgb(0x161614, 0xeceae4);
const MUTED: AdaptiveColor = AdaptiveColor::rgb(0x5c5a52, 0xa09e95);
const ACCENT: AdaptiveColor = AdaptiveColor::rgb(0x1d4fd8, 0x5b97ff);
const DANGER: AdaptiveColor = AdaptiveColor::rgb(0xb3261a, 0xff6f61);
const ON_GO: AdaptiveColor = AdaptiveColor::rgb(0xffffff, 0x0a0a0b);

fn now(color: AdaptiveColor) -> Hsla {
    if dark() { color.dark } else { color.light }
}

/// The colour of what approves: red for a deletion.
fn go() -> AdaptiveColor {
    if request().danger { DANGER } else { ACCENT }
}

/// How long the question lasts, counted by the wall clock and by the monotonic one.
#[derive(Clone, Copy)]
struct Deadline {
    limit: Duration,
    wall: SystemTime,
    started: Instant,
}

/// What is left of `limit`: the wall clock keeps going while the machine sleeps, the monotonic one cannot be
/// set back, so whichever runs out first ends it.
fn remaining(limit: Duration, wall_left: Duration, elapsed: Duration) -> Duration {
    wall_left.min(limit.saturating_sub(elapsed))
}

/// Whole seconds to show for `left`: a started second still counts.
fn ceil_secs(left: Duration) -> u32 {
    let whole = left
        .as_secs()
        .saturating_add(u64::from(left.subsec_nanos() > 0));
    u32::try_from(whole).unwrap_or(u32::MAX)
}

impl Deadline {
    fn new(seconds: u32) -> Self {
        let limit = Duration::from_secs(seconds.into());
        Self {
            limit,
            wall: SystemTime::now() + limit,
            started: clock_now(),
        }
    }

    fn left(self) -> Duration {
        let wall_left = self
            .wall
            .duration_since(SystemTime::now())
            .unwrap_or_default();
        let elapsed = clock_now().saturating_duration_since(self.started);
        remaining(self.limit, wall_left, elapsed)
    }
}

/// The question on the screen: how long it has left, and the answer once given.
#[derive(Clone, Copy)]
struct Asking {
    left: Signal<u32>,
    verdict: Signal<Option<bool>>,
    /// When the window came on the screen, and when it took the keyboard: when it was built, until it has.
    shown: Signal<Instant>,
    keyed: Signal<Instant>,
    deadline: Deadline,
}

/// Whether the first moment after `since` is over.
fn settled(since: Signal<Instant>) -> bool {
    clock_now().saturating_duration_since(since.get_untracked()) >= Duration::from_millis(400)
}

impl Asking {
    fn decide(self, approve: bool) {
        // A window that comes up under the pointer takes the press meant for what was there: nothing
        // approves for the first moment.
        if self.verdict.get_untracked().is_some() || approve && !settled(self.shown) {
            return;
        }
        // The countdown only ticks once a second: a yes after the time is up is a no.
        let approve = approve && !self.deadline.left().is_zero();
        self.verdict.set(Some(approve));
        if approve {
            // Long enough to see the write marked as approved.
            set_timeout(Duration::from_millis(180), || answer(true));
        } else {
            answer(false)
        }
    }

    /// Approves from the keyboard, except in the first moment the window has it: those keys were
    /// meant for the app it took it from.
    fn approve_by_key(self) {
        if settled(self.keyed) {
            self.decide(true);
        }
    }
}

const BAYER: [u8; 64] = [
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60,
    28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15,
    47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

/// An ordered dither of `density` (0 to 1 at each point of the unit square), in square cells of `cell` points.
fn dither(
    cell: f32,
    color: impl Fn() -> AdaptiveColor + 'static,
    density: impl Fn(f32, f32) -> f32 + 'static,
) -> CanvasView {
    let area = signal((0.0_f32, 0.0_f32));
    canvas(move || {
        let (width, height) = area.get();
        let (columns, rows) = (
            (width / cell).ceil() as usize,
            (height / cell).ceil() as usize,
        );
        let mut painter = Painter::new().fill_color(now(color())).begin_path();
        for row in 0..rows {
            for column in 0..columns {
                let u = column as f32 / (columns.max(2) - 1) as f32;
                let v = row as f32 / (rows.max(2) - 1) as f32;
                let threshold = (f32::from(BAYER[(row & 7) * 8 + (column & 7)]) + 0.5) / 64.0;
                if density(u, v) > threshold {
                    let origin = point(px(column as f32 * cell), px(row as f32 * cell));
                    painter = painter.rect(bounds(origin, size(px(cell), px(cell))));
                }
            }
        }
        painter.fill()
    })
    .on_layout(move |frame: &Bounds<Points>| area.set((frame.size.width.0, frame.size.height.0)))
}

/// A dither that covers the view it is put in.
fn behind(dither: CanvasView) -> View {
    view()
        .absolute()
        .top(px(0.0))
        .left(px(0.0))
        .right(px(0.0))
        .bottom(px(0.0))
        .child(dither.flex_1())
}

/// Progress drawn with a dithered edge: full up to `filled`, fading over the next quarter.
fn progress(
    color: impl Fn() -> AdaptiveColor + 'static,
    filled: impl Fn() -> f32 + 'static,
) -> View {
    behind(dither(2.0, color, move |u, _| (filled() * 1.25 - u) * 4.0))
}

const CIRCLE: &str = "M2.25 8a5.75 5.75 0 1 0 11.5 0a5.75 5.75 0 1 0 -11.5 0";

/// One of the page's icons, stroked on a 16-point grid.
fn icon(name: &str, side: f32, color: impl Fn() -> AdaptiveColor + 'static) -> CanvasView {
    let paths: &[&str] = match name {
        "file" => &["M4 1.75h5.5l3 3v9.5H4zM9.25 1.75V5h3.25"],
        "clock" => &[CIRCLE, "M8 4.75V8l2.25 1.5"],
        "mute" => &["M4.5 11.5V7a3.5 3.5 0 0 1 7 0v4.5l1 1h-9zM7 14.25h2M2.5 2.5l11 11"],
        "trash" => &["M3 4.5h10M6.25 4.5V2.75h3.5V4.5M4.5 4.5l.5 8.75h6l.5-8.75"],
        "down" => &["M4 6.25l4 4 4-4"],
        "up" => &["M4 9.75l4-4 4 4"],
        _ => &[CIRCLE, "M8 7.25v3.5M8 5.1v.1"],
    };
    let paths: Vec<_> = paths.iter().map(|d| svg_path(d)).collect();
    canvas(move || {
        let painter = Painter::new()
            .scale(side / 16.0, side / 16.0)
            .stroke_color(now(color()))
            .line_width(1.4)
            .line_cap(LineCap::Round)
            .line_join(LineJoin::Round);
        paths
            .iter()
            .fold(painter, |painter, path| painter.stroke_path(path))
    })
    .size(px(side))
    .flex_shrink_0()
}

/// A mirrored pixel face from the chat's name: the same chat always gets the same one.
fn avatar(name: &str, side: f32) -> View {
    let hash = name.chars().fold(2_166_136_261_u32, |hash, char| {
        (hash ^ char as u32).wrapping_mul(16_777_619)
    });
    let color = Hsla {
        h: (hash % 360) as f32 / 360.0,
        s: 0.65,
        l: 0.58,
        a: 1.0,
    };
    let cell = (side - 2.0) / 7.0;
    let mut painter = Painter::new().fill_color(color).begin_path();
    for y in 0..7 {
        for x in 0..4 {
            if hash >> (y * 4 + x) & 1 == 1 {
                for column in [x, 6 - x] {
                    let origin = point(px(column as f32 * cell), px(y as f32 * cell));
                    painter = painter.rect(bounds(origin, size(px(cell), px(cell))));
                }
            }
        }
    }
    view()
        .size(px(side))
        .flex_shrink_0()
        .rounded(px(3.0))
        .border_1()
        .border_color(LINE)
        .bg(RAISED)
        .child(canvas(painter.fill()).size(px(side - 2.0)))
}

fn clock(seconds: u32) -> String {
    format!("{}:{:02}", seconds / 60, seconds % 60)
}

/// "2026-12-02 14:02" from the daemon, already in local time, the way people say it: the time alone for today,
/// then "Yesterday 14:02", "2 Dec, 14:02", and the year once it is not this one. What it cannot read stays as it came.
fn readable(stamp: &str, today: NaiveDate) -> String {
    let Ok(when) = NaiveDateTime::parse_from_str(stamp, "%Y-%m-%d %H:%M") else {
        return stamp.to_owned();
    };
    let (day, time) = (when.date(), when.format("%H:%M"));
    if day == today {
        time.to_string()
    } else if today.pred_opt() == Some(day) {
        format!("Yesterday {time}")
    } else if day.year() == today.year() {
        format!("{}, {time}", when.format("%-d %b"))
    } else {
        format!("{}, {time}", when.format("%-d %b %Y"))
    }
}

fn at(stamp: &str) -> String {
    readable(stamp, chrono::Local::now().date_naive())
}

fn key(label: &'static str) -> Text {
    text(label)
        .font_family("ui-monospace")
        .text_size(px(11.0))
        .line_height(px(16.5))
        .px(px(4.0))
        .rounded(px(3.0))
        .border_1()
        .border_color(move || now(INK).opacity(0.35))
}

fn approve_key() -> Text {
    key(if cfg!(target_os = "macos") {
        "⌘↵"
    } else {
        "Ctrl ↵"
    })
    .border_color(move || now(ON_GO).opacity(0.35))
}

fn tag(label: impl Fn() -> String + 'static) -> Text {
    text(label)
        .flex_shrink_0()
        .text_size(px(11.5))
        .line_height(px(11.5))
        .tabular_nums()
        .text_color(MUTED)
        .px(px(6.0))
        .py(px(4.0))
        .rounded(px(3.0))
        .border_1()
        .border_color(LINE)
}

fn button(height: f32) -> View {
    view()
        .flex_row()
        .items_center()
        .justify_center()
        .gap(px(8.0))
        .h(px(height))
        .px(px(14.0))
        .rounded(px(4.0))
        .border_1()
        .active(|style| style.opacity(0.8))
}

fn label(words: impl Into<String>) -> Text {
    text(words.into())
        .text_size(px(13.0))
        .font_weight(FontWeight::MEDIUM)
}

fn deny(asking: Asking, height: f32, with_key: bool) -> View {
    button(height)
        .border_color(LINE)
        .bg(RAISED)
        .on_press(move || asking.decide(false))
        .child(label("Deny"))
        .child(with_key.then(|| key("esc")))
}

fn approve(asking: Asking) -> View {
    button(36.0)
        .border_color(go())
        .bg(go())
        .on_press(move || asking.decide(true))
        .child(label(request().action.clone()).text_color(ON_GO))
        .child(approve_key().text_color(ON_GO))
}

/// The person who wrote a message the write touches, and when.
fn by(words: String) -> Text {
    text(words)
        .text_size(px(12.0))
        .line_height(px(18.0))
        .text_color(MUTED)
}

fn file(name: &str) -> View {
    view()
        .flex_row()
        .items_center()
        .gap(px(8.0))
        .child(icon("file", 16.0, || INK))
        .child(text(name.to_owned()).flex_shrink(1.0).text_size(px(13.0)))
}

/// What the write does to the messages it acts on.
fn heading(danger: bool, count: usize) -> &'static str {
    match (danger, count) {
        (true, _) => "Will be deleted",
        (false, 1) => "Affected message",
        (false, _) => "Affected messages",
    }
}

/// Where the write goes: the chat's name, then what the daemon knows of it.
fn destination(chat: &Chat) -> String {
    if chat.detail.is_empty() {
        chat.name.clone()
    } else {
        format!("{} · {}", chat.name, chat.detail)
    }
}

/// The corner's text under its title, in the order that matters: what is being sent first, so that nothing
/// quoted pushes it below the fold, then each of the rest under its own name.
fn corner_body(request: &Request) -> String {
    let quoted = |bubbles: &[Bubble], words: &'static str| {
        bubbles
            .iter()
            .map(|bubble| bubble.text.as_str())
            .filter(|text| !text.is_empty())
            .map(|text| format!("{words}: {text}"))
            .collect::<Vec<_>>()
    };
    std::iter::once(request.text.clone())
        .chain(request.files.iter().map(|name| format!("File: {name}")))
        .chain(quoted(&request.before, "Context"))
        .chain(quoted(&request.subject, heading(request.danger, 1)))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// A small label over a group of messages: in the accent colour (red for a deletion) when the write acts on them.
fn section(words: &str, acted: bool) -> Text {
    text(words.to_owned())
        .text_size(px(11.0))
        .line_height(px(16.5))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(move || if acted { go() } else { MUTED })
        .mb(px(2.0))
}

fn slip(asking: Asking) -> View {
    let request = request();
    let header = view()
        .px(px(20.0))
        .pt(px(20.0))
        .pb(px(16.0))
        .child(
            // The wash lives in the top padding, so no title ever runs under it.
            view()
                .absolute()
                .top(px(0.0))
                .left(px(0.0))
                .right(px(0.0))
                .h(px(20.0))
                .child(
                    dither(3.0, go, |u, v| {
                        1.0 - ((1.0 - u).powi(2) + v.powi(2)).sqrt() / 0.6
                    })
                    .flex_1(),
                ),
        )
        .child(
            text(request.title.clone())
                .text_size(px(19.0))
                .line_height(px(24.7))
                .letter_spacing(px(-0.285))
                .font_weight(FontWeight::SEMIBOLD),
        )
        .child(
            text(request.chat.detail.clone())
                .text_size(px(12.5))
                .line_height(px(18.75))
                .text_color(MUTED)
                .mt(px(4.0)),
        );

    let row = || view().py(px(12.0)).border_t_1().border_color(LINE);
    let message = |words: &str| {
        text(words.to_owned())
            .select_text()
            .text_size(px(15.0))
            .line_height(px(23.25))
    };
    let quote = |bubbles: &[Bubble], words: &str, acted: bool| {
        bubbles
            .iter()
            .enumerate()
            .map(|(index, bubble)| {
                row()
                    .child((index == 0).then(|| section(words, acted)))
                    .child(by(format!("{} · {}", bubble.from, at(&bubble.at))))
                    .child(message(&bubble.text))
            })
            .collect::<Vec<_>>()
    };
    let body = scroll().flex_shrink(1.0).child(
        view()
            .px(px(20.0))
            .child(quote(&request.before, "Context", false))
            .child(quote(
                &request.subject,
                heading(request.danger, request.subject.len()),
                true,
            ))
            .child((!request.text.is_empty()).then(|| row().child(message(&request.text))))
            .child((!request.files.is_empty()).then(|| {
                row()
                    .gap(px(6.0))
                    .child(request.files.iter().map(|name| file(name)))
            }))
            .child((!request.notes.is_empty()).then(|| {
                row().gap(px(6.0)).child(request.notes.iter().map(|note| {
                    view()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(icon(&note.icon, 16.0, || MUTED))
                        .child(
                            text(note.text.clone())
                                .flex_shrink(1.0)
                                .text_size(px(12.5))
                                .text_color(MUTED),
                        )
                }))
            })),
    );

    let total = request.seconds.max(1) as f32;
    let left = asking.left;
    let time = view()
        .h(px(4.0))
        .flex_shrink_0()
        .child(progress(|| MUTED, move || left.get() as f32 / total));

    let footer = view()
        .flex_row()
        .items_center()
        .gap(px(10.0))
        .px(px(20.0))
        .py(px(12.0))
        .child(
            text(move || format!("Denies itself in {}", clock(left.get())))
                .flex_1()
                .text_size(px(12.0))
                .tabular_nums()
                .text_color(MUTED),
        )
        .child(deny(asking, 36.0, true))
        .child(approve(asking));

    view()
        .flex_shrink(1.0)
        .min_h(px(0.0))
        .child(header)
        .child(body)
        .child(time)
        .child(footer)
}

fn chat(asking: Asking) -> View {
    let request = request();
    let left = asking.left;
    let approved = move || asking.verdict.get() == Some(true);
    let header = view()
        .flex_row()
        .items_center()
        .gap(px(12.0))
        .px(px(16.0))
        .py(px(12.0))
        .border_b_1()
        .border_color(LINE)
        .child(avatar(&request.chat.name, 35.0))
        .child(
            view()
                .flex_1()
                .min_w(px(0.0))
                .child(
                    text(request.title.clone())
                        .text_size(px(14.5))
                        .line_height(px(18.85))
                        .font_weight(FontWeight::SEMIBOLD),
                )
                .child(
                    text(destination(&request.chat))
                        .text_size(px(12.5))
                        .line_height(px(18.75))
                        .text_color(MUTED),
                ),
        )
        .child(tag(move || format!("Waiting · {}", clock(left.get()))));

    let bubble = |out: bool| {
        let shape = view()
            .max_w(relative(0.8))
            .px(px(12.0))
            .py(px(8.0))
            .rounded(px(10.0))
            .border_1()
            .border_color(LINE)
            .bg(RAISED);
        if out {
            shape.self_end().rounded_br(px(2.0))
        } else {
            shape.self_start().rounded_bl(px(2.0))
        }
    };
    let words = |words: &str| {
        text(words.to_owned())
            .select_text()
            .text_size(px(14.0))
            .line_height(px(20.3))
    };
    let message = |message: &Bubble, subject: bool| {
        let shown = bubble(message.out)
            // A deletion is named on the message, not only drawn in red around it.
            .child((subject && request.danger).then(|| section(heading(true, 1), true)))
            .child(
                (!message.out && message.from != request.chat.name)
                    .then(|| by(message.from.clone())),
            )
            .child(words(&message.text))
            .child(
                text(at(&message.at))
                    .self_end()
                    .mt(px(4.0))
                    .text_size(px(11.0))
                    .tabular_nums()
                    .text_color(MUTED),
            );
        if subject {
            // A deletion fades what it removes once approved.
            shown.border_color(go()).bg(SURFACE).opacity(move || {
                if request.danger && approved() {
                    0.2_f32
                } else {
                    1.0
                }
            })
        } else {
            shown
        }
    };
    let pending = (!request.text.is_empty() || !request.files.is_empty()).then(|| {
        let ink = move || if approved() { ON_GO } else { INK };
        bubble(true)
            .border_color(go())
            .bg(move || if approved() { go() } else { SURFACE })
            .gap(px(6.0))
            .child(request.files.iter().map(|name| {
                view()
                    .flex_row()
                    .items_center()
                    .gap(px(8.0))
                    .child(icon("file", 16.0, ink))
                    .child(
                        text(name.clone())
                            .flex_shrink(1.0)
                            .text_size(px(13.0))
                            .text_color(ink),
                    )
            }))
            .child((!request.text.is_empty()).then(|| {
                words(&request.text)
                    .mt(px(if request.files.is_empty() { 0.0 } else { 2.0 }))
                    .text_color(ink)
            }))
    });
    let chips = request.notes.iter().map(|note| {
        view()
            .self_end()
            .flex_row()
            .items_center()
            .gap(px(6.0))
            .px(px(6.0))
            .py(px(4.0))
            .rounded(px(3.0))
            .border_1()
            .border_color(LINE)
            .bg(SURFACE)
            .child(icon(&note.icon, 14.0, || MUTED))
            .child(
                text(note.text.clone())
                    .flex_shrink(1.0)
                    .text_size(px(11.5))
                    .text_color(MUTED),
            )
    });

    let scroller = element_ref();
    let bubbles = view()
        .flex_grow(1.0)
        .justify_end()
        .gap(px(8.0))
        .p(px(16.0))
        .child(
            request
                .before
                .iter()
                .map(|m| message(m, false))
                .collect::<Vec<_>>(),
        )
        .child(
            request
                .subject
                .iter()
                .map(|m| message(m, true))
                .collect::<Vec<_>>(),
        )
        .child(pending)
        .child(chips.collect::<Vec<_>>())
        // The newest messages are the ones next to the write.
        .on_layout(move |_: &Bounds<Points>| scroller.scroll_to_end(false));
    let paper = behind(dither(3.0, || LINE, |_, v| 0.03 + 0.19 * v));
    let middle = view().flex_shrink(1.0).min_h(px(200.0)).child(paper).child(
        scroll()
            .element_ref(&scroller)
            .flex_grow(1.0)
            .flex_shrink(1.0)
            .child(bubbles),
    );

    let footer = view()
        .flex_row()
        .gap(px(10.0))
        .p(px(12.0))
        .border_t_1()
        .border_color(LINE)
        .child(deny(asking, 36.0, true))
        .child(approve(asking).flex_1());

    view()
        .flex_shrink(1.0)
        .min_h(px(0.0))
        .child(header)
        .child(middle)
        .child(footer)
}

/// What two lines of the corner's text take: taller than this, and it has more to show.
const CORNER_LINE: f32 = 20.3;
const FOLD: f32 = 2.0 * CORNER_LINE + 1.0;

fn corner_text(words: &str) -> Text {
    text(words.to_owned())
        .text_size(px(14.0))
        .line_height(px(CORNER_LINE))
}

fn corner(asking: Asking) -> View {
    let request = request();
    let left = asking.left;
    let detail = std::iter::once(request.chat.detail.as_str())
        .chain(request.notes.iter().map(|note| note.text.as_str()))
        .collect::<Vec<_>>()
        .join(" · ");
    let header = view()
        .flex_row()
        .items_start()
        .gap(px(10.0))
        .child(avatar(&request.chat.name, 28.0))
        .child(
            view()
                .flex_1()
                .min_w(px(0.0))
                .child(
                    text(request.title.trim_end_matches('?').to_owned())
                        .text_size(px(13.5))
                        .line_height(px(17.55))
                        .font_weight(FontWeight::SEMIBOLD),
                )
                .child(
                    text(detail)
                        .text_size(px(12.0))
                        .line_height(px(18.0))
                        .text_color(MUTED),
                ),
        )
        .child(tag(move || clock(left.get())));

    let body = corner_body(request);
    let open = signal(false);
    let toggle = move || open.update(|open| *open = !*open);
    // The text laid out in full by a twin nobody sees: taller than two lines, and the card has more to show.
    let full = signal(0.0_f32);
    let twin = view()
        .absolute()
        .top(px(0.0))
        .left(px(0.0))
        .right(px(0.0))
        .h(px(0.0))
        .overflow_hidden()
        .invisible()
        .child(
            view()
                .flex_shrink(0.0)
                .on_layout(move |frame: &Bounds<Points>| full.set(frame.size.height.0))
                .child(corner_text(&body)),
        );
    let more = scroll().flex_shrink(1.0).min_h(px(0.0)).mt(px(10.0)).child(
        view()
            .on_press(toggle)
            .child(twin)
            .child(corner_text(&body).number_of_lines(move || if open.get() { 0_u32 } else { 2 })),
    );
    let words = move || String::from(if open.get() { "Show less" } else { "Show all" });
    let expand = when(
        move || full.get() > FOLD,
        move || {
            view()
                .flex_row()
                .items_center()
                .gap(px(4.0))
                .mt(px(6.0))
                .role(AccessibilityRole::Button)
                .label(words)
                .on_press(toggle)
                .child(
                    when(open, || icon("up", 14.0, || MUTED))
                        .otherwise(|| icon("down", 14.0, || MUTED)),
                )
                .child(text(words).text_size(px(12.0)).text_color(MUTED))
        },
    );

    let footer = view()
        .flex_row()
        .gap(px(8.0))
        .pt(px(12.0))
        .child(deny(asking, 32.0, false))
        .child(hold(asking));

    view()
        .p(px(14.0))
        .flex_shrink(1.0)
        .min_h(px(0.0))
        .child(header)
        .child(more)
        .child(expand)
        .child(footer)
}

/// How long the corner's button takes to fill while it is held, and to empty once let go.
const HOLD_MS: f32 = 650.0;
const RELEASE_MS: f32 = 180.0;

/// How full the button is `elapsed_ms` after it was `filled`: filling while `holding`, emptying otherwise.
fn hold_step(filled: f32, holding: bool, elapsed_ms: f32) -> f32 {
    let step = if holding {
        elapsed_ms / HOLD_MS
    } else {
        -elapsed_ms / RELEASE_MS
    };
    (filled + step).clamp(0.0, 1.0)
}

/// The corner's approve button: it fills while it is held down and approves once full; letting go
/// before that empties it again. From the keyboard (Return or Space, which reach it only while the card
/// has the focus) it fills the same way: a repeat starts nothing, and a key up or the focus leaving lets go.
fn hold(asking: Asking) -> View {
    let filled = signal(0.0_f32);
    let held = signal(false);
    let width = signal(0.0_f32);
    // Each press or release starts a new run of frames and ends the one before.
    let runs = signal(0_u32);
    let run = move || {
        runs.update(|runs| *runs += 1);
        let this = runs.get_untracked();
        let mut last = clock_now();
        spawn(async move {
            while runs.get_untracked() == this {
                let frame = next_frame().await;
                let elapsed = frame.saturating_duration_since(last).as_secs_f32() * 1000.0;
                last = frame;
                let holding = held.get_untracked();
                let next = hold_step(filled.get_untracked(), holding, elapsed);
                filled.set(next);
                if holding && next == 1.0 {
                    asking.decide(true);
                    break;
                }
                if !holding && next == 0.0 {
                    break;
                }
            }
        });
    };
    let start = move || {
        filled.set(0.0);
        held.set(true);
        run();
    };
    let stop = move || {
        if held.get_untracked() {
            held.set(false);
            run();
        }
    };
    let words = move || format!("Hold to {}", request().action.to_lowercase());
    // The same label in the colour that reads on the fill, shown only where the fill has reached:
    // its dithered edge is centred an eighth of the button behind its leading pixel.
    let over = view()
        .absolute()
        .top(px(0.0))
        .bottom(px(0.0))
        .left(px(0.0))
        .overflow_hidden()
        .w(move || relative((filled.get() * 1.25 - 0.125).clamp(0.0, 1.0)))
        .child(
            view()
                .absolute()
                .top(px(0.0))
                .bottom(px(0.0))
                .left(px(0.0))
                .w(move || px(width.get()))
                .items_center()
                .justify_center()
                .child(label(words()).text_color(ON_GO)),
        );
    view()
        .flex_1()
        .h(px(32.0))
        .items_center()
        .justify_center()
        .rounded(px(4.0))
        .border_1()
        .border_color(go())
        .bg(RAISED)
        .overflow_hidden()
        .role(AccessibilityRole::Button)
        .label(words())
        .hint("Press and hold to confirm")
        .on_layout(move |frame: &Bounds<Points>| width.set(frame.size.width.0))
        .on_press_down(start)
        .on_press_up(stop)
        .on_key_down(move |event: &KeyEvent| {
            if !event.repeat && matches!(&*event.key, "Enter" | " ") && settled(asking.keyed) {
                start();
            }
        })
        .on_key_up(move |event: &KeyEvent| {
            if matches!(&*event.key, "Enter" | " ") {
                stop();
            }
        })
        .on_blur(stop)
        .child(progress(go, move || filled.get()))
        .child(label(words()))
        .child(over)
}

/// The UI set `nsh` builds its development hosts and test runners with (`nsh.json` `"rust"`).
#[native_module("opentg-window/native")]
fn native(registry: &mut Registry) {
    registry.register::<App>();
}

/// What the window is called to the system: the app switcher must not show who the write goes to.
pub const TITLE: &str = "opentg: approve";

/// The application's root: the one window, as tall as what it shows.
#[component]
pub fn App() -> impl IntoElement {
    let request = request();
    let layout = request.layout;
    let corner_card = layout == Layout::Corner;
    let mut attributes = WindowAttributes::default();
    attributes.frame = Some(WindowFrameStyle::None);
    attributes.size_to_content = Some(SizeToContent::Both);
    attributes.resizable = Some(false);
    attributes.level = Some(WindowLevel::Floating);
    attributes.workspaces = Some(Workspaces::All);
    attributes.transparent = Some(true);
    attributes.shadow = Some(true);
    attributes.focusable = Some(!corner_card);
    attributes.activate = Some(!corner_card);
    // The corner card sits at the top right of the screen, 16 points in.
    let position = displays()
        .into_iter()
        .find(|display| display.primary)
        .filter(|_| corner_card)
        .map_or(WindowPosition::Center, |display| {
            let area = display.visible_bounds;
            WindowPosition::At(point(
                area.origin.x + area.size.width - px(layout.width() as f32 + 16.0),
                area.origin.y + px(16.0),
            ))
        });
    app_window()
        .id("main")
        .kind(if corner_card {
            WindowKind::Panel
        } else {
            WindowKind::Normal
        })
        .title(TITLE)
        .default_position(position)
        .attributes(attributes)
        .content(move || {
            let asking = Asking {
                left: signal(request.seconds),
                verdict: signal(None),
                shown: signal(clock_now()),
                keyed: signal(clock_now()),
                deadline: Deadline::new(request.seconds),
            };
            // A slow start shows the window more than a second after this runs: the first moment
            // counts from the first time it is on the screen and the first time it has the keyboard.
            let this = current_window();
            let seen = stored((false, false));
            effect({
                let this = this.clone();
                move || {
                    let Some(state) = this.state() else { return };
                    let (shown, keyed) = seen.get();
                    if state.visible && !shown {
                        asking.shown.set(clock_now());
                    }
                    if state.visible && !shown || state.focused && !keyed {
                        asking.keyed.set(clock_now());
                    }
                    seen.replace((shown || state.visible, keyed || state.focused));
                }
            });
            set_interval(Duration::from_secs(1), move || {
                let left = asking.deadline.left();
                asking.left.set(ceil_secs(left));
                if left.is_zero() {
                    asking.decide(false);
                }
            });
            on_key("escape", move |_| asking.decide(false));
            if !corner_card {
                // The corner approves only by holding its button, even when a click has given it the keyboard.
                on_key("mod+enter", move |_| asking.approve_by_key());
                // Showing only asks macOS for the keyboard, which it refuses while another app is in
                // front; focus() takes it, as the JXA window's activateIgnoringOtherApps did.
                set_timeout(Duration::ZERO, move || this.focus());
            }
            view()
                .w(px(layout.width() as f32))
                .max_h(px(640.0))
                .rounded(px(10.0))
                .border_1()
                .border_color(LINE)
                .bg(SURFACE)
                .text_color(INK)
                .overflow_hidden()
                .child((layout == Layout::Slip).then(|| slip(asking)))
                .child((layout == Layout::Chat).then(|| chat(asking)))
                .child(corner_card.then(|| corner(asking)))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    const REQUEST: &str = r#"{
        "layout": "slip", "title": "Send to Mario Rossi?", "action": "Send", "danger": false,
        "chat": { "name": "Mario Rossi", "detail": "@mariorossi · private chat" },
        "before": [], "subject": [], "text": "Hello", "files": [], "notes": [], "seconds": 120
    }"#;

    fn request_with(text: &str) -> Request {
        let mut request = parse(REQUEST.as_bytes()).unwrap();
        request.text = text.to_owned();
        request
    }

    fn bubble(text: &str) -> Bubble {
        Bubble {
            out: true,
            from: "You".to_owned(),
            text: text.to_owned(),
            at: "2026-12-02 14:02".to_owned(),
        }
    }

    fn day(year: i32, month: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(year, month, day).unwrap()
    }

    #[test]
    fn a_request_parses_and_one_past_the_cap_does_not() {
        assert_eq!(parse(REQUEST.as_bytes()).unwrap().seconds, 120);
        let padding = "a".repeat(REQUEST_LIMIT as usize);
        let huge = REQUEST.replace("Hello", &padding);
        assert!(parse(huge.as_bytes()).is_err());
    }

    #[test]
    fn a_request_that_is_not_one_is_refused() {
        assert!(parse("{}".as_bytes()).is_err());
        assert!(parse(REQUEST.replace("slip", "sidebar").as_bytes()).is_err());
        assert!(parse(REQUEST.replace("120", "-1").as_bytes()).is_err());
        assert!(parse("".as_bytes()).is_err());
    }

    #[test]
    fn times_read_the_way_people_say_them() {
        let today = day(2026, 12, 14);
        assert_eq!(readable("2026-12-14 09:05", today), "09:05");
        assert_eq!(readable("2026-12-13 23:59", today), "Yesterday 23:59");
        assert_eq!(readable("2026-12-02 14:02", today), "2 Dec, 14:02");
        assert_eq!(readable("2025-12-02 14:02", today), "2 Dec 2025, 14:02");
        assert_eq!(readable("2026-12-31 08:00", today), "31 Dec, 08:00");
    }

    #[test]
    fn yesterday_crosses_months_and_years() {
        assert_eq!(
            readable("2026-11-30 10:00", day(2026, 12, 1)),
            "Yesterday 10:00"
        );
        assert_eq!(
            readable("2025-12-31 10:00", day(2026, 1, 1)),
            "Yesterday 10:00"
        );
    }

    #[test]
    fn a_time_that_is_not_one_stays_as_it_came() {
        let today = day(2026, 12, 14);
        assert_eq!(readable("", today), "");
        assert_eq!(readable("last Tuesday", today), "last Tuesday");
        assert_eq!(readable("2026-12-14", today), "2026-12-14");
    }

    #[test]
    fn the_time_left_is_whichever_clock_runs_out_first() {
        let (limit, second) = (Duration::from_secs(120), Duration::from_secs(1));
        assert_eq!(remaining(limit, limit, Duration::ZERO), limit);
        assert_eq!(remaining(limit, limit, 30 * second), 90 * second);
        // The machine slept: the wall clock moved on while the monotonic one stood still.
        assert_eq!(remaining(limit, 20 * second, 5 * second), 20 * second);
        assert_eq!(remaining(limit, limit, 500 * second), Duration::ZERO);
        assert_eq!(
            remaining(limit, Duration::ZERO, Duration::ZERO),
            Duration::ZERO
        );
        assert_eq!(
            remaining(Duration::ZERO, Duration::ZERO, Duration::ZERO),
            Duration::ZERO
        );
    }

    #[test]
    fn a_started_second_still_shows() {
        assert_eq!(ceil_secs(Duration::ZERO), 0);
        assert_eq!(ceil_secs(Duration::from_millis(1)), 1);
        assert_eq!(ceil_secs(Duration::from_millis(118_990)), 119);
        assert_eq!(ceil_secs(Duration::from_secs(120)), 120);
        assert_eq!(ceil_secs(Duration::MAX), u32::MAX);
    }

    #[test]
    fn the_button_fills_in_the_hold_time_and_not_before() {
        assert_eq!(hold_step(0.0, true, HOLD_MS), 1.0);
        assert!(hold_step(0.0, true, HOLD_MS - 1.0) < 1.0);
        assert_eq!(hold_step(0.5, true, HOLD_MS / 2.0), 1.0);
        assert_eq!(hold_step(0.0, true, 10.0 * HOLD_MS), 1.0);
        assert_eq!(hold_step(0.25, true, 0.0), 0.25);
    }

    #[test]
    fn the_button_empties_once_let_go() {
        assert_eq!(hold_step(1.0, false, RELEASE_MS), 0.0);
        assert_eq!(hold_step(0.5, false, RELEASE_MS / 2.0), 0.0);
        assert!(hold_step(0.99, false, 1.0) < 0.99);
        assert_eq!(hold_step(0.0, false, 10.0 * RELEASE_MS), 0.0);
    }

    #[test]
    fn a_deletion_is_named_and_the_rest_is_not() {
        assert_eq!(heading(true, 1), "Will be deleted");
        assert_eq!(heading(true, 3), "Will be deleted");
        assert_eq!(heading(false, 1), "Affected message");
        assert_eq!(heading(false, 2), "Affected messages");
    }

    #[test]
    fn the_destination_is_the_chat_and_what_is_known_of_it() {
        let request = request_with("");
        assert_eq!(
            destination(&request.chat),
            "Mario Rossi · @mariorossi · private chat"
        );
        let bare = Chat {
            name: "Mario Rossi".to_owned(),
            detail: String::new(),
        };
        assert_eq!(destination(&bare), "Mario Rossi");
    }

    #[test]
    fn the_corner_shows_the_text_first_and_names_the_rest() {
        let mut request = request_with("Hi Mario");
        request.files = vec!["/tmp/contract.pdf, 212 KB".to_owned()];
        request.before = vec![bubble("Are you there?")];
        request.subject = vec![bubble("Old text"), bubble("")];
        assert_eq!(
            corner_body(&request),
            "Hi Mario\nFile: /tmp/contract.pdf, 212 KB\nContext: Are you there?\nAffected message: Old text"
        );
        request.danger = true;
        request.text.clear();
        assert_eq!(
            corner_body(&request),
            "File: /tmp/contract.pdf, 212 KB\nContext: Are you there?\nWill be deleted: Old text"
        );
    }
}
