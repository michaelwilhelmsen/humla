//! Model lifecycle commands — local transcription models + speaker
//! diarization engine models. Download / status / delete, surfaced to
//! the frontend via `commands::*` (re-exported from the parent module).
//! `local_model_path` is also called by the recording / transcribe paths
//! that stay in the parent module, hence `pub(crate)`.

use super::err;
use crate::diarize;
use crate::interface_language::errors::{self, SettingsPath};
use crate::local_whisper;
use crate::AppState;
use futures_util::StreamExt;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State};

// ---- Speaker diarization model management ---------------------------------

/// Strict, unlike a stored setting: an engine this build doesn't know must not
/// quietly become community-1, or deleting it would delete community-1's model.
fn parse_engine(engine: Option<String>) -> Result<diarize::Engine, String> {
    match engine.as_deref() {
        None => Ok(diarize::Engine::Community1),
        Some(arg) => diarize::Engine::parse(arg).ok_or_else(|| format!("unknown diarize engine {arg:?}")),
    }
}

#[tauri::command]
pub async fn diarize_status(
    app: AppHandle,
    engine: Option<String>,
) -> Result<diarize::ModelStatus, String> {
    diarize::status(&app, parse_engine(engine)?).await.map_err(super::command_err(crate::interface_language::for_app(&app)))
}

#[tauri::command]
pub async fn diarize_download(app: AppHandle, engine: Option<String>) -> Result<(), String> {
    let engine = parse_engine(engine)?;
    diarize::download(&app, engine).await.map_err(super::command_err(crate::interface_language::for_app(&app)))?;
    engine.clear_demotion();
    Ok(())
}

#[tauri::command]
pub async fn diarize_delete(app: AppHandle, engine: Option<String>) -> Result<(), String> {
    diarize::delete(&app, parse_engine(engine)?).await.map_err(super::command_err(crate::interface_language::for_app(&app)))
}

// ---- Local model management ------------------------------------------------

fn local_model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(err)?.join("models");
    Ok(dir)
}

/// Where `info` lives: a Whisper model's file in the app's models folder, a
/// Parakeet model's folder under FluidAudio's.
fn model_location(app: &AppHandle, info: &local_whisper::ModelInfo) -> Result<PathBuf, String> {
    match info.engine {
        local_whisper::Engine::Whisper { filename, .. } => Ok(local_model_dir(app)?.join(filename)),
        local_whisper::Engine::Parakeet { .. } => {
            crate::parakeet::model_dir(app, info).ok_or_else(|| "FluidAudio's models folder is unavailable".to_string())
        }
    }
}

/// The GGML file a Whisper `model_id` loads, or the default model's when the
/// id is unknown, a Parakeet model's, or not on disk. The path is returned
/// even when that file is missing too, so the caller's error can name it.
pub(crate) fn local_model_path(
    app: &AppHandle,
    _language: &str,
    model_id: &str,
) -> Result<PathBuf, String> {
    let dir = local_model_dir(app)?;
    let default = local_whisper::default_model().whisper_file().unwrap_or_default();
    let file = local_whisper::find_model(model_id).and_then(|m| m.whisper_file()).unwrap_or(default);
    let path = dir.join(file);
    if path.exists() {
        return Ok(path);
    }
    Ok(dir.join(default))
}

/// A local model that doesn't support a note's language, and the downloaded
/// one used instead, if any.
pub(crate) struct LanguageFallback {
    pub language: String,
    pub from: &'static local_whisper::ModelInfo,
    pub to: Option<&'static local_whisper::ModelInfo>,
}

/// The provider a note transcribes with in `language`: its override or the
/// default, kept on this Mac where a policy says so (`kept_by`), and a local
/// model that doesn't support the language swapped for a downloaded one that
/// does.
pub(crate) struct NoteProvider {
    pub cfg: crate::stt::ProviderConfig,
    pub kept_by: Option<String>,
    pub fallback: Option<LanguageFallback>,
}

