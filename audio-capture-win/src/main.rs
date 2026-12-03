//! Humla's audio-capture sidecar for Windows: the same command line, files
//! and stdout events as the Swift sidecar in `audio-capture/`, with stdin
//! (`pause` / `resume` / `stop`, end of input = stop) in place of signals.

// Off Windows only the pure parts and import are built, for the tests.
#![cfg_attr(not(windows), allow(dead_code))]

mod chunker;
mod cli;
mod convert;
mod echo;
mod events;
mod import;
mod pipeline;
mod resample;
mod session;
mod timeline;
mod timing;
mod wav;
#[cfg(windows)]
mod win;

#[cfg(test)]
mod testutil;

use cli::Mode;
use serde_json::json;
use std::sync::Arc;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match cli::parse(&args) {
        Mode::Status => {
            events::print_line(&json!({
                "microphone": microphone_status(),
                "screen": "granted",
                "systemAudio": "granted",
            }));
            0
        }
        Mode::RequestMicrophone => {
            // Windows has no prompt for desktop apps; the answer is the setting.
            let status = microphone_status();
            events::print_line(&json!({ "microphone": status }));
            i32::from(status != "granted")
        }
        Mode::RequestScreen => {
            events::print_line(&json!({ "screen": "granted" }));
            0
        }
        Mode::RequestSystemAudio => {
            events::print_line(&json!({ "systemAudio": "granted" }));
            0
        }
        Mode::Import { file, out } => import::run(&file, &out, Arc::new(events::Stdout::new())),
        Mode::Capture { out, sys, keep_awake, live_echo } => capture(&out, sys, keep_awake, live_echo),
    };
    std::process::exit(code);
}

#[cfg(windows)]
fn microphone_status() -> &'static str {
    win::microphone_status()
}

#[cfg(not(windows))]
fn microphone_status() -> &'static str {
    "unknown"
}

#[cfg(windows)]
fn capture(out: &std::path::Path, sys: cli::SysSource, keep_awake: bool, live_echo: bool) -> i32 {
    let stdin = Box::new(std::io::BufReader::new(std::io::stdin()));
    session::run(out, sys, keep_awake, live_echo, &win::Windows, stdin, Arc::new(events::Stdout::new()))
}

#[cfg(not(windows))]
fn capture(_out: &std::path::Path, _sys: cli::SysSource, _keep_awake: bool, _live_echo: bool) -> i32 {
    use events::EventSink;
    let sink = events::Stdout::new();
    sink.emit(events::error("live capture is only implemented on Windows"));
    sink.emit(events::simple("stopped"));
    1
}
