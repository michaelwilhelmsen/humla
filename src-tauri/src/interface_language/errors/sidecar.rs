use super::ErrorText;
use crate::interface_language::spacing::zh_lead;
use crate::interface_language::Locale;

/// The `code` of a capture sidecar `error` event, as `emitError` sends it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SidecarCode {
    MicFailed,
    MicResumeFailed,
    MicRestartFailed,
    MicNotResumed,
    MicFormatInvalid,
    SystemAudioNotAllowed,
    SystemAudioFailed,
    SystemAudioRebuildFailed,
    ScreenCaptureFailed,
    ScreenCaptureStopped,
    NoDisplay,
    ChunkWriteFailed,
    RecordingWriteFailed,
    ImportOpenFailed,
    ImportFormatUnsupported,
    ImportReadFailed,
    ImportConvertFailed,
    /// A code from an older or newer sidecar than this build.
    #[serde(other)]
    Unknown,
}

/// An `error` event from the capture sidecar, rendered for a person.
#[derive(Debug, PartialEq, Eq)]
pub struct SidecarErrorText {
    pub text: String,
    /// The fix is in Settings.
    pub settings: bool,
}

/// The sentence for a sidecar error, with `detail` and `file` spliced in
/// unchanged. `None` for [`SidecarCode::Unknown`]: the caller shows the
/// event's own English `message` instead.
pub fn sidecar_error(locale: Locale, code: SidecarCode, detail: Option<&str>, file: Option<&str>) -> Option<SidecarErrorText> {
    use SidecarCode as C;
    let detail = detail.map(str::trim).filter(|d| !d.is_empty());
    let with = |lead: String| match (locale, detail) {
        (Locale::ZhHans, Some(d)) => format!("{lead}：{d}"),
        (_, Some(d)) => format!("{lead}: {d}"),
        (Locale::ZhHans, None) => format!("{lead}。"),
        (_, None) => format!("{lead}."),
    };
    let lead = |text: ErrorText| with(text.get(locale).to_string());
    let whole = |text: ErrorText| SidecarErrorText { text: text.get(locale).to_string(), settings: text.fixed_in_settings() };
    let shown = |text: String| SidecarErrorText { text, settings: false };
    Some(match code {
        C::MicFormatInvalid => whole(ErrorText::MicPermissionRequired),
        C::SystemAudioNotAllowed => whole(ErrorText::SystemAudioNotAllowed),
        C::MicNotResumed => whole(ErrorText::MicNotResumedOnNewDevice),
        C::NoDisplay => whole(ErrorText::SystemAudioNeedsDisplay),
        C::MicFailed => shown(lead(ErrorText::MicDidntStart)),
        C::MicResumeFailed => shown(lead(ErrorText::MicDidntRestartAfterPause)),
        C::MicRestartFailed => shown(lead(ErrorText::MicStoppedOnDeviceChange)),
        C::SystemAudioFailed => shown(lead(ErrorText::SystemAudioDidntRecord)),
        C::SystemAudioRebuildFailed => shown(lead(ErrorText::SystemAudioLostOnOutputChange)),
        C::ScreenCaptureFailed => shown(lead(ErrorText::SystemAudioRecordingDidntStart)),
        C::ScreenCaptureStopped => shown(lead(ErrorText::SystemAudioRecordingStopped)),
        C::ChunkWriteFailed => shown(lead(ErrorText::RecordingPartNotSaved)),
        C::RecordingWriteFailed => shown(lead(ErrorText::RecordingNotSavedToDisk)),
        C::ImportFormatUnsupported => shown(lead(ErrorText::AudioFileFormatUnsupported)),
        C::ImportReadFailed => shown(lead(ErrorText::AudioFileNotReadToEnd)),
        C::ImportConvertFailed => shown(lead(ErrorText::AudioFileNotConverted)),
        C::ImportOpenFailed => shown(match file.map(str::trim).filter(|f| !f.is_empty()) {
            Some(f) => with(file_not_opened(locale, f)),
            None => lead(ErrorText::AudioFileNotOpened),
        }),
        C::Unknown => return None,
    })
}