pub(crate) fn note_provider(
    app: &AppHandle,
    state: &AppState,
    cfg: &crate::stt::TranscribeConfig,
    note_id: &str,
    language: &str,
) -> NoteProvider {
    let (resolved, kept_by) = {
        let conn = state.db.lock();
        super::transcription_config::resolve_for_note(&conn, cfg, note_id, language)
    };
    let (cfg, fallback) = for_language(app, resolved, language);
    NoteProvider { cfg, kept_by, fallback }
}

fn for_language(
    app: &AppHandle,
    cfg: crate::stt::ProviderConfig,
    language: &str,
) -> (crate::stt::ProviderConfig, Option<LanguageFallback>) {
    let crate::stt::ProviderConfig::Local(mut local) = cfg else {
        return (cfg, None);
    };
    let Some(from) = local_whisper::find_model(&local.model_id) else {
        return (crate::stt::ProviderConfig::Local(local), None);
    };
    let to = match local_whisper::language_fallback(&local.model_id, language, |m| model_downloaded(app, m)) {
        local_whisper::Fallback::Keep => return (crate::stt::ProviderConfig::Local(local), None),
        local_whisper::Fallback::Use(m) => {
            local.model_id = m.id.to_string();
            Some(m)
        }
        local_whisper::Fallback::NoneDownloaded => None,
    };
    let fallback = LanguageFallback { language: language.to_string(), from, to };
    (crate::stt::ProviderConfig::Local(local), Some(fallback))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelStatus {
    id: String,
    label: String,
    size_bytes_hint: u64,
    /// "multilingual" (every Whisper language) or "language_specific".
    kind: &'static str,
    /// The language codes a "language_specific" model supports; empty for
    /// a multilingual one.
    languages: Vec<String>,
    language_count: usize,
    detects_language: bool,
    engine: &'static str,
    downloaded: bool,
    size_bytes: Option<u64>,
    path: Option<String>,
}

#[tauri::command]
pub fn local_models(app: AppHandle) -> Result<Vec<LocalModelStatus>, String> {
    let mut out = Vec::with_capacity(local_whisper::models().len());
    for info in local_whisper::models() {
        let path = model_location(&app, info).ok();
        let downloaded = model_downloaded(&app, info);
        let size_bytes = match (downloaded, &path) {
            (true, Some(path)) if path.is_dir() => Some(crate::parakeet::size_on_disk(path)),
            (true, Some(path)) => std::fs::metadata(path).ok().map(|m| m.len()),
            _ => None,
        };
        let (kind, languages, language_count) = match info.kind {
            local_whisper::ModelKind::Multilingual => {
                ("multilingual", Vec::new(), local_whisper::WHISPER_LANGUAGE_COUNT)
            }
            local_whisper::ModelKind::LanguageSpecific { languages, .. } => (
                "language_specific",
                languages.iter().map(|l| l.to_string()).collect(),
                languages.len(),
            ),
        };
        out.push(LocalModelStatus {
            id: info.id.to_string(),
            label: info.label.to_string(),
            size_bytes_hint: info.size_bytes_hint,
            kind,
            languages,
            language_count,
            detects_language: info.supports("auto"),
            engine: match info.engine {
                local_whisper::Engine::Whisper { .. } => "whisper",
                local_whisper::Engine::Parakeet { .. } => "parakeet",
            },
            downloaded,
            size_bytes,
            path: path.filter(|_| downloaded).and_then(|p| p.to_str().map(str::to_string)),
        });
    }
    Ok(out)
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    model_id: String,
    received: u64,
    total: Option<u64>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadError {
    model_id: String,
    message: String,
    /// The user stopped it; nothing went wrong.
    cancelled: bool,
}

/// Why a download ended without the model on disk.
#[derive(Debug, PartialEq)]
enum Stop {
    Cancelled,
    Failed(String),
}

impl From<String> for Stop {
    fn from(message: String) -> Self {
        Stop::Failed(message)
    }
}

/// The start that registered a download, and the sender that cancels it.
type Registration = (u64, tokio::sync::watch::Sender<bool>);

/// Local model downloads in flight, by model id.
static IN_FLIGHT: std::sync::LazyLock<parking_lot::Mutex<std::collections::HashMap<String, Registration>>> =
    std::sync::LazyLock::new(Default::default);
static STARTS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// A registered download. Dropping it unregisters it, unless a later start of
/// the same model has taken its place.
struct InFlight {
    model_id: String,
    start: u64,
    cancel: tokio::sync::watch::Receiver<bool>,
}

impl InFlight {
    fn begin(model_id: &str) -> Self {
        let start = STARTS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (tx, cancel) = tokio::sync::watch::channel(false);
        IN_FLIGHT.lock().insert(model_id.to_string(), (start, tx));
        Self { model_id: model_id.to_string(), start, cancel }
    }

    /// Resolves once the download is cancelled; never otherwise.
    async fn cancelled(&mut self) {
        if self.cancel.wait_for(|c| *c).await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        let mut map = IN_FLIGHT.lock();
        if map.get(&self.model_id).is_some_and(|(start, _)| *start == self.start) {
            map.remove(&self.model_id);
        }
    }
}

/// Cancels `model_id`'s download; false when none is in flight.
fn cancel_download(model_id: &str) -> bool {
    match IN_FLIGHT.lock().get(model_id) {
        Some((_, tx)) => {
            let _ = tx.send(true);
            true
        }
        None => false,
    }
}

#[tauri::command]
pub async fn local_model_download(app: AppHandle, model_id: String) -> Result<(), String> {
    let mut in_flight = InFlight::begin(&model_id);
    let r = local_model_download_inner(&app, &model_id, &mut in_flight).await;
    // The outcome must reach the UI as an event, not only as this command's
    // result: the invoke promise that started the download may belong to a
    // page that has since unmounted.
    match r {
        Ok(()) => Ok(()),
        Err(stop) => {
            let (message, cancelled) = match stop {
                Stop::Cancelled => ("download cancelled".to_string(), true),
                Stop::Failed(message) => (message, false),
            };
            let _ = app.emit("local_model_download_error", DownloadError {
                model_id: model_id.clone(),
                message: message.clone(),
                cancelled,
            });
            Err(message)
        }
    }
}

/// Stops `model_id`'s download and removes what it wrote. The download reports
/// the end itself, as a `local_model_download_error` marked `cancelled`.
#[tauri::command]
pub fn local_model_cancel(model_id: String) -> bool {
    cancel_download(&model_id)
}

async fn local_model_download_inner(app: &AppHandle, model_id: &str, in_flight: &mut InFlight) -> Result<(), Stop> {
    let info = local_whisper::find_model(model_id)
        .ok_or_else(|| format!("unknown model id: {model_id}"))?;
    let local_whisper::Engine::Whisper { filename, url } = info.engine else {
        return download_parakeet(app, info, in_flight).await;
    };
    let dir = local_model_dir(app)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("mkdir: {e}"))?;
    let final_path = dir.join(filename);
    // Download to a temp file in the same dir, then rename atomically so a
    // crash mid-download never leaves a half-written model in place.
    let tmp_path = dir.join(format!("{filename}.partial"));

    let request = async {
        crate::http::client_builder()
            .timeout(std::time::Duration::from_secs(60 * 30))
            .build()
            .map_err(|e| format!("client: {e}"))?
            .get(url)
            .send()
            .await
            .map_err(|e| format!("network: {e}"))
    };
    let resp = tokio::select! {
        biased;
        _ = in_flight.cancelled() => return Err(Stop::Cancelled),
        r = request => r?,
    };
    if !resp.status().is_success() {
        return Err(format!("download {url}: HTTP {}", resp.status()).into());
    }
    let total = resp.content_length();
    let emit = |received: u64| {
        let _ = app.emit("local_model_progress", DownloadProgress {
            model_id: info.id.to_string(),
            received,
            total,
        });
    };
    emit(0);
    let received = write_stream(resp.bytes_stream(), &tmp_path, in_flight, emit).await?;
    tokio::fs::rename(&tmp_path, &final_path)
        .await
        .map_err(|e| format!("rename: {e}"))?;
    // Post-rename event: the file is fully in place, so `received` IS the
    // total. Stamping it in (even when the server sent no Content-Length and
    // `total` was None all along) is what lets listeners detect completion
    // as `received >= total`.
    let _ = app.emit("local_model_progress", DownloadProgress {
        model_id: info.id.to_string(),
        received,
        total: total.or(Some(received)),
    });
    Ok(())
}

/// Writes `stream` to `path`, reporting the bytes written about ten times a
/// second. A cancel or a failure removes the file.
async fn write_stream<S, B, E>(
    stream: S,
    path: &std::path::Path,
    in_flight: &mut InFlight,
    mut progress: impl FnMut(u64),
) -> Result<u64, Stop>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: std::fmt::Display,
{
    use tokio::io::AsyncWriteExt;
    let write = async {
        let mut file = tokio::fs::File::create(path).await.map_err(|e| format!("create tmp: {e}"))?;
        let mut received: u64 = 0;
        let mut last_emit = std::time::Instant::now();
        let mut stream = std::pin::pin!(stream);
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| format!("stream: {e}"))?;
            let bytes = bytes.as_ref();
            file.write_all(bytes).await.map_err(|e| format!("write: {e}"))?;
            received += bytes.len() as u64;
            if last_emit.elapsed() >= std::time::Duration::from_millis(100) {
                progress(received);
                last_emit = std::time::Instant::now();
            }
        }
        file.flush().await.map_err(|e| format!("flush: {e}"))?;
        Ok::<u64, String>(received)
    };
    let outcome = tokio::select! {
        biased;
        _ = in_flight.cancelled() => Err(Stop::Cancelled),
        r = write => r.map_err(Stop::Failed),
    };
    if outcome.is_err() {
        let _ = tokio::fs::remove_file(path).await;
    }
    outcome
}

