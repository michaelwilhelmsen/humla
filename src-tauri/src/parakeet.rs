//! On-device Parakeet TDT through the `speaker-diarize asr-*` subcommands.
//! One `asr-serve` process per model stays up while chunks arrive and is
//! fed one WAV path per line.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use anyhow::{anyhow, Result};
use serde::Deserialize;
use tauri::AppHandle;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

use crate::diarize::{download_event, fluidaudio_models_root, sidecar_error, sidecar_path};
use crate::local_whisper::{Engine, ModelInfo};
use crate::stt::{TranscribeResult, Word};

/// Long enough for a model's first load, which compiles its CoreML bundles.
const LOAD_TIMEOUT: Duration = Duration::from_secs(180);
const ANSWER_TIMEOUT: Duration = Duration::from_secs(120);
/// A process with no request for this long is stopped; the next load is warm.
const IDLE: Duration = Duration::from_secs(120);
/// The tail of a sidecar's stderr kept for its error message.
const STDERR_KEPT: usize = 16 * 1024;

/// The Parakeet model `cfg` transcribes with, or `None` for Whisper and
/// cloud providers.
pub fn configured(cfg: &crate::stt::ProviderConfig) -> Option<&'static ModelInfo> {
    match cfg {
        crate::stt::ProviderConfig::Local(l) => {
            crate::local_whisper::find_model(&l.model_id).filter(|m| m.is_parakeet())
        }
        _ => None,
    }
}

/// Where a Parakeet model lives, or `None` for a Whisper model.
pub fn model_dir(app: &AppHandle, model: &ModelInfo) -> Option<PathBuf> {
    match model.engine {
        Engine::Parakeet { folder, .. } => Some(fluidaudio_models_root(app)?.join(folder)),
        Engine::Whisper { .. } => None,
    }
}

pub fn is_downloaded(app: &AppHandle, model: &ModelInfo) -> bool {
    let (Some(dir), Engine::Parakeet { required, .. }) = (model_dir(app, model), model.engine) else {
        return false;
    };
    required.iter().all(|p| dir.join(p).exists())
}

/// Bytes on disk under a downloaded model's folder.
pub fn size_on_disk(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => size_on_disk(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

/// How a download ended without an error.
#[derive(Debug, PartialEq)]
pub enum Downloaded {
    Done,
    /// `cancel` resolved first: the sidecar is stopped and the model's folder removed.
    Cancelled,
}

/// Download `model`, reporting the fraction done, until `cancel` resolves.
pub async fn download(
    app: &AppHandle,
    model: &ModelInfo,
    progress: impl Fn(f64),
    cancel: impl std::future::Future<Output = ()>,
) -> Result<Downloaded> {
    let mut child = Command::new(sidecar_path(app)?)
        .args(["asr-download", "--model", model.id])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| anyhow!("spawn speaker-diarize asr-download: {e}"))?;
    let stdout = child.stdout.take().ok_or_else(|| anyhow!("no stdout"))?;
    let stderr = drain(child.stderr.take().ok_or_else(|| anyhow!("no stderr"))?);
    let mut lines = BufReader::new(stdout).lines();
    let read = async {
        while let Ok(Some(line)) = lines.next_line().await {
            let Some(v) = download_event(&line) else { continue };
            if v.get("event").and_then(|e| e.as_str()) == Some("progress") {
                progress(v.get("fraction").and_then(|f| f.as_f64()).unwrap_or(0.0));
            }
        }
    };
    let cancelled = tokio::select! {
        biased;
        _ = cancel => true,
        _ = read => false,
    };
    if cancelled {
        let _ = child.kill().await;
        if let Some(dir) = model_dir(app, model) {
            let _ = tokio::fs::remove_dir_all(dir).await;
        }
        return Ok(Downloaded::Cancelled);
    }
    let exit = child.wait().await.map_err(|e| anyhow!("wait: {e}"))?;
    if !exit.success() {
        let stderr = stderr.await.unwrap_or_default();
        eprintln!("speaker-diarize asr-download --model {} failed:\n{stderr}", model.id);
        return Err(anyhow!("{}", sidecar_error(&stderr, exit)));
    }
    Ok(Downloaded::Done)
}

pub async fn delete(app: &AppHandle, model: &ModelInfo) -> Result<()> {
    let out = Command::new(sidecar_path(app)?)
        .args(["asr-delete", "--model", model.id])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| anyhow!("spawn speaker-diarize asr-delete: {e}"))?
        .wait_with_output()
        .await
        .map_err(|e| anyhow!("wait: {e}"))?;
    if !out.status.success() {
        return Err(anyhow!("{}", sidecar_error(&String::from_utf8_lossy(&out.stderr), out.status)));
    }
    Ok(())
}