fn file_not_opened(locale: Locale, file: &str) -> String {
    match locale {
        Locale::En => format!("{file} couldn't be opened"),
        Locale::Nb => format!("{file} kunne ikke åpnes"),
        Locale::ZhHans => format!("无法打开{}", zh_lead(file)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    const LOCALES: [Locale; 3] = [Locale::En, Locale::Nb, Locale::ZhHans];

    const ALL: [SidecarCode; 17] = [
        SidecarCode::MicFailed,
        SidecarCode::MicResumeFailed,
        SidecarCode::MicRestartFailed,
        SidecarCode::MicNotResumed,
        SidecarCode::MicFormatInvalid,
        SidecarCode::SystemAudioNotAllowed,
        SidecarCode::SystemAudioFailed,
        SidecarCode::SystemAudioRebuildFailed,
        SidecarCode::ScreenCaptureFailed,
        SidecarCode::ScreenCaptureStopped,
        SidecarCode::NoDisplay,
        SidecarCode::ChunkWriteFailed,
        SidecarCode::RecordingWriteFailed,
        SidecarCode::ImportOpenFailed,
        SidecarCode::ImportFormatUnsupported,
        SidecarCode::ImportReadFailed,
        SidecarCode::ImportConvertFailed,
    ];

    /// The code each `emitError` call in the capture sidecar's Swift source
    /// sends, and the `code` key `emitError` puts it under.
    fn swift_codes() -> (Vec<String>, String) {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../audio-capture/Sources/audio-capture");
        let mut codes = Vec::new();
        let mut definition = String::new();
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|e| e != "swift") {
                continue;
            }
            let source = std::fs::read_to_string(&path).unwrap();
            if let Some(at) = source.find("func emitError(") {
                definition = source[at..at + source[at..].find("\n}").unwrap()].to_string();
            }
            for (at, _) in source.match_indices("emitError(\"") {
                let rest = &source[at + "emitError(\"".len()..];
                codes.push(rest[..rest.find('"').unwrap()].to_string());
            }
        }
        (codes, definition)
    }

    fn parse(code: &str) -> SidecarCode {
        serde_json::from_value(serde_json::Value::String(code.into())).unwrap()
    }

    #[test]
    fn the_sidecar_sends_its_code_under_code() {
        let (_, definition) = swift_codes();
        assert!(definition.contains(r#""code": code"#), "{definition}");
    }

    #[test]
    fn every_code_the_sidecar_sends_has_a_sentence() {
        let (codes, _) = swift_codes();
        assert!(codes.len() >= ALL.len(), "found only {codes:?}");
        for code in &codes {
            let parsed = parse(code);
            assert_ne!(parsed, SidecarCode::Unknown, "{code:?} has no SidecarCode");
            for locale in LOCALES {
                assert!(sidecar_error(locale, parsed, Some("x"), Some("a.m4a")).is_some(), "{code:?} in {locale:?}");
            }
        }
    }

    #[test]
    fn every_code_here_is_one_the_sidecar_sends() {
        let (codes, _) = swift_codes();
        for code in ALL {
            assert!(codes.iter().any(|c| parse(c) == code), "the sidecar never sends {code:?}");
        }
    }

    #[test]
    fn an_unknown_code_is_left_to_the_events_own_message() {
        assert_eq!(parse("something_new"), SidecarCode::Unknown);
        assert_eq!(sidecar_error(Locale::Nb, SidecarCode::Unknown, Some("x"), None), None);
    }

    #[test]
    fn the_detail_is_spliced_in_unchanged() {
        let detail = "The operation couldn’t be completed. (OSStatus error -10868.)";
        for locale in LOCALES {
            let rendered = sidecar_error(locale, SidecarCode::MicFailed, Some(detail), None).unwrap();
            assert!(rendered.text.ends_with(detail), "{locale:?}: {}", rendered.text);
        }
        assert_eq!(
            sidecar_error(Locale::En, SidecarCode::MicFailed, Some(detail), None).unwrap().text,
            format!("The microphone couldn't start: {detail}")
        );
    }

    #[test]
    fn a_missing_detail_ends_the_sentence() {
        let text = |locale, detail| sidecar_error(locale, SidecarCode::ImportConvertFailed, detail, None).unwrap().text;
        assert_eq!(text(Locale::En, None), "The audio file couldn't be converted.");
        assert_eq!(text(Locale::ZhHans, Some(" ")), "无法转换音频文件。");
    }

    #[test]
    fn the_file_name_is_spliced_in_unchanged() {
        let text = |locale| sidecar_error(locale, SidecarCode::ImportOpenFailed, Some("bad header"), Some("Møte 3.m4a")).unwrap().text;
        assert_eq!(text(Locale::En), "Møte 3.m4a couldn't be opened: bad header");
        assert_eq!(text(Locale::ZhHans), "无法打开 Møte 3.m4a：bad header");
    }

    #[test]
    fn only_a_permission_points_to_settings() {
        for code in ALL {
            let rendered = sidecar_error(Locale::En, code, None, None).unwrap();
            let permission = matches!(code, SidecarCode::SystemAudioNotAllowed | SidecarCode::MicFormatInvalid);
            assert_eq!(rendered.settings, permission, "{code:?}");
            assert_eq!(rendered.text.contains("Settings"), permission, "{code:?}");
        }
    }
}
