use crate::interface_language::Locale;
use super::SettingsPath;
use crate::interface_language::spacing::{zh, zh_lead};

pub fn recording_not_transcribed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("This recording couldn't be transcribed: {e}"),
        Locale::Nb => format!("Dette opptaket kunne ikke transkriberes: {e}"),
        Locale::ZhHans => format!("无法转录此录音：{e}"),
    }
}

pub fn transcription_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Transcription failed: {e}"),
        Locale::Nb => format!("Transkripsjonen mislyktes: {e}"),
        Locale::ZhHans => format!("转录失败：{e}"),
    }
}

pub fn speakers_failed_transcript_saved(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Speakers couldn't be told apart (the transcript is saved): {e}"),
        Locale::Nb => format!("Talerne kunne ikke skilles fra hverandre (transkripsjonen er lagret): {e}"),
        Locale::ZhHans => format!("无法区分说话人（转录已保存）：{e}"),
    }
}

pub fn speakers_failed_one_speaker(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Speakers couldn't be told apart ({e}). All speech is under \"Speaker 1\"."),
        Locale::Nb => format!("Talerne kunne ikke skilles fra hverandre ({e}). All tale står under «Speaker 1»."),
        Locale::ZhHans => format!("无法区分说话人（{e}）。所有发言都归在“Speaker 1”下。"),
    }
}

pub fn remote_speakers_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Speakers on the far side couldn't be told apart ({e}), so their speech is under one speaker."),
        Locale::Nb => format!("Talerne på den andre siden kunne ikke skilles fra hverandre ({e}), så talen deres står under én taler."),
        Locale::ZhHans => format!("无法区分对方的说话人（{e}），因此他们的发言都归在同一个说话人下。"),
    }
}

pub fn unification_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Matching speakers across recordings failed: {e}"),
        Locale::Nb => format!("Kunne ikke matche talerne på tvers av opptakene: {e}"),
        Locale::ZhHans => format!("跨录音匹配说话人失败：{e}"),
    }
}

pub fn someone_else_is_recording(locale: Locale, who: &str) -> String {
    match locale {
        Locale::En => format!("{who} is recording this note. Only one person can record a shared note at a time."),
        Locale::Nb => format!("{who} tar opp dette notatet. Bare én person kan ta opp et delt notat om gangen."),
        Locale::ZhHans => format!("{}正在录制此笔记。共享笔记同一时间只能由一个人录制。", zh(who).trim_start()),
    }
}

pub fn take_produced_no_text(locale: Locale, index: u32) -> String {
    match locale {
        Locale::En => format!("Recording {index} produced no text. Its audio is still saved — try again."),
        Locale::Nb => format!("Opptak {index} ga ingen tekst. Lyden er fortsatt lagret – prøv igjen."),
        Locale::ZhHans => format!("录音片段 {index} 没有生成任何文字。其音频仍已保存，请重试。"),
    }
}

pub fn take_failed(locale: Locale, index: u32, e: &str) -> String {
    match locale {
        Locale::En => format!("Recording {index} failed to transcribe: {e}"),
        Locale::Nb => format!("Opptak {index} kunne ikke transkriberes: {e}"),
        Locale::ZhHans => format!("录音片段 {index} 转录失败：{e}"),
    }
}

pub fn file_not_found(locale: Locale, path: &str) -> String {
    match locale {
        Locale::En => format!("File not found: {path}"),
        Locale::Nb => format!("Fant ikke filen: {path}"),
        Locale::ZhHans => format!("找不到文件：{path}"),
    }
}

pub fn model_download_failed(locale: Locale, reason: &str) -> String {
    match locale {
        Locale::En => format!("The download didn’t finish: {reason}"),
        Locale::Nb => format!("Nedlastingen ble ikke fullført: {reason}"),
        Locale::ZhHans => format!("下载未完成：{reason}"),
    }
}

pub fn model_prepare_failed(locale: Locale, reason: &str) -> String {
    match locale {
        Locale::En => format!("Preparing the model for this Mac failed: {reason}"),
        Locale::Nb => format!("Klargjøringen av modellen for denne Macen mislyktes: {reason}"),
        Locale::ZhHans => format!("为这台 Mac 准备模型失败：{reason}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_raw_error_is_spliced_in_unchanged() {
        let e = "HTTP 500 from api.example.com";
        assert_eq!(transcription_failed(Locale::Nb, e), format!("Transkripsjonen mislyktes: {e}"));
        assert_eq!(transcription_failed(Locale::ZhHans, e), format!("转录失败：{e}"));
    }
}

/// One diarization engine failed and the other stood in; `rechecking` when the
/// failed one is being checked again in the background.
pub fn diarize_fell_back(locale: Locale, failed: &str, used: &str, reason: &str, rechecking: bool) -> String {
    let mut out = match locale {
        Locale::En => format!(
            "{failed} failed on this Mac ({reason}), so speakers were identified with {used} instead, and will be until Humla restarts."
        ),
        Locale::Nb => format!(
            "{failed} feilet på denne Mac-en ({reason}), så talerne ble gjenkjent med {used} i stedet, og blir det til Humla starter på nytt."
        ),
        Locale::ZhHans => format!(
            "{}在这台 Mac 上运行失败（{reason}），因此改用{}识别说话人，直到 Humla 重新启动。",
            zh(failed).trim_start(),
            zh(used)
        ),
    };
    if rechecking {
        let again = match locale {
            Locale::En => format!(" Humla is checking {failed} again in the background."),
            Locale::Nb => format!(" Humla sjekker {failed} på nytt i bakgrunnen."),
            Locale::ZhHans => format!("Humla 正在后台重新检查{}。", zh_lead(failed)),
        };
        out.push_str(&again);
    }
    out
}

/// A background re-check of a failed diarization engine failed too.
pub fn diarize_recheck_failed(locale: Locale, engine: &str, other: &str, reason: &str) -> String {
    let path = SettingsPath::SpeakerLabels.get(locale);
    match locale {
        Locale::En => format!(
            "{engine} can't run on this Mac right now ({reason}). Speakers are identified with {other} until you prepare it again in {path}."
        ),
        Locale::Nb => format!(
            "{engine} kan ikke kjøre på denne Mac-en nå ({reason}). Talerne gjenkjennes med {other} til du klargjør den på nytt i {path}."
        ),
        Locale::ZhHans => format!(
            "{}目前无法在这台 Mac 上运行（{reason}）。在你于{path}中重新准备它之前，将使用{}识别说话人。",
            zh(engine).trim_start(),
            zh(other)
        ),
    }
}