fn drain(stderr: tokio::process::ChildStderr) -> tauri::async_runtime::JoinHandle<String> {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        let mut buf = String::new();
        while let Ok(Some(line)) = lines.next_line().await {
            buf.push_str(&line);
            buf.push('\n');
            if buf.len() > STDERR_KEPT * 2 {
                let cut = (buf.len() - STDERR_KEPT..buf.len()).find(|&i| buf.is_char_boundary(i)).unwrap_or(0);
                buf.drain(..cut);
            }
        }
        buf
    })
}

/// The `asr-serve` process for the model in use, started on first need.
pub struct Runner {
    serving: tokio::sync::Mutex<Option<Serving>>,
    started: std::sync::atomic::AtomicU64,
}

struct Serving {
    model: &'static str,
    /// Which start this is, so an idle check only ever stops its own process.
    generation: u64,
    // Held so the process is killed when this is dropped.
    child: Child,
    stdin: ChildStdin,
    lines: Lines<BufReader<ChildStdout>>,
    stderr: tauri::async_runtime::JoinHandle<String>,
    next_id: u64,
    last_used: Instant,
}

impl Serving {
    /// Kill the process and log what it wrote to stderr.
    fn fail(self) {
        let Serving { model, child, stderr, .. } = self;
        drop(child);
        tauri::async_runtime::spawn(async move {
            let stderr = stderr.await.unwrap_or_default();
            eprintln!("speaker-diarize asr-serve --model {model} stopped answering:\n{stderr}");
        });
    }
}

impl Runner {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { serving: tokio::sync::Mutex::new(None), started: Default::default() })
    }

    /// Stop the running process, if any.
    pub async fn stop(&self) {
        *self.serving.lock().await = None;
    }

    /// Start `model`'s process now, so the first chunk doesn't wait for it.
    pub async fn prewarm(self: &Arc<Self>, app: &AppHandle, model: &'static ModelInfo) -> Result<()> {
        let mut serving = self.serving.lock().await;
        self.ensure(&mut serving, app, model).await.map(|_| ())
    }

    pub async fn transcribe(
        self: &Arc<Self>,
        app: &AppHandle,
        model: &'static ModelInfo,
        wav: &Path,
        language: &str,
    ) -> Result<TranscribeResult> {
        let mut serving = self.serving.lock().await;
        let s = self.ensure(&mut serving, app, model).await?;
        let id = s.next_id;
        s.next_id += 1;
        let answer = ask(s, id, wav, language).await;
        match answer {
            Ok(r) => {
                s.last_used = Instant::now();
                Ok(r)
            }
            Err(e) => {
                // A process that didn't answer may be wedged; the next chunk starts a fresh one.
                if let Some(s) = serving.take() {
                    s.fail();
                }
                Err(e)
            }
        }
    }

    async fn ensure<'a>(
        self: &Arc<Self>,
        serving: &'a mut Option<Serving>,
        app: &AppHandle,
        model: &'static ModelInfo,
    ) -> Result<&'a mut Serving> {
        if serving.as_ref().is_some_and(|s| s.model != model.id) {
            *serving = None;
        }
        if serving.is_none() {
            let generation = self.started.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            *serving = Some(start(app, model, generation).await?);
            reap_when_idle(Arc::downgrade(self), generation);
        }
        Ok(serving.as_mut().expect("just started"))
    }
}

async fn ask(s: &mut Serving, id: u64, wav: &Path, language: &str) -> Result<TranscribeResult> {
    s.stdin.write_all(request_line(id, wav, language)?.as_bytes()).await?;
    s.stdin.flush().await?;
    tokio::time::timeout(ANSWER_TIMEOUT, async {
        loop {
            match s.lines.next_line().await? {
                Some(line) => {
                    if let Some(answer) = parse_answer(&line, id) {
                        return answer;
                    }
                }
                None => return Err(anyhow!("parakeet: the sidecar exited")),
            }
        }
    })
    .await
    .map_err(|_| anyhow!("parakeet: no answer in {}s", ANSWER_TIMEOUT.as_secs()))?
}

async fn start(app: &AppHandle, model: &'static ModelInfo, generation: u64) -> Result<Serving> {
    let mut child = Command::new(sidecar_path(app)?)
        .args(["asr-serve", "--model", model.id])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| anyhow!("spawn speaker-diarize asr-serve: {e}"))?;
    let stdin = child.stdin.take().ok_or_else(|| anyhow!("no stdin"))?;
    let mut lines = BufReader::new(child.stdout.take().ok_or_else(|| anyhow!("no stdout"))?).lines();
    let stderr = drain(child.stderr.take().ok_or_else(|| anyhow!("no stderr"))?);
    let ready = tokio::time::timeout(LOAD_TIMEOUT, async {
        while let Some(line) = lines.next_line().await? {
            match load_event(&line) {
                Some(Ok(())) => return Ok(()),
                Some(Err(e)) => return Err(e),
                None => {}
            }
        }
        Err(anyhow!("parakeet: the sidecar exited while loading"))
    })
    .await
    .map_err(|_| anyhow!("parakeet: {} didn't load in {}s", model.id, LOAD_TIMEOUT.as_secs()))?;
    if let Err(e) = ready {
        drop(child);
        let stderr = stderr.await.unwrap_or_default();
        eprintln!("speaker-diarize asr-serve --model {} failed:\n{stderr}", model.id);
        return Err(e);
    }
    Ok(Serving { model: model.id, generation, child, stdin, lines, stderr, next_id: 1, last_used: Instant::now() })
}