/// A Parakeet model through the sidecar, its progress reported on the same
/// channel as Whisper's against the model's approximate size.
async fn download_parakeet(
    app: &AppHandle,
    info: &'static local_whisper::ModelInfo,
    in_flight: &mut InFlight,
) -> Result<(), Stop> {
    let total = info.size_bytes_hint;
    let emit = |received: u64| {
        let _ = app.emit("local_model_progress", DownloadProgress {
            model_id: info.id.to_string(),
            received,
            total: Some(total),
        });
    };
    emit(0);
    let progress = |fraction: f64| emit((fraction.clamp(0.0, 0.99) * total as f64) as u64);
    match crate::parakeet::download(app, info, progress, in_flight.cancelled()).await {
        Ok(crate::parakeet::Downloaded::Done) => {}
        Ok(crate::parakeet::Downloaded::Cancelled) => return Err(Stop::Cancelled),
        Err(e) => return Err(Stop::Failed(e.to_string())),
    }
    emit(total);
    Ok(())
}

/// Whether `info`'s file or folder is on disk.
pub(crate) fn model_downloaded(app: &AppHandle, info: &local_whisper::ModelInfo) -> bool {
    match info.engine {
        local_whisper::Engine::Parakeet { .. } => crate::parakeet::is_downloaded(app, info),
        local_whisper::Engine::Whisper { .. } => model_location(app, info).is_ok_and(|p| p.exists()),
    }
}

