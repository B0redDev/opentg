//! `opentg-window`: shows one write to the user and prints their answer.
//!
//! The request is JSON on stdin (the daemon's `Approval`, plus `seconds`); the answer is one line on stdout,
//! `approve` or `deny`. Without a line (no display, a crash) the daemon asks with its page instead.

#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
use nsh_platform_linux as platform;
#[cfg(target_os = "macos")]
use nsh_platform_macos as platform;
#[cfg(target_os = "windows")]
use nsh_platform_windows as platform;

fn main() {
    let layout = opentg_window::request().layout;
    let _ = platform::run_app(
        platform::AppSource::Rust(platform::Root::of::<opentg_window::App>()),
        platform::AppOptions {
            title: "opentg".to_owned(),
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            app_id: "dev.opentg.window".to_owned(),
            size: (layout.width(), 160),
            // No Dock icon; the corner card never becomes the active app, so the keyboard stays where it was.
            #[cfg(target_os = "macos")]
            activation_policy: platform::ActivationPolicy::Accessory,
            #[cfg(target_os = "macos")]
            background: layout == opentg_window::Layout::Corner,
            #[cfg(target_os = "macos")]
            transparent: true,
            ..Default::default()
        },
    );
    // The window closed without an answer.
    opentg_window::answer(false)
}
