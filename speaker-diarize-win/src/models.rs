use crate::output::{self, Status};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// One model file, fetched from sherpa-onnx's GitHub releases and checked
/// against the SHA-256 recorded here before it is used.
pub struct ModelFile {
    /// The file's name in the models directory.
    pub name: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub size: u64,
    /// The member to extract when the download is a `.tar.bz2`.
    pub archive_member: Option<&'static str>,
}

pub const SEGMENTATION: ModelFile = ModelFile {
    name: "pyannote-segmentation-3-0.onnx",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2",
    sha256: "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488",
    size: 6_958_444,
    archive_member: Some("sherpa-onnx-pyannote-segmentation-3-0/model.onnx"),
};

/// WeSpeaker ResNet34-LM, the embedding model pyannote's community-1 uses.
pub const EMBEDDING: ModelFile = ModelFile {
    name: "wespeaker_en_voxceleb_resnet34_LM.onnx",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx",
    sha256: "e9848563da86f263117134dfd7ad63c92355b37de492b55e325400c9d9c39012",
    size: 26_530_550,
    archive_member: None,
};

pub const COMMUNITY1_FILES: [&ModelFile; 2] = [&SEGMENTATION, &EMBEDDING];

/// `HUMLA_DIARIZE_MODELS_DIR` when set; otherwise `speaker-diarize` under the
/// app's local data directory (`%LOCALAPPDATA%\no.humla.app` on Windows).
pub fn models_root() -> PathBuf {
    if let Some(dir) = std::env::var_os("HUMLA_DIARIZE_MODELS_DIR").filter(|d| !d.is_empty()) {
        return PathBuf::from(dir);
    }
    local_data_dir().join("no.humla.app").join("speaker-diarize")
}

fn local_data_dir() -> PathBuf {
    let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(windows) {
        if let Some(d) = env("LOCALAPPDATA") {
            return d;
        }
    }
    let home = env("HOME").or_else(|| env("USERPROFILE")).unwrap_or_else(|| PathBuf::from("."));
    if cfg!(target_os = "macos") {
        return home.join("Library").join("Application Support");
    }
    if cfg!(windows) {
        return home.join("AppData").join("Local");
    }
    env("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local").join("share"))
}

pub fn community1_dir(root: &Path) -> PathBuf {
    root.join("community1")
}

pub fn community1_present(dir: &Path) -> bool {
    COMMUNITY1_FILES.iter().all(|f| dir.join(f.name).is_file())
}

pub fn status(dir: &Path) -> Status {
    if !dir.is_dir() {
        return Status::missing();
    }
    Status {
        downloaded: community1_present(dir),
        needs_warm_up: false,
        warm_up_error: None,
        path: Some(dir.to_string_lossy().into_owned()),
        size_bytes: Some(dir_size(dir)),
    }
}

fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

pub fn delete(dir: &Path) -> io::Result<()> {
    match fs::remove_dir_all(dir) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Which step a download failed at, as the app words it.
#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    Download,
    Prepare,
}

impl Step {
    pub fn as_str(&self) -> &'static str {
        match self {
            Step::Download => "download",
            Step::Prepare => "prepare",
        }
    }
}

/// Fetches whatever is missing, streaming `progress` lines over the bytes still
/// to fetch. A file reaches its final name only once complete and verified.
pub fn download(dir: &Path) -> Result<(), (Step, String)> {
    let fetch = |e: String| (Step::Download, e);
    fs::create_dir_all(dir).map_err(|e| fetch(format!("create {}: {e}", dir.display())))?;
    let missing: Vec<&ModelFile> =
        COMMUNITY1_FILES.iter().copied().filter(|f| !dir.join(f.name).is_file()).collect();
    let total: u64 = missing.iter().map(|f| f.size).sum();
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(30))
        .timeout_read(Duration::from_secs(60))
        .build();

    output::line(&output::progress(0.0, "downloading"));
    let mut done_bytes = 0u64;
    let mut last_reported = 0.0f64;
    for file in missing {
        let part = dir.join(format!("{}.part", file.name));
        let mut report = |n: u64| {
            let fraction = if total == 0 { 1.0 } else { ((done_bytes + n) as f64 / total as f64).min(1.0) };
            if fraction - last_reported >= 0.01 {
                last_reported = fraction;
                output::line(&output::progress(fraction, "downloading"));
            }
        };
        fetch_verified(&agent, file, &part, &mut report).map_err(fetch)?;
        done_bytes += file.size;

        let target = dir.join(file.name);
        let placed = match file.archive_member {
            None => fs::rename(&part, &target).map_err(|e| format!("move {}: {e}", target.display())),
            Some(member) => extract_member(&part, member, &target),
        };
        let _ = fs::remove_file(&part);
        placed.map_err(|e| (Step::Prepare, e))?;
    }
    output::line(&output::progress(1.0, "downloading"));
    Ok(())
}

