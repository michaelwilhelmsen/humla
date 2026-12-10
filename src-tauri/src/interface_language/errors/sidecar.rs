use super::SettingsPath;
use crate::interface_language::spacing::zh_lead;
use crate::interface_language::Locale;

/// An `error` event from the capture sidecar, rendered for a person.
#[derive(Debug, PartialEq, Eq)]
pub struct SidecarErrorText {
    pub text: String,
    /// The fix is in Settings.
    pub settings: bool,
}

/// The sentence for a sidecar error `code`, with `detail` and `file` spliced
/// in unchanged. `None` for a code this build doesn't know, from an older or
/// newer sidecar: the caller shows the event's own English `message` instead.
pub fn sidecar_error(locale: Locale, code: &str, detail: Option<&str>, file: Option<&str>) -> Option<SidecarErrorText> {
    use Locale::*;
    let detail = detail.map(str::trim).filter(|d| !d.is_empty());
    let with = |sentence: [&str; 3]| {
        let [en, nb, zh] = sentence;
        match (locale, detail) {
            (En, Some(d)) => format!("{en}: {d}"),
            (Nb, Some(d)) => format!("{nb}: {d}"),
            (ZhHans, Some(d)) => format!("{zh}：{d}"),
            (En, None) => format!("{en}."),
            (Nb, None) => format!("{nb}."),
            (ZhHans, None) => format!("{zh}。"),
        }
    };
    let pick = |sentence: [&str; 3]| {
        let [en, nb, zh] = sentence;
        match locale {
            En => en.to_string(),
            Nb => nb.to_string(),
            ZhHans => zh.to_string(),
        }
    };
    let permissions = SettingsPath::Permissions.get(locale);
    let (text, settings) = match code {
        "mic_failed" => (with(["The microphone couldn't start", "Mikrofonen kunne ikke starte", "麦克风无法启动"]), false),
        "mic_resume_failed" => (
            with([
                "The microphone couldn't start again after the pause",
                "Mikrofonen kunne ikke starte igjen etter pausen",
                "暂停后麦克风无法重新启动",
            ]),
            false,
        ),
        "mic_restart_failed" => (
            with([
                "The microphone stopped when the audio device changed and couldn't start again",
                "Mikrofonen stoppet da lydenheten ble byttet, og kunne ikke starte igjen",
                "音频设备更换后麦克风停止，且无法重新启动",
            ]),
            false,
        ),
        "mic_not_resumed" => (
            pick([
                "The audio device changed and the new microphone can't be used, so your microphone is no longer recorded.",
                "Lydenheten ble byttet, og den nye mikrofonen kan ikke brukes, så mikrofonen din tas ikke lenger opp.",
                "音频设备已更换，但新麦克风无法使用，因此不再录制你的麦克风。",
            ]),
            false,
        ),
        "mic_format_invalid" => (
            match locale {
                En => format!("Humla can't hear the microphone. Check that Humla may use it in {permissions}."),
                Nb => format!("Humla får ikke lyd fra mikrofonen. Sjekk at Humla har tilgang til den i {permissions}."),
                ZhHans => format!("Humla 听不到麦克风。请在{permissions}中确认 Humla 可以使用麦克风。"),
            },
            true,
        ),
        "system_audio_not_allowed" => (
            match locale {
                En => format!("System audio isn't allowed, so only your microphone is being recorded. Allow it in {permissions}."),
                Nb => format!("Systemlyd er ikke tillatt, så bare mikrofonen din blir tatt opp. Tillat det i {permissions}."),
                ZhHans => format!("未允许录制系统音频，因此只录制你的麦克风。请在{permissions}中允许。"),
            },
            true,
        ),
        "system_audio_failed" => (with(["System audio couldn't be recorded", "Systemlyden kunne ikke tas opp", "无法录制系统音频"]), false),
        "system_audio_rebuild_failed" => (
            with([
                "System audio couldn't be recorded again after the audio output changed",
                "Systemlyden kunne ikke tas opp igjen etter at lydutgangen ble byttet",
                "音频输出更换后无法再次录制系统音频",
            ]),
            false,
        ),
        "screen_capture_failed" => (
            with(["Recording system audio couldn't start", "Opptaket av systemlyd kunne ikke starte", "系统音频录制无法启动"]),
            false,
        ),
        "screen_capture_stopped" => (
            with(["Recording system audio stopped", "Opptaket av systemlyd stoppet", "系统音频录制已停止"]),
            false,
        ),
        "no_display" => (
            pick([
                "System audio can't be recorded without a display.",
                "Systemlyd kan ikke tas opp uten en skjerm.",
                "没有显示器，无法录制系统音频。",
            ]),
            false,
        ),
        "chunk_write_failed" => (
            with([
                "Part of the recording couldn't be saved for transcription",
                "En del av opptaket kunne ikke lagres for transkripsjon",
                "部分录音无法保存以供转录",
            ]),
            false,
        ),
        "recording_write_failed" => (
            with(["The recording couldn't be saved to disk", "Opptaket kunne ikke lagres på disken", "录音无法保存到磁盘"]),
            false,
        ),
        "import_open_failed" => (
            match file.map(str::trim).filter(|f| !f.is_empty()) {
                Some(f) => {
                    let zh = format!("无法打开{}", zh_lead(f));
                    with([&format!("{f} couldn't be opened"), &format!("{f} kunne ikke åpnes"), &zh])
                }
                None => with(["The audio file couldn't be opened", "Lydfilen kunne ikke åpnes", "无法打开音频文件"]),
            },
            false,
        ),
        "import_format_unsupported" => (
            with([
                "This audio file's format can't be imported",
                "Formatet til denne lydfilen kan ikke importeres",
                "无法导入此音频文件的格式",
            ]),
            false,
        ),
        "import_read_failed" => (
            with(["The audio file couldn't be read to the end", "Lydfilen kunne ikke leses helt", "无法完整读取音频文件"]),
            false,
        ),
        "import_convert_failed" => (
            with(["The audio file couldn't be converted", "Lydfilen kunne ikke konverteres", "无法转换音频文件"]),
            false,
        ),
        _ => return None,
    };
    Some(SidecarErrorText { text, settings })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    const LOCALES: [Locale; 3] = [Locale::En, Locale::Nb, Locale::ZhHans];

    /// Every code the capture sidecar's Swift source passes to `emitError`.
    fn swift_codes() -> Vec<String> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../audio-capture/Sources/audio-capture");
        let mut codes = Vec::new();
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|e| e == "swift") {
                let source = std::fs::read_to_string(&path).unwrap();
                for (at, _) in source.match_indices("emitError(\"") {
                    let rest = &source[at + "emitError(\"".len()..];
                    codes.push(rest[..rest.find('"').unwrap()].to_string());
                }
            }
        }
        codes
    }

    #[test]
    fn every_code_the_sidecar_sends_has_a_sentence() {
        let codes = swift_codes();
        assert!(codes.len() >= 17, "found only {codes:?}");
        for code in &codes {
            assert!(!code.contains(' '), "{code:?} is a message, not a code");
            for locale in LOCALES {
                let rendered = sidecar_error(locale, code, Some("x"), Some("a.m4a"));
                assert!(rendered.is_some(), "no {locale:?} sentence for {code:?}");
            }
        }
    }

    #[test]
    fn an_unknown_code_is_left_to_the_events_own_message() {
        assert_eq!(sidecar_error(Locale::Nb, "something_new", Some("x"), None), None);
        assert_eq!(sidecar_error(Locale::En, "", None, None), None);
    }

    #[test]
    fn the_detail_is_spliced_in_unchanged() {
        let detail = "The operation couldn’t be completed. (OSStatus error -10868.)";
        for locale in LOCALES {
            let rendered = sidecar_error(locale, "mic_failed", Some(detail), None).unwrap();
            assert!(rendered.text.ends_with(detail), "{locale:?}: {}", rendered.text);
        }
        assert_eq!(
            sidecar_error(Locale::En, "mic_failed", Some(detail), None).unwrap().text,
            format!("The microphone couldn't start: {detail}")
        );
    }

    #[test]
    fn a_missing_detail_ends_the_sentence() {
        assert_eq!(
            sidecar_error(Locale::En, "import_convert_failed", None, None).unwrap().text,
            "The audio file couldn't be converted."
        );
        assert_eq!(sidecar_error(Locale::ZhHans, "import_convert_failed", Some(" "), None).unwrap().text, "无法转换音频文件。");
    }

    #[test]
    fn the_file_name_is_spliced_in_unchanged() {
        let rendered = sidecar_error(Locale::En, "import_open_failed", Some("bad header"), Some("Møte 3.m4a")).unwrap();
        assert_eq!(rendered.text, "Møte 3.m4a couldn't be opened: bad header");
        let rendered = sidecar_error(Locale::ZhHans, "import_open_failed", Some("x"), Some("Møte.m4a")).unwrap();
        assert_eq!(rendered.text, "无法打开 Møte.m4a：x");
    }

    #[test]
    fn only_a_permission_points_to_settings() {
        for code in swift_codes() {
            let rendered = sidecar_error(Locale::En, &code, None, None).unwrap();
            let permissions = matches!(code.as_str(), "system_audio_not_allowed" | "mic_format_invalid");
            assert_eq!(rendered.settings, permissions, "{code}");
            assert_eq!(rendered.text.contains("Settings"), permissions, "{code}");
        }
    }
}
