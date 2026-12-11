//! The approval window: one write, shown to the user, answered with Approve or Deny.

use std::io::{Read, Write};
use std::sync::LazyLock;
use std::time::Duration;

use nsh_core::desktop::{
    SizeToContent, WindowAttributes, WindowFrameStyle, WindowKind, WindowLevel, WindowPosition,
    Workspaces,
};
use nsh_core::element::desktop::window as app_window;
use nsh_core::prelude::*;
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

/// The request: the file `OPENTG_WINDOW_REQUEST` names (a development host has no stdin to give), else stdin.
static REQUEST: LazyLock<Request> = LazyLock::new(|| {
    let json = match std::env::var_os("OPENTG_WINDOW_REQUEST") {
        Some(path) => std::fs::read_to_string(path),
        None => {
            let mut input = String::new();
            std::io::stdin().read_to_string(&mut input).map(|_| input)
        }
    };
    let request = json
        .map_err(|error| error.to_string())
        .and_then(|json| serde_json::from_str(&json).map_err(|error| error.to_string()));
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

fn clock(seconds: u32) -> String {
    format!("{}:{:02}", seconds / 60, seconds % 60)
}

fn key(label: &'static str) -> Text {
    text(label)
        .text_size(px(11.0))
        .px(px(4.0))
        .rounded(px(3.0))
        .border_1()
        .border_color(move || now(INK).opacity(0.35))
}

fn slip(left: Signal<u32>) -> impl IntoElement {
    let request = request();
    let total = request.seconds.max(1) as f32;
    let header = view()
        .px(px(20.0))
        .pt(px(20.0))
        .pb(px(16.0))
        .child(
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
                .font_weight(FontWeight::SEMIBOLD),
        )
        .child(
            text(request.chat.detail.clone())
                .text_size(px(12.5))
                .text_color(MUTED)
                .mt(px(4.0)),
        );

    let row = || view().py(px(12.0)).border_t_1().border_color(LINE);
    let body = view()
        .px(px(20.0))
        .child(
            (!request.text.is_empty())
                .then(|| row().child(text(request.text.clone()).text_size(px(15.0)))),
        )
        .child((!request.files.is_empty()).then(|| {
            row().gap(px(6.0)).child(
                request
                    .files
                    .iter()
                    .map(|file| text(file.clone()).text_size(px(13.0))),
            )
        }))
        .child((!request.notes.is_empty()).then(|| {
            row().gap(px(6.0)).child(request.notes.iter().map(|note| {
                text(note.text.clone())
                    .text_size(px(12.5))
                    .text_color(MUTED)
            }))
        }));

    let time = view().h(px(4.0)).child(
        dither(
            2.0,
            || MUTED,
            move |u, _| (left.get() as f32 / total * 1.25 - u) * 4.0,
        )
        .flex_1(),
    );

    let button = || {
        view()
            .flex_row()
            .items_center()
            .gap(px(8.0))
            .h(px(36.0))
            .px(px(14.0))
            .rounded(px(4.0))
            .border_1()
            .active(|style| style.opacity(0.8))
    };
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
                .text_color(MUTED),
        )
        .child(
            button()
                .border_color(LINE)
                .bg(RAISED)
                .on_press(|| answer(false))
                .child(text("Deny").text_size(px(13.0)))
                .child(key("esc")),
        )
        .child(
            button()
                .border_color(go())
                .bg(go())
                .on_press(|| answer(true))
                .child(
                    text(request.action.clone())
                        .text_size(px(13.0))
                        .text_color(ON_GO),
                )
                .child(
                    key(if cfg!(target_os = "macos") {
                        "⌘↵"
                    } else {
                        "Ctrl ↵"
                    })
                    .text_color(ON_GO),
                ),
        );

    view().child(header).child(body).child(time).child(footer)
}

/// The application's root: the one window, as tall as what it shows.
#[component]
pub fn App() -> impl IntoElement {
    let request = request();
    let corner = request.layout == Layout::Corner;
    let mut attributes = WindowAttributes::default();
    attributes.frame = Some(WindowFrameStyle::None);
    attributes.size_to_content = Some(SizeToContent::Both);
    attributes.resizable = Some(false);
    attributes.level = Some(WindowLevel::Floating);
    attributes.workspaces = Some(Workspaces::All);
    attributes.transparent = Some(true);
    attributes.shadow = Some(true);
    attributes.focusable = Some(!corner);
    attributes.activate = Some(!corner);
    app_window()
        .id("main")
        .kind(if corner {
            WindowKind::Panel
        } else {
            WindowKind::Normal
        })
        .title(request.title.clone())
        .default_position(WindowPosition::Center)
        .attributes(attributes)
        .content(move || {
            let left = signal(request.seconds);
            set_interval(Duration::from_secs(1), move || {
                left.update(|seconds| *seconds = seconds.saturating_sub(1));
                if left.get_untracked() == 0 {
                    answer(false);
                }
            });
            on_key("escape", |_| answer(false));
            on_key("mod+enter", |_| answer(true));
            view()
                .w(px(request.layout.width() as f32))
                .rounded(px(10.0))
                .border_1()
                .border_color(LINE)
                .bg(SURFACE)
                .text_color(INK)
                .overflow_hidden()
                .child(slip(left))
        })
}