#[tauri::command]
pub async fn local_model_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> Result<(), String> {
    let info = local_whisper::find_model(&model_id)
        .ok_or_else(|| format!("unknown model id: {model_id}"))?;
    if info.is_parakeet() {
        state.parakeet.stop().await;
        return crate::parakeet::delete(&app, info).await.map_err(|e| e.to_string());
    }
    let path = model_location(&app, info)?;
    // Drop the loaded model from RAM first when it's the one being deleted,
    // so we're not holding the file. SharedContext keys by path, so it's
    // safe to call unconditionally; worst case the next transcribe reloads
    // a model that didn't actually need to be evicted.
    local_whisper::unload(&state.whisper);
    if path.exists() {
        tokio::fs::remove_file(&path).await.map_err(|e| format!("remove: {e}"))?;
    }
    Ok(())
}

/// The Anthropic models this key can reach (#183). Settings offers the live
/// list; a failure there falls back to the shipped ids on the client.
#[tauri::command]
pub async fn anthropic_list_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let locale = crate::interface_language::for_state(&state);
    let key = super::read_provider_api_key(&state, "anthropic")?
        .ok_or_else(|| errors::for_command(errors::api_key_not_set(locale, "Anthropic", SettingsPath::Summaries), true))?;
    crate::anthropic::list_models(&key).await.map_err(super::command_err(locale))
}

