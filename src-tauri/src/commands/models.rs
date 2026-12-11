//! Model lifecycle commands — local Whisper model files + speaker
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

// ---- Local Whisper model management ----------------------------------------

fn local_model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(err)?.join("models");
    Ok(dir)
}

fn model_path_for(app: &AppHandle, info: &local_whisper::ModelInfo) -> Result<PathBuf, String> {
    Ok(local_model_dir(app)?.join(info.filename))
}

/// Resolve the model file path for a `model_id` from `LocalWhisperConfig`.
/// Caller is responsible for providing the right id — either the user's
/// default-provider model_id, or one from a per-language override. A
/// stale id (model removed from the registry) falls through to the
/// hardcoded default model.
///
/// Returns the resolved path even when the file doesn't exist on disk —
/// that's how the caller's "not downloaded" error surfaces with a real
/// path the user can recognise.
///
/// `_language` is unused after Phase 4 dropped the auto-route addon
/// mechanism; kept in the signature so callers don't have to thread it
/// out (and so a future language-aware behaviour can slot back in
/// without re-touching every call site).
pub(crate) fn local_model_path(
    app: &AppHandle,
    _language: &str,
    model_id: &str,
) -> Result<PathBuf, String> {
    let dir = local_model_dir(app)?;
    // Accept any kind — Multilingual is the user's general default; a
    // LanguageSpecific id is legitimate when it comes from a per-language
    // override's `model_id`. The fallback to default_model() handles
    // unknown ids (e.g. a stale config pointing at a removed model).
    let info =
        local_whisper::find_model(model_id).unwrap_or_else(local_whisper::default_model);
    let path = dir.join(info.filename);
    if !info.is_parakeet() && path.exists() {
        return Ok(path);
    }
    Ok(dir.join(local_whisper::default_model().filename))
}