fn reap_when_idle(runner: Weak<Runner>, generation: u64) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(IDLE / 4).await;
            let Some(runner) = runner.upgrade() else { return };
            let mut serving = runner.serving.lock().await;
            match serving.as_ref() {
                Some(s) if s.generation == generation => {
                    if s.last_used.elapsed() >= IDLE {
                        *serving = None;
                        return;
                    }
                }
                _ => return,
            }
        }
    });
}

/// Whether a line from a loading `asr-serve` says it is ready or failed.
fn load_event(line: &str) -> Option<Result<()>> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    match v.get("event")?.as_str()? {
        "ready" => Some(Ok(())),
        "failed" => Some(Err(anyhow!(
            "parakeet: {}",
            v.get("error").and_then(|e| e.as_str()).unwrap_or("the model didn't load")
        ))),
        _ => None,
    }
}

#[derive(Deserialize)]
struct Answer {
    id: u64,
    #[serde(default)]
    text: String,
    #[serde(default)]
    words: Vec<AnswerWord>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct AnswerWord {
    text: String,
    start_ms: u64,
    end_ms: u64,
}

/// One request line for `asr-serve`.
fn request_line(id: u64, wav: &std::path::Path, language: &str) -> Result<String> {
    let wav = wav.to_str().ok_or_else(|| anyhow!("non-utf8 audio path"))?;
    Ok(serde_json::json!({ "id": id, "wav": wav, "language": language }).to_string() + "\n")
}

/// The transcript in an answer line, or the sidecar's error for request `id`.
/// `None` for a line that answers another request or isn't an answer.
fn parse_answer(line: &str, id: u64) -> Option<Result<TranscribeResult>> {
    let answer: Answer = serde_json::from_str(line).ok()?;
    if answer.id != id {
        return None;
    }
    Some(match answer.error {
        Some(e) => Err(anyhow!("parakeet: {e}")),
        None => Ok(TranscribeResult {
            text: answer.text.trim().to_string(),
            words: answer
                .words
                .into_iter()
                .map(|w| Word { text: w.text, start_ms: w.start_ms, end_ms: w.end_ms })
                .collect(),
            detected_language: None,
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_carries_text_and_word_times() {
        let line = r#"{"id":4,"text":" Hei på deg ","words":[{"text":"Hei","start_ms":80,"end_ms":320},{"text":"på","start_ms":400,"end_ms":480},{"text":"deg","start_ms":480,"end_ms":720}],"ms":31}"#;
        let r = parse_answer(line, 4).unwrap().unwrap();
        assert_eq!(r.text, "Hei på deg");
        assert_eq!(r.words.len(), 3);
        assert_eq!((r.words[2].start_ms, r.words[2].end_ms), (480, 720));
        assert_eq!(r.detected_language, None);
    }

    #[test]
    fn an_error_answer_is_an_error() {
        let r = parse_answer(r#"{"id":2,"error":"could not read audio"}"#, 2).unwrap();
        assert!(r.unwrap_err().to_string().contains("could not read audio"));
    }

    #[test]
    fn another_request_or_a_ready_line_is_not_this_answer() {
        assert!(parse_answer(r#"{"id":3,"text":"x","words":[]}"#, 4).is_none());
        assert!(parse_answer(r#"{"event":"ready","load_ms":230}"#, 4).is_none());
        assert!(parse_answer("not json", 4).is_none());
    }

    #[test]
    fn loading_ends_in_ready_or_failed() {
        assert!(matches!(load_event(r#"{"event":"ready","load_ms":230}"#), Some(Ok(()))));
        let failed = load_event(r#"{"event":"failed","error":"Encoder.mlmodelc missing"}"#).unwrap();
        assert!(failed.unwrap_err().to_string().contains("Encoder.mlmodelc missing"));
        assert!(load_event("FluidAudio: compiling").is_none());
    }

    #[test]
    fn a_request_is_one_json_line() {
        let line = request_line(7, std::path::Path::new("/tmp/a b.wav"), "nn").unwrap();
        assert!(line.ends_with('\n') && line.matches('\n').count() == 1);
        let v: serde_json::Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(v, serde_json::json!({ "id": 7, "wav": "/tmp/a b.wav", "language": "nn" }));
    }
}
