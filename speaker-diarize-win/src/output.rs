//! The JSON lines the app's `diarize.rs` reads. Every command writes one JSON
//! payload to stdout (download streams progress lines before it) and exits 0,
//! or exits 1 with a `humla-error:` line on stderr.

use serde::Serialize;
use serde_json::{json, Value};
use std::io::Write;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Segment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub speaker_id: String,
}

/// `diarize::ModelStatus`. The warm-up fields are always off: nothing here is
/// compiled per machine.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub downloaded: bool,
    pub needs_warm_up: bool,
    pub warm_up_error: Option<String>,
    pub path: Option<String>,
    pub size_bytes: Option<u64>,
}

impl Status {
    pub fn missing() -> Self {
        Status { downloaded: false, needs_warm_up: false, warm_up_error: None, path: None, size_bytes: None }
    }
}

pub fn progress(fraction: f64, phase: &str) -> Value {
    json!({ "event": "progress", "fraction": fraction, "phase": phase })
}

pub fn done() -> Value {
    json!({ "event": "done" })
}

/// `step` is `download` or `prepare`, which the app words differently.
pub fn failed(step: &str) -> Value {
    json!({ "event": "failed", "step": step })
}

pub fn deleted(path: Option<&str>) -> Value {
    json!({ "deleted": true, "path": path })
}

/// One compact line, flushed at once, so the app can read progress as it comes.
pub fn line(value: &impl Serialize) {
    let mut out = std::io::stdout().lock();
    if let Ok(s) = serde_json::to_string(value) {
        let _ = writeln!(out, "{s}");
        let _ = out.flush();
    }
}

/// Kept to one line, since the app reads stderr line by line and takes the
/// last `humla-error:` line as the message.
pub fn error_line(message: &str) -> String {
    let flat = message.split(['\r', '\n']).filter(|l| !l.trim().is_empty()).collect::<Vec<_>>().join(" ");
    format!("humla-error: {flat}")
}

pub fn error(message: &str) {
    eprintln!("{}", error_line(message));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_uses_the_field_names_model_status_reads() {
        let s = Status {
            downloaded: true,
            needs_warm_up: false,
            warm_up_error: None,
            path: Some("C:\\m".into()),
            size_bytes: Some(33),
        };
        assert_eq!(
            serde_json::to_value(&s).unwrap(),
            json!({"downloaded":true,"needsWarmUp":false,"warmUpError":null,"path":"C:\\m","sizeBytes":33})
        );
        assert_eq!(
            serde_json::to_string(&Status::missing()).unwrap(),
            r#"{"downloaded":false,"needsWarmUp":false,"warmUpError":null,"path":null,"sizeBytes":null}"#
        );
    }

    #[test]
    fn segments_are_one_compact_line_in_the_swift_shape() {
        let segs = vec![
            Segment { start_ms: 0, end_ms: 1200, speaker_id: "S1".into() },
            Segment { start_ms: 1200, end_ms: 2500, speaker_id: "S2".into() },
        ];
        let s = serde_json::to_string(&segs).unwrap();
        assert_eq!(
            s,
            r#"[{"start_ms":0,"end_ms":1200,"speaker_id":"S1"},{"start_ms":1200,"end_ms":2500,"speaker_id":"S2"}]"#
        );
        assert!(!s.contains('\n'));
        assert_eq!(serde_json::to_string(&Vec::<Segment>::new()).unwrap(), "[]");
    }

    #[test]
    fn download_events_match_what_download_step_reads() {
        assert_eq!(
            serde_json::to_string(&progress(0.5, "downloading")).unwrap(),
            r#"{"event":"progress","fraction":0.5,"phase":"downloading"}"#
        );
        assert_eq!(serde_json::to_string(&done()).unwrap(), r#"{"event":"done"}"#);
        assert_eq!(
            serde_json::to_string(&failed("prepare")).unwrap(),
            r#"{"event":"failed","step":"prepare"}"#
        );
        assert_eq!(
            serde_json::to_string(&deleted(Some("/m"))).unwrap(),
            r#"{"deleted":true,"path":"/m"}"#
        );
    }

    #[test]
    fn an_error_is_one_tagged_line() {
        assert_eq!(error_line("bad wav\r\n  at offset 4\n"), "humla-error: bad wav   at offset 4");
    }
}
