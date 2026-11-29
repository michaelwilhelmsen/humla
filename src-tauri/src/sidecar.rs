//! Starting sidecar processes and steering the audio-capture one, per platform.
//!
//! macOS steers the capture with signals (SIGUSR1 pause, SIGUSR2 resume,
//! SIGTERM stop). Windows has none, so its sidecar reads `pause`, `resume` and
//! `stop` lines on stdin, and treats stdin closing as `stop`.

use std::path::{Path, PathBuf};

/// A command to the live capture sidecar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ctl {
    Pause,
    Resume,
    Stop,
}

impl Ctl {
    #[cfg_attr(not(windows), allow(dead_code))]
    fn line(self) -> &'static [u8] {
        match self {
            Ctl::Pause => b"pause\n",
            Ctl::Resume => b"resume\n",
            Ctl::Stop => b"stop\n",
        }
    }
}

/// Keep a console sidecar from opening a window of its own on Windows.
pub fn no_window(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    #[cfg(not(windows))]
    let _ = cmd;
}

/// A `tokio` command for a sidecar, with [`no_window`] applied.
pub fn command(program: &Path) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    no_window(&mut cmd);
    cmd
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Prepare a capture sidecar's command. On macOS the child gets a session of
/// its own, so TCC judges its microphone and screen grants on the sidecar's
/// own binary rather than on the app that started it. `steered` pipes stdin on
/// Windows for the live capture's control lines.
pub fn prepare_capture(cmd: &mut tokio::process::Command, steered: bool) {
    no_window(cmd);
    #[cfg(unix)]
    unsafe {
        let _ = steered;
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    #[cfg(windows)]
    if steered {
        cmd.stdin(std::process::Stdio::piped());
    }
}

/// The handle a running capture is steered through.
pub struct Control {
    #[cfg(unix)]
    pid: Option<u32>,
    #[cfg(windows)]
    stdin: Option<std::fs::File>,
}

impl Control {
    /// Take the control end out of a child started by [`prepare_capture`].
    pub fn take(child: &mut tokio::process::Child) -> Self {
        #[cfg(unix)]
        {
            Control { pid: child.id() }
        }
        #[cfg(windows)]
        {
            let stdin = child
                .stdin
                .take()
                .and_then(|s| s.into_owned_handle().ok())
                .map(std::fs::File::from);
            Control { stdin }
        }
    }

    pub fn send(&self, ctl: Ctl) -> Result<(), String> {
        #[cfg(unix)]
        {
            let pid = self.pid.ok_or("no pid")? as i32;
            let sig = match ctl {
                Ctl::Pause => libc::SIGUSR1,
                Ctl::Resume => libc::SIGUSR2,
                Ctl::Stop => libc::SIGTERM,
            };
            if unsafe { libc::kill(pid, sig) } != 0 {
                return Err(format!("kill: {}", std::io::Error::last_os_error()));
            }
            Ok(())
        }
        #[cfg(windows)]
        {
            use std::io::Write;
            let mut pipe = self.stdin.as_ref().ok_or("no control pipe")?;
            pipe.write_all(ctl.line())
                .and_then(|_| pipe.flush())
                .map_err(|e| format!("sidecar control: {e}"))
        }
    }
}

/// Ask a capture sidecar that has no [`Control`] left to stop. On Windows its
/// stdin is closed by then, which the sidecar already reads as a stop.
pub fn stop_without_control(child: &tokio::process::Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        unsafe {
            libc::kill(pid as i32, libc::SIGTERM);
        }
    }
    #[cfg(not(unix))]
    let _ = child;
}

/// A bundled sidecar's file name on this platform.
pub fn exe_name(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

/// The target triples a dev build looks for under `binaries/`.
const DEV_TRIPLES: &[&str] = &[
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
    "x86_64-pc-windows-msvc",
    "aarch64-pc-windows-msvc",
    "x86_64-pc-windows-gnu",
];

/// Where a bundled sidecar lives: next to the app's executable once bundled
/// (Tauri strips the triple), or under `binaries/` with the triple in dev.
pub fn find(name: &str) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok();
    let cwd = std::env::current_dir().ok();
    find_in(name, exe.as_deref().and_then(Path::parent), cwd.as_deref())
}

fn find_in(name: &str, exe_dir: Option<&Path>, cwd: Option<&Path>) -> Option<PathBuf> {
    let suffix = std::env::consts::EXE_SUFFIX;
    if let Some(dir) = exe_dir {
        let bare = dir.join(exe_name(name));
        if bare.exists() {
            return Some(bare);
        }
        for triple in DEV_TRIPLES {
            let p = dir.join(format!("{name}-{triple}{suffix}"));
            if p.exists() {
                return Some(p);
            }
        }
    }
    let cwd = cwd?;
    for triple in DEV_TRIPLES {
        for base in [cwd.join("src-tauri/binaries"), cwd.join("binaries")] {
            let p = base.join(format!("{name}-{triple}{suffix}"));
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bundled_sidecar_beats_a_dev_one() {
        let dir = tempfile::tempdir().unwrap();
        let exe_dir = dir.path().join("MacOS");
        std::fs::create_dir_all(&exe_dir).unwrap();
        let bins = dir.path().join("binaries");
        std::fs::create_dir_all(&bins).unwrap();
        let dev = bins.join(format!("audio-capture-{}{}", DEV_TRIPLES[0], std::env::consts::EXE_SUFFIX));
        std::fs::write(&dev, b"").unwrap();
        assert_eq!(find_in("audio-capture", Some(&exe_dir), Some(dir.path())), Some(dev));

        let bundled = exe_dir.join(exe_name("audio-capture"));
        std::fs::write(&bundled, b"").unwrap();
        assert_eq!(find_in("audio-capture", Some(&exe_dir), Some(dir.path())), Some(bundled));
    }

    #[test]
    fn a_missing_sidecar_is_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(find_in("speaker-diarize", Some(dir.path()), Some(dir.path())), None);
    }
}