/// The chat-capable OpenAI models this key can reach. Narrowed by
/// `openai::chat_capable_models`: a raw listing is mostly embedders,
/// transcribers and dated snapshots.
#[tauri::command]
pub async fn openai_list_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let locale = crate::interface_language::for_state(&state);
    let key = super::read_provider_api_key(&state, "openai")?
        .ok_or_else(|| errors::for_command(errors::api_key_not_set(locale, "OpenAI", SettingsPath::Summaries), true))?;
    let ids = crate::openai::list_models_with_key(crate::openai::BASE, Some(&key))
        .await
        .map_err(super::command_err(locale))?;
    Ok(crate::openai::chat_capable_models(ids))
}

/// What the custom endpoint lists (#173), to help fill a model field that takes
/// any typed id as well.
#[tauri::command]
pub async fn custom_list_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let locale = crate::interface_language::for_state(&state);
    let base_url = {
        let conn = state.db.lock();
        crate::custom_endpoint::base_url(&conn).map_err(super::command_err(locale))?
    };
    let key = super::read_provider_api_key(&state, "custom")?;
    crate::custom_endpoint::list_models(&base_url, key.as_deref()).await.map_err(super::command_err(locale))
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;

    fn chunks(parts: &[&'static [u8]]) -> impl futures_util::Stream<Item = Result<&'static [u8], String>> {
        stream::iter(parts.iter().map(|p| Ok::<_, String>(*p)).collect::<Vec<_>>())
    }

    #[test]
    fn cancelling_a_model_nobody_downloads_does_nothing() {
        assert!(!cancel_download("test-nothing-in-flight"));
    }

    #[tokio::test]
    async fn a_cancel_reaches_the_download_until_it_ends() {
        let mut in_flight = InFlight::begin("test-cancel-reaches");
        assert!(cancel_download("test-cancel-reaches"));
        tokio::time::timeout(std::time::Duration::from_secs(1), in_flight.cancelled()).await.unwrap();
        drop(in_flight);
        assert!(!cancel_download("test-cancel-reaches"));
    }

    #[tokio::test]
    async fn an_earlier_start_ending_leaves_a_later_one_cancellable() {
        let first = InFlight::begin("test-restart");
        let _second = InFlight::begin("test-restart");
        drop(first);
        assert!(cancel_download("test-restart"));
    }

    #[tokio::test]
    async fn a_finished_stream_is_written_whole() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.bin.partial");
        let mut in_flight = InFlight::begin("test-write-whole");
        let received = write_stream(chunks(&[b"abc", b"defg"]), &path, &mut in_flight, |_| {}).await.unwrap();
        assert_eq!(received, 7);
        assert_eq!(std::fs::read(&path).unwrap(), b"abcdefg");
    }

    #[tokio::test]
    async fn a_cancelled_download_removes_its_partial_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.bin.partial");
        let mut in_flight = InFlight::begin("test-write-cancel");
        // One chunk arrives, then the server goes quiet until the cancel.
        let stalled = chunks(&[b"abc"]).chain(stream::pending());
        let cancel = async {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            assert!(path.exists());
            cancel_download("test-write-cancel");
        };
        let (outcome, ()) = tokio::join!(write_stream(stalled, &path, &mut in_flight, |_| {}), cancel);
        assert_eq!(outcome, Err(Stop::Cancelled));
        assert!(!path.exists());
    }

    #[tokio::test]
    async fn a_failed_stream_removes_its_partial_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.bin.partial");
        let mut in_flight = InFlight::begin("test-write-fail");
        let broken = stream::iter(vec![Ok::<&[u8], String>(b"abc"), Err("connection reset".to_string())]);
        let outcome = write_stream(broken, &path, &mut in_flight, |_| {}).await;
        assert!(matches!(outcome, Err(Stop::Failed(m)) if m.contains("connection reset")));
        assert!(!path.exists());
    }
}
