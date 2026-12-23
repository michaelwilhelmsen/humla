//! Every line goes to stdout and is appended to `<out>/probe.log`. The app is
//! launched through `open`, which shows nothing it prints, so the log is what
//! `run.sh` reads back after each run.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static LOG: OnceLock<(PathBuf, &'static str)> = OnceLock::new();

/// Opens `<out>/probe.log` for this run and routes panics into it.
pub fn init(out: &Path, command: &'static str) -> Result<(), String> {
    fs::create_dir_all(out).map_err(|e| format!("can't create {}: {e}", out.display()))?;
    let _ = LOG.set((out.join("probe.log"), command));
    std::panic::set_hook(Box::new(|info| {
        eprintln!("PANIC: {info}");
        line(&format!("PANIC: {info}"));
    }));
    Ok(())
}

/// Prints `msg` and appends it, timestamped, to the log. Safe from any thread.
pub fn line(msg: &str) {
    println!("{msg}");
    let Some((path, command)) = LOG.get() else {
        return;
    };
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        for text in msg.lines() {
            let _ = writeln!(file, "{stamp} [{command}] {text}");
        }
    }
}

/// `path` with the home folder written `~`, so a pasted line doesn't carry
/// the account name.
pub fn shown(path: &Path) -> String {
    shown_from(path, std::env::var_os("HOME").map(PathBuf::from).as_deref())
}

fn shown_from(path: &Path, home: Option<&Path>) -> String {
    match home
        .filter(|h| !h.as_os_str().is_empty())
        .map(|h| path.strip_prefix(h))
    {
        Some(Ok(rest)) => Path::new("~").join(rest).display().to_string(),
        _ => path.display().to_string(),
    }
}

#[macro_export]
macro_rules! say {
    ($($arg:tt)*) => { $crate::logbook::line(&format!($($arg)*)) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_home_folder_is_shown_as_a_tilde() {
        let home = Path::new("/Users/someone");
        assert_eq!(
            shown_from(
                Path::new("/Users/someone/calendar-probe/events.csv"),
                Some(home)
            ),
            "~/calendar-probe/events.csv"
        );
        assert_eq!(
            shown_from(Path::new("/tmp/out/events.csv"), Some(home)),
            "/tmp/out/events.csv"
        );
        assert_eq!(
            shown_from(Path::new("/Users/someone-else/x"), Some(home)),
            "/Users/someone-else/x"
        );
        assert_eq!(shown_from(Path::new("/x"), None), "/x");
    }
}
