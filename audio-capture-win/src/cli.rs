//! Command line and stdin control commands.

use std::path::PathBuf;

#[derive(Debug, PartialEq, Eq)]
pub enum Mode {
    Status,
    RequestMicrophone,
    RequestScreen,
    RequestSystemAudio,
    /// `--import <file>`: decode, replay through the mic writers, exit.
    Import { file: PathBuf, out: PathBuf },
    /// `live_echo`: off with `--no-live-echo`.
    Capture { out: PathBuf, sys: SysSource, keep_awake: bool, live_echo: bool },
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum SysSource {
    /// `tap` and `sck` both mean WASAPI loopback of the default output.
    Loopback,
    None,
}

fn value_of(args: &[String], flag: &str) -> Option<String> {
    let i = args.iter().position(|a| a == flag)?;
    args.get(i + 1).cloned()
}

/// `args` without the program name.
pub fn parse(args: &[String]) -> Mode {
    match args.first().map(String::as_str) {
        Some("status") => return Mode::Status,
        Some("request-microphone") => return Mode::RequestMicrophone,
        Some("request-screen") => return Mode::RequestScreen,
        Some("request-system-audio") => return Mode::RequestSystemAudio,
        _ => {}
    }
    let out = value_of(args, "--out").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    if let Some(file) = value_of(args, "--import") {
        return Mode::Import { file: PathBuf::from(file), out };
    }
    let sys = match value_of(args, "--sys-source").as_deref() {
        Some("none") => SysSource::None,
        _ => SysSource::Loopback,
    };
    Mode::Capture {
        out,
        sys,
        keep_awake: args.iter().any(|a| a == "--keep-awake"),
        live_echo: !args.iter().any(|a| a == "--no-live-echo"),
    }
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Command {
    Pause,
    Resume,
    Stop,
}

/// One stdin line; anything unknown is ignored.
pub fn parse_command(line: &str) -> Option<Command> {
    match line.trim().to_ascii_lowercase().as_str() {
        "pause" => Some(Command::Pause),
        "resume" => Some(Command::Resume),
        "stop" => Some(Command::Stop),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(s: &[&str]) -> Vec<String> {
        s.iter().map(|a| a.to_string()).collect()
    }

    #[test]
    fn subcommands() {
        assert_eq!(parse(&args(&["status"])), Mode::Status);
        assert_eq!(parse(&args(&["request-microphone"])), Mode::RequestMicrophone);
        assert_eq!(parse(&args(&["request-screen"])), Mode::RequestScreen);
        assert_eq!(parse(&args(&["request-system-audio"])), Mode::RequestSystemAudio);
    }

    #[test]
    fn capture_flags_as_the_app_passes_them() {
        assert_eq!(
            parse(&args(&["--out", "C:\\t\\x", "--sys-source", "tap", "--keep-awake"])),
            Mode::Capture { out: "C:\\t\\x".into(), sys: SysSource::Loopback, keep_awake: true, live_echo: true }
        );
        assert_eq!(
            parse(&args(&["--out", "o", "--sys-source", "sck"])),
            Mode::Capture { out: "o".into(), sys: SysSource::Loopback, keep_awake: false, live_echo: true }
        );
        assert_eq!(
            parse(&args(&["--out", "o", "--sys-source", "none"])),
            Mode::Capture { out: "o".into(), sys: SysSource::None, keep_awake: false, live_echo: true }
        );
    }

    #[test]
    fn no_live_echo_as_the_swift_sidecar_takes_it() {
        assert_eq!(
            parse(&args(&["--out", "o", "--sys-source", "tap", "--no-live-echo"])),
            Mode::Capture { out: "o".into(), sys: SysSource::Loopback, keep_awake: false, live_echo: false }
        );
    }

    #[test]
    fn import_and_replay() {
        assert_eq!(
            parse(&args(&["--import", "a.m4a", "--out", "o"])),
            Mode::Import { file: "a.m4a".into(), out: "o".into() }
        );
    }

    #[test]
    fn control_lines() {
        assert_eq!(parse_command("pause\n"), Some(Command::Pause));
        assert_eq!(parse_command("resume\r\n"), Some(Command::Resume));
        assert_eq!(parse_command(" STOP "), Some(Command::Stop));
        assert_eq!(parse_command("quit"), None);
        assert_eq!(parse_command(""), None);
    }
}