fn fetch_verified(
    agent: &ureq::Agent,
    file: &ModelFile,
    part: &Path,
    report: &mut dyn FnMut(u64),
) -> Result<(), String> {
    let response = agent.get(file.url).call().map_err(|e| format!("{}: {e}", file.url))?;
    let mut reader = response.into_reader();
    let mut out = File::create(part).map_err(|e| format!("create {}: {e}", part.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut got = 0u64;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("{}: {e}", file.url))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|e| format!("write {}: {e}", part.display()))?;
        got += n as u64;
        report(got);
    }
    out.sync_all().map_err(|e| format!("write {}: {e}", part.display()))?;
    drop(out);
    let digest = hex(&hasher.finalize());
    if digest != file.sha256 {
        let _ = fs::remove_file(part);
        return Err(format!(
            "{} has SHA-256 {digest}, expected {} ({got} bytes)",
            file.url, file.sha256
        ));
    }
    Ok(())
}

fn extract_member(archive: &Path, member: &str, target: &Path) -> Result<(), String> {
    let f = File::open(archive).map_err(|e| format!("open {}: {e}", archive.display()))?;
    let mut tar = tar::Archive::new(bzip2::read::BzDecoder::new(f));
    let entries = tar.entries().map_err(|e| format!("read {}: {e}", archive.display()))?;
    for entry in entries {
        let mut entry = entry.map_err(|e| format!("read {}: {e}", archive.display()))?;
        let is_member = entry.path().map(|p| p.to_string_lossy() == member).unwrap_or(false);
        if !is_member {
            continue;
        }
        let tmp = target.with_extension("onnx.tmp");
        let mut out = File::create(&tmp).map_err(|e| format!("create {}: {e}", tmp.display()))?;
        io::copy(&mut entry, &mut out).map_err(|e| format!("extract {member}: {e}"))?;
        out.sync_all().map_err(|e| format!("extract {member}: {e}"))?;
        drop(out);
        return fs::rename(&tmp, target).map_err(|e| format!("move {}: {e}", target.display()));
    }
    Err(format!("{member} is not in {}", archive.display()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_of_a_missing_directory_has_no_path() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(status(&community1_dir(root.path())), Status::missing());
    }

    #[test]
    fn status_counts_downloaded_only_with_every_file_present() {
        let root = tempfile::tempdir().unwrap();
        let dir = community1_dir(root.path());
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(SEGMENTATION.name), b"12345").unwrap();
        let partial = status(&dir);
        assert!(!partial.downloaded);
        assert_eq!(partial.size_bytes, Some(5));
        assert_eq!(partial.path.as_deref(), Some(dir.to_str().unwrap()));

        fs::write(dir.join(EMBEDDING.name), b"123").unwrap();
        let full = status(&dir);
        assert!(full.downloaded && !full.needs_warm_up && full.warm_up_error.is_none());
        assert_eq!(full.size_bytes, Some(8));
    }

    #[test]
    fn a_half_fetched_file_does_not_count() {
        let root = tempfile::tempdir().unwrap();
        let dir = community1_dir(root.path());
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(SEGMENTATION.name), b"x").unwrap();
        fs::write(dir.join(format!("{}.part", EMBEDDING.name)), b"x").unwrap();
        assert!(!status(&dir).downloaded);
    }

    #[test]
    fn delete_removes_the_directory_and_tolerates_its_absence() {
        let root = tempfile::tempdir().unwrap();
        let dir = community1_dir(root.path());
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(EMBEDDING.name), b"x").unwrap();
        delete(&dir).unwrap();
        assert!(!dir.exists());
        delete(&dir).unwrap();
    }

    #[test]
    fn every_pinned_file_has_a_full_sha256() {
        for f in COMMUNITY1_FILES {
            assert_eq!(f.sha256.len(), 64, "{}", f.name);
            assert!(f.sha256.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
            assert!(f.url.starts_with("https://github.com/k2-fsa/sherpa-onnx/releases/download/"));
        }
    }
}