/// `cfg` with its local model replaced by a downloaded one that supports
/// `language`, when the configured model doesn't. Other providers pass
/// through.
pub(crate) fn for_language(
    app: &AppHandle,
    cfg: crate::stt::ProviderConfig,
    language: &str,
) -> (crate::stt::ProviderConfig, local_whisper::Fallback) {
    let crate::stt::ProviderConfig::Local(mut local) = cfg else {
        return (cfg, local_whisper::Fallback::Keep);
    };
    let fallback = local_whisper::language_fallback(&local.model_id, language, |m| model_downloaded(app, m));
    if let local_whisper::Fallback::Use(m) = fallback {
        local.model_id = m.id.to_string();
    }
    (crate::stt::ProviderConfig::Local(local), fallback)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWhisperModelStatus {
    id: String,
    label: String,
    description: String,
    filename: String,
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
pub fn local_whisper_models(app: AppHandle) -> Result<Vec<LocalWhisperModelStatus>, String> {
    let dir = local_model_dir(&app)?;
    let mut out = Vec::with_capacity(local_whisper::models().len());
    for info in local_whisper::models() {
        let path = crate::parakeet::model_dir(&app, info).unwrap_or_else(|| dir.join(info.filename));
        let downloaded = model_downloaded(&app, info);
        let size_bytes = match (downloaded, info.engine) {
            (false, _) => None,
            (true, local_whisper::Engine::Whisper) => std::fs::metadata(&path).ok().map(|m| m.len()),
            (true, local_whisper::Engine::Parakeet { .. }) => Some(crate::parakeet::size_on_disk(&path)),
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
        out.push(LocalWhisperModelStatus {
            id: info.id.to_string(),
            label: info.label.to_string(),
            description: info.description.to_string(),
            filename: info.filename.to_string(),
            size_bytes_hint: info.size_bytes_hint,
            kind,
            languages,
            language_count,
            detects_language: info.supports("auto"),
            engine: match info.engine {
                local_whisper::Engine::Whisper => "whisper",
                local_whisper::Engine::Parakeet { .. } => "parakeet",
            },
            downloaded,
            size_bytes,
            path: if downloaded { path.to_str().map(|s| s.to_string()) } else { None },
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
}

#[tauri::command]
pub async fn local_whisper_download(app: AppHandle, model_id: String) -> Result<(), String> {
    let r = local_whisper_download_inner(&app, &model_id).await;
    // Failure must reach the UI as an event, not only as this command's Err:
    // the invoke promise that started the download may belong to a page that
    // has since unmounted, and progress events alone would leave any mounted
    // listener showing a forever-progress bar.
    if let Err(ref message) = r {
        let _ = app.emit("local_whisper_download_error", DownloadError {
            model_id: model_id.clone(),
            message: message.clone(),
        });
    }
    r
}

async fn local_whisper_download_inner(app: &AppHandle, model_id: &str) -> Result<(), String> {
    let info = local_whisper::find_model(model_id)
        .ok_or_else(|| format!("unknown model id: {model_id}"))?;
    if info.is_parakeet() {
        return download_parakeet(app, info).await;
    }
    let dir = local_model_dir(app)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("mkdir: {e}"))?;
    let final_path = dir.join(info.filename);
    // Download to a temp file in the same dir, then rename atomically so a
    // crash mid-download never leaves a half-written model in place.
    let tmp_path = dir.join(format!("{}.partial", info.filename));

    let resp = crate::http::client_builder()
        .timeout(std::time::Duration::from_secs(60 * 30))
        .build()
        .map_err(|e| format!("client: {e}"))?
        .get(info.url)
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("download {}: HTTP {}", info.url, resp.status()));
    }
    let total = resp.content_length();
    let _ = app.emit("local_whisper_progress", DownloadProgress {
        model_id: info.id.to_string(),
        received: 0,
        total,
    });

    use tokio::io::AsyncWriteExt;
    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| format!("create tmp: {e}"))?;
    let mut received: u64 = 0;
    let mut last_emit = std::time::Instant::now();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("stream: {e}"))?;
        file.write_all(&bytes).await.map_err(|e| format!("write: {e}"))?;
        received += bytes.len() as u64;
        // Throttle progress events to ~10/sec; UI doesn't need every chunk.
        if last_emit.elapsed() >= std::time::Duration::from_millis(100) {
            let _ = app.emit("local_whisper_progress", DownloadProgress {
                model_id: info.id.to_string(),
                received,
                total,
            });
            last_emit = std::time::Instant::now();
        }
    }
    file.flush().await.map_err(|e| format!("flush: {e}"))?;
    drop(file);
    tokio::fs::rename(&tmp_path, &final_path)
        .await
        .map_err(|e| format!("rename: {e}"))?;
    // Post-rename event: the file is fully in place, so `received` IS the
    // total. Stamping it in (even when the server sent no Content-Length and
    // `total` was None all along) is what lets listeners detect completion
    // as `received >= total` — the invoke promise that started the download
    // may belong to a page that has since unmounted.
    let _ = app.emit("local_whisper_progress", DownloadProgress {
        model_id: info.id.to_string(),
        received,
        total: total.or(Some(received)),
    });
    Ok(())
}

/// A Parakeet model through the sidecar, its progress reported on the same
/// channel as Whisper's against the model's approximate size.
async fn download_parakeet(app: &AppHandle, info: &'static local_whisper::ModelInfo) -> Result<(), String> {
    let total = info.size_bytes_hint;
    let emit = |received: u64| {
        let _ = app.emit("local_whisper_progress", DownloadProgress {
            model_id: info.id.to_string(),
            received,
            total: Some(total),
        });
    };
    emit(0);
    crate::parakeet::download(app, info, |fraction| emit((fraction.clamp(0.0, 0.99) * total as f64) as u64))
        .await
        .map_err(|e| e.to_string())?;
    emit(total);
    Ok(())
}

/// Whether `info`'s file or folder is on disk.
pub(crate) fn model_downloaded(app: &AppHandle, info: &local_whisper::ModelInfo) -> bool {
    match info.engine {
        local_whisper::Engine::Parakeet { .. } => crate::parakeet::is_downloaded(app, info),
        local_whisper::Engine::Whisper => local_model_dir(app).is_ok_and(|d| d.join(info.filename).exists()),
    }
}

#[tauri::command]
pub async fn local_whisper_delete(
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
    let path = model_path_for(&app, info)?;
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
