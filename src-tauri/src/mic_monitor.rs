//! Meeting detection (#83): supervises `audio-capture monitor`, which reports
//! when a meeting app starts or stops using the microphone.

use std::process::Stdio;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Deserialize;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};

use crate::auto_detect::{self, Origin};
use crate::{commands, db, AppState};

/// Default on: unset reads as on.
const SETTING: &str = "auto_detect_meetings";
const DEVELOPER_MODE: &str = "developer_mode";

/// The settings whose change restarts the monitor.
pub(crate) fn watches(key: &str) -> bool {
    key == SETTING || key == DEVELOPER_MODE
}

pub(crate) fn supported() -> bool {
    cfg!(target_os = "macos") && os_qualifies(macos_version().as_deref())
}

#[cfg(target_os = "macos")]
fn macos_version() -> Option<String> {
    let mut buf = [0u8; 64];
    let mut len = buf.len();
    let rc = unsafe {
        libc::sysctlbyname(
            c"kern.osproductversion".as_ptr(),
            buf.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc != 0 {
        return None;
    }
    let version = std::str::from_utf8(&buf[..len.min(buf.len())]).ok()?;
    Some(version.trim_end_matches('\0').to_string())
}

#[cfg(not(target_os = "macos"))]
fn macos_version() -> Option<String> {
    None
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Config {
    report_unknown: bool,
}

fn wanted(conn: &rusqlite::Connection) -> Option<Config> {
    let setting = |key| db::get_setting(conn, key).ok().flatten();
    if setting(SETTING).as_deref() == Some("false") || !supported() {
        return None;
    }
    Some(Config {
        report_unknown: setting(DEVELOPER_MODE).as_deref() == Some("true"),
    })
}

/// The running monitor. A new generation retires the previous one's task.
#[derive(Default)]
pub(crate) struct Monitor(Mutex<Supervisor>);

#[derive(Default)]
struct Supervisor {
    generation: u64,
    config: Option<Config>,
    pid: Option<u32>,
}

impl Supervisor {
    fn retire(&mut self) {
        self.generation += 1;
        self.config = None;
        if let Some(pid) = self.pid.take() {
            unsafe {
                libc::kill(pid as i32, libc::SIGTERM);
            }
        }
    }
}

pub(crate) fn install(app: &AppHandle) {
    app.manage(Monitor::default());
    refresh(app);
}

/// Start, stop or restart the monitor to match the settings. Applies live.
pub(crate) fn refresh(app: &AppHandle) {
    let wanted = wanted(&app.state::<AppState>().db.lock());
    let Some(monitor) = app.try_state::<Monitor>() else { return };
    let mut supervisor = monitor.0.lock();
    if supervisor.config == wanted {
        return;
    }
    supervisor.retire();
    if let Some(config) = wanted {
        supervisor.config = Some(config);
        tauri::async_runtime::spawn(supervise(app.clone(), config, supervisor.generation));
    }
}

/// On quit: the app `_exit`s, which drops no child.
pub(crate) fn shutdown(app: &AppHandle) {
    if let Some(monitor) = app.try_state::<Monitor>() {
        monitor.0.lock().retire();
    }
}

fn is_current(app: &AppHandle, generation: u64) -> bool {
    app.state::<Monitor>().0.lock().generation == generation
}

async fn supervise(app: AppHandle, config: Config, generation: u64) {
    let mut backoff = Backoff::default();
    loop {
        let started = Instant::now();
        match run_once(&app, config, generation).await {
            Ok(Exit::Unsupported) => {
                eprintln!("[mic-monitor] this macOS can't name the app using the microphone; not restarting");
                return;
            }
            Ok(Exit::Ended) => {}
            Err(e) => eprintln!("[mic-monitor] {e}"),
        }
        if !is_current(&app, generation) {
            return;
        }
        let delay = backoff.after_run(started.elapsed());
        eprintln!("[mic-monitor] exited; restarting in {}s", delay.as_secs());
        tokio::time::sleep(delay).await;
        if !is_current(&app, generation) {
            return;
        }
    }
}

enum Exit {
    Ended,
    Unsupported,
}

async fn run_once(app: &AppHandle, config: Config, generation: u64) -> Result<Exit, String> {
    let mut cmd = tokio::process::Command::new(commands::sidecar_path(app)?);
    cmd.arg("monitor");
    if config.report_unknown {
        cmd.arg("--report-unknown");
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| format!("spawn: {e}"))?;
    let pid = child.id();
    {
        let monitor = app.state::<Monitor>();
        let mut supervisor = monitor.0.lock();
        if supervisor.generation != generation {
            return Ok(Exit::Ended);
        }
        supervisor.pid = pid;
    }
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let mut lines = BufReader::new(stdout).lines();
    let mut exit = Exit::Ended;
    while let Ok(Some(line)) = lines.next_line().await {
        match serde_json::from_str::<Event>(&line) {
            Ok(Event::Start { origin, already }) => auto_detect::started(app, origin, already),
            Ok(Event::Stop(origin)) => auto_detect::stopped(app, &origin),
            Ok(Event::Unknown { app_id, app_name }) => {
                let name = app_name.map(|n| format!(" ({n})")).unwrap_or_default();
                eprintln!("[mic-monitor] not on the meeting list: {app_id}{name}");
            }
            Ok(Event::Unsupported) => exit = Exit::Unsupported,
            Err(e) => eprintln!("[mic-monitor] unreadable line: {e}"),
        }
    }
    auto_detect::monitor_ended(app);
    // The pid goes before the child is reaped, so `retire` never signals a
    // reused one. Stdout can fail while the sidecar still runs: kill it.
    {
        let monitor = app.state::<Monitor>();
        let mut supervisor = monitor.0.lock();
        if supervisor.generation == generation && supervisor.pid == pid {
            supervisor.pid = None;
        }
    }
    let _ = child.start_kill();
    let _ = child.wait().await;
    Ok(exit)
}

#[derive(Debug, Deserialize)]
#[serde(tag = "event", rename_all = "lowercase")]
enum Event {
    Start {
        #[serde(flatten)]
        origin: Origin,
        /// The app was on the microphone when the monitor first looked.
        #[serde(default)]
        already: bool,
    },
    Stop(Origin),
    /// Off the allowlist, with `--report-unknown` only.
    Unknown { app_id: String, app_name: Option<String> },
    Unsupported,
}

struct Backoff {
    next: Duration,
}

impl Backoff {
    const BASE: Duration = Duration::from_secs(1);
    const CAP: Duration = Duration::from_secs(30);
    const HEALTHY: Duration = Duration::from_secs(30);

    fn after_run(&mut self, ran_for: Duration) -> Duration {
        if ran_for >= Self::HEALTHY {
            self.next = Self::BASE;
        }
        let delay = self.next;
        self.next = (self.next * 2).min(Self::CAP);
        delay
    }
}

impl Default for Backoff {
    fn default() -> Self {
        Self { next: Self::BASE }
    }
}

/// Whether a macOS version can run the monitor: 14 and later, where Core Audio
/// names the process using the microphone. A version that can't be read counts
/// as new enough: the feature is on by default, and a parse hiccup must not
/// switch it off for a real user.
fn os_qualifies(version: Option<&str>) -> bool {
    let major = version.and_then(|v| v.split('.').next()?.trim().parse::<u32>().ok());
    major.is_none_or(|m| m >= 14)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_start_says_whether_the_app_had_the_microphone_already() {
        let read = |already: &str| {
            let line = format!(
                r#"{{"event":"start","app_id":"us.zoom.xos","app_name":"Zoom","pid":100,"ts":1815393600.5{already}}}"#
            );
            match serde_json::from_str::<Event>(&line) {
                Ok(Event::Start { origin, already }) => (origin.pid, already),
                other => panic!("{other:?}"),
            }
        };
        assert_eq!(read(r#","already":true"#), (100, true));
        assert_eq!(read(r#","already":false"#), (100, false));
        assert_eq!(read(""), (100, false));
    }

    #[test]
    fn the_monitor_runs_from_macos_14() {
        assert!(!os_qualifies(Some("13.6.1")));
        assert!(!os_qualifies(Some("13")));
        assert!(os_qualifies(Some("14.0")));
        assert!(os_qualifies(Some("15.4.1")));
        assert!(os_qualifies(Some("26.1")));
    }

    #[test]
    fn a_version_that_cannot_be_read_counts_as_new_enough() {
        assert!(os_qualifies(None));
        assert!(os_qualifies(Some("")));
        assert!(os_qualifies(Some("unknown")));
        assert!(os_qualifies(Some(".4")));
    }
}
