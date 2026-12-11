//! `opentg-window`: shows one write to the user and prints their answer.
//!
//! The request is JSON on stdin (the daemon's `Approval`, plus `seconds`); the answer is one line on stdout,
//! `approve` or `deny`. Anything else the daemon sees (no line, a crash) is a deny.

#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use std::io::Read;
use std::process::ExitCode;

#[cfg(target_os = "linux")]
use nsh_platform_linux as platform;
#[cfg(target_os = "macos")]
use nsh_platform_macos as platform;
#[cfg(target_os = "windows")]
use nsh_platform_windows as platform;

use opentg_window::{Layout, Request};

fn main() -> ExitCode {
    let mut input = String::new();
    let request = std::io::stdin()
        .read_to_string(&mut input)
        .map_err(|error| error.to_string())
        .and_then(|_| serde_json::from_str::<Request>(&input).map_err(|error| error.to_string()));
    let request = match request {
        Ok(request) => request,
        Err(error) => {
            eprintln!("opentg-window: the request on stdin is not one: {error}");
            return ExitCode::from(2);
        }
    };
    #[cfg(target_os = "macos")]
    let corner = request.layout == Layout::Corner;
    let width = request.layout.width();
    opentg_window::set_request(request);

    let _ = platform::run_app(
        platform::AppSource::Rust(platform::Root::of::<opentg_window::App>()),
        platform::AppOptions {
            title: "opentg".to_owned(),
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            app_id: "dev.opentg.window".to_owned(),
            size: (width, 160),
            // No Dock icon; the corner card never becomes the active app, so the keyboard stays where it was.
            #[cfg(target_os = "macos")]
            activation_policy: platform::ActivationPolicy::Accessory,
            #[cfg(target_os = "macos")]
            background: corner,
            #[cfg(target_os = "macos")]
            transparent: true,
            ..Default::default()
        },
    );
    // The window closed without an answer.
    opentg_window::answer(false)
}
