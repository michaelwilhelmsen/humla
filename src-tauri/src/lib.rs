mod db;
mod http;
mod html_text;
mod export_doc;
mod keychain;
mod openai;
mod anthropic;
mod copilot;
mod local_whisper;
mod diarize;
mod echo;
mod languages;
mod interface_language;
mod presets;
mod wav;
mod playback_mix;
mod recording;
mod menubar;
mod mic_monitor;
mod auto_detect;
mod calendar;
mod deep_link;
mod notifications;
#[cfg(target_os = "macos")]
mod reply;
mod sessions;
mod commands;
mod stt;
mod providers;
mod custom_endpoint;
mod chat;
mod embed;
mod import_date;
mod org_policy;
mod org_audit;
mod parakeet;
mod soundalike;
// Public so the `humla-mcp` binary (#172) can drive it. Everything below it —
// `db`, `html_text` — stays private to the crate.
pub mod mcp;
pub mod sync;

use std::sync::Arc;
use parking_lot::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager};

pub struct AppState {
    pub db: Arc<Mutex<rusqlite::Connection>>,
    pub recording: Arc<Mutex<recording::LiveCapture>>,
    pub whisper: local_whisper::SharedContext,
    pub parakeet: Arc<parakeet::Runner>,
    // Held for the duration of one chunk's transcription so back-to-back
    // chunks don't both read a stale trail snapshot. Sequential transcribes
    // mean each chunk's initial_prompt sees the *committed* output of every
    // prior chunk in this session.
    pub transcribe_gate: Arc<tokio::sync::Mutex<()>>,
    // Keychain cache, keyed by account ("openai_api_key", "webhook_config",
    // …). Each account's first read triggers exactly one OS-level Keychain
    // prompt; subsequent reads return from this map. Populated lazily by
    // `keychain::read` and updated by `keychain::write`, so a Settings write
    // takes effect immediately.
    pub keychain_cache: keychain::Cache,
    /// Notified after each successful local write. `NoopSync` in the
    /// open-source build; a commercial build installs an observer that
    /// enqueues the change for upload.
    pub sync: Arc<dyn sync::SyncObserver>,
    /// Serializes every read-modify-write of any note's `sessions.json`.
    /// The post-stop chain (`migrate_flat_if_needed` + `append_session`) and
    /// the cloud pull worker (`reconcile_manifest` + `write_manifest`) both
    /// rewrite the manifest with no other coordination; without this a
    /// concurrent pull + finalize would lose a session (last-write-wins over a
    /// stale in-memory copy). A `tokio::sync::Mutex` (not `parking_lot`) so the
    /// guard is `Send` and may be held across the `spawn_blocking` / network
    /// `.await`s inside those critical sections. One global lock (not per-note):
    /// manifest writes are rare and sub-millisecond, so the contention cost is
    /// nil and a single lock is impossible to mis-key.
    pub manifest_lock: Arc<tokio::sync::Mutex<()>>,
    /// Per-note re-entrancy guard for cross-session speaker unification
    /// (`unify_note_speakers`). Auto-unify in the post-stop chain can race a
    /// user-triggered `rediarize_note` (or two rapid Re-diarize clicks) for the
    /// *same* note; without serialization both passes clobber each other's
    /// scratch WAVs and session timelines. Each note gets its own
    /// `tokio::sync::Mutex` so a second unify for that note waits for the first,
    /// while different notes stay fully concurrent. Held only inside
    /// `unify_note_speakers` (a leaf — never across another unify), so it can't
    /// deadlock the post-stop chain.
    pub unify_locks: Arc<Mutex<std::collections::HashMap<String, Arc<tokio::sync::Mutex<()>>>>>,
    /// Stop signals for in-flight chat turns (issue #80), keyed by the pane the
    /// turn belongs to — today the anchor note id, since a note's Chat tab can
    /// have at most one turn running. `chat_send` registers a flag for the
    /// duration of the turn and removes it after; `chat_cancel` sets it, and
    /// no-ops when the key is absent (nothing in flight to stop).
    pub chat_cancels: Arc<Mutex<std::collections::HashMap<String, Arc<chat::CancelFlag>>>>,
    /// Notes with a deferred transcription in flight (#146). Per-note, and
    /// deliberately *not* the single live-capture slot: replaying an hour of
    /// retained audio must not block the user from starting a new recording,
    /// on this note or another. Its only job is to keep a second Transcribe
    /// press on the *same* note from replaying the same take twice.
    pub transcribing: Arc<Mutex<std::collections::HashSet<String>>>,
    /// The Copilot CLI while it runs, and where it was found (#227).
    pub copilot: Arc<copilot::Runtime>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // With the `cloud` feature (default), install the live cloud-sync observer:
    // it starts the worker once configured + signed in and restarts it on
    // login / workspace switch. Without the feature, sync is a no-op and the
    // app never touches the network for sync.
    #[cfg(feature = "cloud")]
    run_with_sync(commands::cloud_worker::install);

    #[cfg(not(feature = "cloud"))]
    run_with_sync(|_ctx| Arc::new(sync::NoopSync));
}

/// Entry point that lets a caller inject a sync implementation. `make_sync`
/// receives a [`sync::SyncContext`] (database handle + `AppHandle`) the moment
/// those exist during setup, and returns the observer to install on
/// [`AppState`]. The open-source [`run`] passes a factory that yields
/// [`sync::NoopSync`].
pub fn run_with_sync<F>(make_sync: F)
where
    F: FnOnce(sync::SyncContext) -> Arc<dyn sync::SyncObserver> + Send + 'static,
{
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        // Menu-bar mode (#21). No shortcut is declared here — the accelerator
        // lives in the database, which isn't open until `setup` runs, so
        // `menubar::install` registers it from there.
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init())
        // Open at login (#207). Only the Settings toggle turns it on; the
        // argument is how `menubar::present_at_launch` recognises the launch.
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("no.humla.app")
                .arg(menubar::LOGIN_LAUNCH_ARG)
                .build(),
        )
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // With `close_to_tray` on, the close button hides the window and
                // drops the Dock icon instead of ending the process, so a
                // tray-started recording can outlive the window. Off (the
                // default), this is inert and closing still quits.
                if menubar::hide_on_close(window.app_handle()) {
                    api.prevent_close();
                }
            }
        })
        .setup(move |app| {
            // Point GGML at our prebuilt default.metallib BEFORE any
            // whisper.cpp init runs. whisper-rs 0.13 ships a vendored
            // ggml whose runtime Metal-source compile path silently
            // breaks on some macOS setups (whisper.cpp#3009 — sed-
            // based ggml-common.h embed misfires under cmake), causing
            // shader compile to fail with `undeclared identifier
            // 'block_q5_1'` and falling back to BLAS (CPU). With
            // GGML_METAL_PATH_RESOURCES set to a directory containing
            // a precompiled `default.metallib`, GGML's loader uses
            // that instead and skips the broken source path entirely
            // — restoring full Metal GPU acceleration.
            //
            // Tauri's bundle config maps `resources/default.metallib`
            // to <Resources>/default.metallib in production, but in
            // dev mode the path layout is different — try a couple
            // of plausible locations and log whichever wins so a
            // missing metallib is visible in stderr instead of just
            // silently degrading to BLAS.
            if let Ok(resource_dir) = app.path().resource_dir() {
                let candidates = [
                    resource_dir.clone(),
                    resource_dir.join("resources"),
                    resource_dir.join("Resources"),
                ];
                let found = candidates
                    .iter()
                    .find(|p| p.join("default.metallib").exists())
                    .cloned();
                match found {
                    Some(dir) => {
                        eprintln!(
                            "ggml metal: GGML_METAL_PATH_RESOURCES={}",
                            dir.display()
                        );
                        std::env::set_var("GGML_METAL_PATH_RESOURCES", &dir);
                    }
                    None => {
                        eprintln!(
                            "ggml metal: default.metallib not found near {} — Metal will try runtime shader compile and likely fall back to BLAS (CPU). Tried: {}",
                            resource_dir.display(),
                            candidates.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", "),
                        );
                    }
                }
            }
            let app_dir = app
                .path()
                .app_data_dir()
                .expect("app data dir");
            std::fs::create_dir_all(&app_dir).ok();
            let db_path = app_dir.join("notes.sqlite");
            // Read before `open` creates the file: some migrations treat an
            // install that has run before differently from a fresh one.
            let existing_install = db_path.exists();
            let conn = db::open(&db_path).expect("open db");
            let db = Arc::new(Mutex::new(conn));
            // Build the sync observer now that the db handle and AppHandle
            // exist. In the open-source build this is `NoopSync` and the
            // factory ignores the context.
            let keychain_cache = keychain::new_cache();
            commands::apply_managed_at_launch(&db.lock(), &keychain_cache);
            let sync = make_sync(sync::SyncContext {
                db: db.clone(),
                app: app.handle().clone(),
                keychain_cache: keychain_cache.clone(),
            });
            app.manage(AppState {
                db,
                recording: Arc::new(Mutex::new(recording::LiveCapture::default())),
                whisper: local_whisper::new_shared(),
                parakeet: parakeet::Runner::new(),
                transcribe_gate: Arc::new(tokio::sync::Mutex::new(())),
                keychain_cache,
                sync,
                manifest_lock: Arc::new(tokio::sync::Mutex::new(())),
                unify_locks: Arc::new(Mutex::new(std::collections::HashMap::new())),
                chat_cancels: Arc::new(Mutex::new(std::collections::HashMap::new())),
                transcribing: Arc::new(Mutex::new(std::collections::HashSet::new())),
                copilot: Arc::new(copilot::Runtime::default()),
            });
            let menu = build_menu(app.handle())?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                if event.id().as_ref() == "check-for-updates" {
                    let _ = app.emit("menu://check-for-updates", ());
                }
            });
            // Diarization models Humla no longer uses, removed once per install.
            {
                let state: tauri::State<AppState> = app.state();
                let conn = state.db.lock();
                diarize::remove_retired_models(app.handle(), &conn);
            }
            {
                let state: tauri::State<AppState> = app.state();
                let conn = state.db.lock();
                if let Err(e) = db::migrate_diarize_engine(&conn, existing_install) {
                    eprintln!("migrate_diarize_engine: {e}");
                }
            }
            {
                let state: tauri::State<AppState> = app.state();
                let selected = commands::selected_diarize_engine(&state);
                diarize::prepare_nemotron_at_launch(app.handle(), selected);
            }
            // One-shot migration of the legacy single-custom-prompt setting
            // into the summary_prompts table. Same flag-guarded shape as the
            // migration above.
            {
                let state: tauri::State<AppState> = app.state();
                let conn = state.db.lock();
                if let Err(e) = db::migrate_summary_prompts(&conn) {
                    eprintln!("migrate_summary_prompts: {e}");
                }
            }
            // v0.23 — collapse the legacy flat transcription settings keys
            // into the typed `transcribe_config` JSON and delete the orphan
            // rows. Same flag-guarded shape as the migrations above. Safe to
            // ship indefinitely; the flag check makes it a no-op after
            // first run.
            {
                let state: tauri::State<AppState> = app.state();
                let conn = state.db.lock();
                if let Err(e) = db::migrate_transcribe_config(&conn) {
                    eprintln!("migrate_transcribe_config: {e}");
                }
            }
            // v0.24 — wrap the v0.23 bare-ProviderConfig transcribe_config row
            // into the new TranscribeConfig { default, per_language } shape.
            // Idempotent via parse check; runs after migrate_transcribe_config
            // so v0.21 → v0.24 users get both legacy collapse AND wrap in one
            // launch.
            {
                let state: tauri::State<AppState> = app.state();
                let conn = state.db.lock();
                if let Err(e) = db::migrate_per_language_v4(&conn) {
                    eprintln!("migrate_per_language_v4: {e}");
                }
            }
            // v0.31 — grandfather existing installs past the new first-run
            // onboarding wizard. Marks `onboarding_completed=true` when the DB
            // has notes or a local Whisper model is present on disk, so nobody
            // already using Humla ever sees the wizard. Deliberately does NOT
            // read the Keychain (a startup Keychain read can trigger a macOS
            // prompt). Idempotent via the presence of the setting.
            {
                let state: tauri::State<AppState> = app.state();
                let conn = state.db.lock();
                if let Err(e) =
                    db::migrate_grandfather_onboarding(&conn, &app_dir.join("models"))
                {
                    eprintln!("migrate_grandfather_onboarding: {e}");
                }
            }
            // One-time retrieval backfill (issue #47): index any Notes that
            // predate the chunk substrate so agentic chat can search them.
            // Off the main thread — a large library shouldn't delay launch.
            // `async_runtime::spawn` (not bare tokio::spawn) — see the setup
            // main-thread caveat in CLAUDE.md.
            {
                let db = {
                    let state: tauri::State<AppState> = app.state();
                    state.db.clone()
                };
                let app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    // 1. Re-chunk (CPU-bound) off the async pool.
                    let db2 = db.clone();
                    let _ = tauri::async_runtime::spawn_blocking(move || {
                        commands::backfill_note_chunks(&db2);
                    })
                    .await;
                    // 2. Embed the (re)chunked notes so cross-note semantic
                    //    search works day-one (issue #48). Best-effort + cached.
                    commands::embed_backfill(app_handle).await;
                });
            }
            // Unretained streams a quit or crash left in the temp dir.
            tauri::async_runtime::spawn(async {
                let _ = tauri::async_runtime::spawn_blocking(commands::sweep_unretained_streams).await;
            });
            // Organisation retention: at launch, then on an interval.
            {
                let app_handle = app.handle().clone();
                let db = app.state::<AppState>().db.clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        let (app, db) = (app_handle.clone(), db.clone());
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            commands::org_retention_sweep(&app, &db)
                        })
                        .await;
                        tokio::time::sleep(commands::RETENTION_SWEEP_INTERVAL).await;
                    }
                });
            }
            notifications::install(app.handle());
            auto_detect::install(app.handle());
            // Tray + global hotkey. Last in setup so a failure here can't stop
            // the app from coming up — the menu bar is an extra surface, not a
            // precondition for using Humla.
            let tray_installed = match menubar::install(app.handle()) {
                Ok(()) => true,
                Err(e) => {
                    eprintln!("[menubar] install failed: {e}");
                    false
                }
            };
            menubar::present_at_launch(app.handle(), tray_installed);
            // After the menu bar: until it's there, no prompt is let through.
            mic_monitor::install(app.handle());
            calendar::install(app.handle());
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.manage(deep_link::Held::default());
                deep_link::release_after_limit(app.handle());
                let handle = app.handle().clone();
                app.deep_link()
                    .on_open_url(move |event| deep_link::open(&handle, event.urls()));
                // The link a cold launch was opened with can arrive before the
                // listener exists; the plugin then holds it as the current link.
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    deep_link::open(app.handle(), urls);
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::notes_list,
            commands::speaker_label_stats,
            commands::speaker_default_name,
            commands::notes_get,
            commands::notes_create,
            commands::notes_update,
            commands::notes_delete,
            commands::notes_move,
            commands::notes_set_workspace,
            commands::notes_set_access,
            commands::notes_set_date,
            commands::notes_list_trash,
            commands::notes_restore,
            commands::notes_purge,
            commands::notes_revisions,
            commands::notes_restore_revision,
            commands::folders_list,
            commands::folders_create,
            commands::folders_rename,
            commands::folders_delete,
            commands::clients_list,
            commands::clients_create,
            commands::clients_rename,
            commands::clients_delete,
            commands::notes_set_client,
            commands::settings_get,
            commands::settings_set,
            commands::interface_language_get,
            commands::interface_language_set,
            commands::meeting_detection_supported,
            commands::meeting_record,
            commands::calendar_access,
            commands::calendar_up_next,
            commands::calendar_settings,
            commands::calendar_set_enabled,
            commands::calendar_open_note,
            commands::calendar_has_meeting,
            commands::calendar_note_meeting,
            commands::calendar_unsilence,
            commands::webhook_get_endpoint,
            commands::webhook_set_endpoint,
            commands::webhook_destination,
            commands::webhook_send_note,
            commands::telemetry_event,
            commands::cloud_status,
            commands::cloud_configure,
            commands::cloud_login,
            commands::cloud_verify_two_factor,
            commands::cloud_sign_in_methods,
            commands::cloud_login_microsoft,
            commands::cloud_cancel_microsoft,
            commands::cloud_two_factor_setup,
            commands::cloud_two_factor_enable,
            commands::cloud_two_factor_recovery_codes,
            commands::cloud_two_factor_disable,
            commands::cloud_two_factor_members,
            commands::cloud_set_workspace_require_2fa,
            commands::cloud_save_recovery_codes,
            commands::cloud_signup,
            commands::cloud_resend_verification,
            commands::cloud_request_password_reset,
            commands::cloud_logout,
            commands::cloud_create_workspace,
            commands::cloud_select_workspace,
            commands::cloud_rename_workspace,
            commands::cloud_delete_workspace,
            commands::cloud_leave_workspace,
            commands::org_status,
            commands::audit_note_opened,
            commands::audit_note_copied,
            commands::org_audio_notice,
            commands::org_audio_sweep,
            commands::org_admin_orgs,
            commands::org_admin_content,
            commands::org_template_open,
            commands::org_template_save,
            commands::org_template_delete,
            commands::org_vocabulary_edit,
            commands::cloud_transfer_workspace,
            commands::cloud_workspace_members,
            commands::cloud_speaker_roster,
            commands::cloud_pending_note_ids,
            commands::cloud_upload_note_audio,
            commands::cloud_download_note_audio,
            commands::cloud_upload_note_sessions,
            commands::cloud_repair_note_sessions,
            commands::cloud_download_note_sessions,
            commands::cloud_note_recording_status,
            commands::cloud_add_member,
            commands::cloud_invite_member,
            commands::cloud_accept_invite,
            commands::cloud_decline_invite,
            commands::cloud_pending_invites,
            commands::cloud_withdraw_invite,
            commands::cloud_remove_member,
            commands::cloud_set_member_role,
            commands::cloud_billing_checkout,
            commands::cloud_billing_portal,
            commands::app_data_dir,
            commands::system_arch,
            commands::mcp_server_path,
            commands::note_diagnostics_dir,
            commands::note_audio_dir,
            commands::note_audio_files,
            commands::stored_audio_stats,
            commands::delete_stored_audio,
            commands::note_diagnostics_files,
            commands::note_playback_path,
            commands::note_sessions,
            commands::notes_with_recordings,
            commands::note_session_playback_path,
            commands::note_timeline,
            commands::note_clean,
            commands::note_clean_available,
            commands::note_clean_view,
            commands::note_clean_edit,
            commands::note_timeline_repair,
            commands::note_timeline_rename,
            commands::note_timeline_set_chunk_label,
            commands::note_timeline_set_chunk_text,
            commands::note_timeline_delete_chunk,
            commands::open_in_finder,
            commands::export_note,
            commands::note_audio_export_info,
            commands::export_note_audio,
            commands::rediarize_note,
            commands::summary_prompts_list,
            commands::summary_prompts_create,
            commands::summary_prompts_update,
            commands::summary_prompts_delete,
            commands::get_transcribe_config,
            commands::set_transcribe_config,
            commands::provider_key_get,
            commands::provider_key_set,
            commands::provider_key_test,
            commands::custom_endpoint_test,
            commands::copilot_status,
            commands::copilot_sign_in_start,
            commands::copilot_sign_in_cancel,
            commands::copilot_sign_out,
            commands::copilot_cli_download,
            commands::copilot_models,
            commands::local_models,
            commands::local_model_download,
            commands::local_model_delete,
            commands::local_model_cancel,
            commands::local_llm_list_models,
            commands::anthropic_list_models,
            commands::openai_list_models,
            commands::custom_list_models,
            commands::local_llm_embed_probe,
            commands::diarize_status,
            commands::diarize_download,
            commands::diarize_delete,
            commands::recording_start,
            commands::recording_stop,
            commands::import_audio,
            commands::recording_pause,
            commands::recording_resume,
            commands::recording_state,
            commands::summarize_note,
            commands::transcribe_note,
            commands::note_generate_title,
            commands::chat_send,
            commands::chat_cancel,
            commands::chat_history,
            commands::chat_list_conversations,
            commands::chat_new_conversation,
            commands::chat_delete_conversation,
            commands::chat_rename_conversation,
            commands::chat_set_breadth,
            commands::chat_set_owner_filter,
            commands::chat_get_breadth,
            commands::chat_get_owner_filter,
            commands::chat_set_pin,
            commands::chat_get_pin,
            commands::chat_usage,
            commands::chat_index_state,
            commands::chat_key_meta,
            commands::chat_key_set,
            commands::chat_key_set_from_keychain,
            commands::chat_key_delete,
            commands::chat_reindex_note,
            commands::chat_rebuild_index,
            commands::chat_stale_note_count,
            commands::chat_unembedded_note_count,
            commands::chat_embed_missing,
            commands::permissions_status,
            commands::notifications_status,
            commands::window_notifications,
            commands::window_notification_answer,
            commands::permissions_request,
            commands::permissions_open_settings,
            commands::record_hotkey_get,
            commands::record_hotkey_set,
            commands::deep_links_ready,
            commands::launch_at_login_get,
            commands::launch_at_login_set,
            app_relaunch,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri app")
        .run(|_app_handle, event| {
            // Bypass C++ static destructors on quit. whisper.cpp's GGML
            // Metal backend dispatches a background block during init that
            // polls via usleep; on app exit, the unique_ptr<ggml_metal_device>
            // destructor (called from atexit via __cxa_finalize_ranges)
            // runs ggml_metal_rsets_free, which aborts when those rsets are
            // still owned by the in-flight init block. Result: every
            // Cmd+Q after a recording reliably crashes inside ggml_abort
            // and produces a SIGABRT crash dialog. We don't actually need
            // C++ destructors to run at exit — the OS reclaims Metal
            // resources, file descriptors, and process memory anyway, and
            // our DB writes are synced before this point. _exit(0) skips
            // atexit entirely and lets the process terminate cleanly.
            if let tauri::RunEvent::Exit = event {
                mic_monitor::shutdown(_app_handle);
                unsafe { libc::_exit(0) };
            }
            // Clicking Humla in Finder / Spotlight while it sits hidden in the
            // menu bar reaches us as a reopen, not a second launch. Without
            // this the app looks dead: LaunchServices activates the running
            // process, which has no window and (as an accessory) no Dock icon
            // to show for it.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { has_visible_windows, .. } = event {
                if !has_visible_windows {
                    menubar::show_main_window(_app_handle);
                }
            }
        });
}

/// Start a fresh copy of ourselves, then hard-exit this one.
///
/// This exists because Tauri's own restart (`AppHandle::restart`, which the
/// process plugin's `relaunch` calls) cannot work in this app: Tauri performs the re-exec *after*
/// the `RunEvent::Exit` callback returns, and ours never returns — it `_exit(0)`s
/// to skip whisper.cpp's GGML Metal static destructor (see the note in `run()`).
/// So `relaunch()` set the restart flag, asked the loop to exit, and the process
/// died before Tauri reached the spawn: every update and every onboarding
/// "Restart" merely closed the app. Doing the spawn ourselves, first, keeps the
/// ordering in our hands.
///
/// The path is deliberately re-read at call time rather than captured at launch:
/// on an update the bundle at this path has just been deleted and replaced by
/// the updater, so this resolves to the *new* binary — which is the point.
/// Nothing verifies the child came up. If the exec fails there is no UI left to
/// report it to, and the user is no worse off than with the silent close this
/// replaces.
#[tauri::command]
fn app_relaunch() {
    match std::env::current_exe() {
        Ok(exe) => {
            if let Err(e) = std::process::Command::new(&exe).spawn() {
                eprintln!("[relaunch] failed to spawn {}: {e}", exe.display());
            }
        }
        Err(e) => eprintln!("[relaunch] current_exe failed: {e}"),
    }
    // Same reasoning as the `RunEvent::Exit` handler in `run()` — and the same
    // trade-off it already makes: this skips `cleanup_before_exit`, so anything
    // still sitting in the frontend's debounced save is lost, exactly as it is
    // on Cmd+Q today.
    unsafe { libc::_exit(0) };
}

/// The app menu in the interface language. Rebuilt whenever that changes.
pub(crate) fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use interface_language::Text;
    let locale = interface_language::for_app(app);
    let label = |text: Text| Some(text.get(locale));
    let app_name = app
        .config()
        .product_name
        .clone()
        .unwrap_or_else(|| "Humla".to_string());

    let about = PredefinedMenuItem::about(app, label(Text::AboutHumla), None)?;
    let check_for_updates = MenuItem::with_id(
        app,
        "check-for-updates",
        Text::CheckForUpdates.get(locale),
        true,
        None::<&str>,
    )?;
    let services = PredefinedMenuItem::services(app, label(Text::Services))?;
    let hide = PredefinedMenuItem::hide(app, label(Text::HideHumla))?;
    let hide_others = PredefinedMenuItem::hide_others(app, label(Text::HideOthers))?;
    let show_all = PredefinedMenuItem::show_all(app, label(Text::ShowAll))?;
    let quit = PredefinedMenuItem::quit(app, label(Text::QuitHumla))?;
    let sep = || PredefinedMenuItem::separator(app);

    let app_submenu = Submenu::with_items(
        app,
        &app_name,
        true,
        &[
            &about,
            &sep()?,
            &check_for_updates,
            &sep()?,
            &services,
            &sep()?,
            &hide,
            &hide_others,
            &show_all,
            &sep()?,
            &quit,
        ],
    )?;

    let edit_submenu = Submenu::with_items(
        app,
        Text::Edit.get(locale),
        true,
        &[
            &PredefinedMenuItem::undo(app, label(Text::Undo))?,
            &PredefinedMenuItem::redo(app, label(Text::Redo))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, label(Text::Cut))?,
            &PredefinedMenuItem::copy(app, label(Text::Copy))?,
            &PredefinedMenuItem::paste(app, label(Text::Paste))?,
            &PredefinedMenuItem::select_all(app, label(Text::SelectAll))?,
        ],
    )?;

    let window_submenu = Submenu::with_items(
        app,
        Text::Window.get(locale),
        true,
        &[
            &PredefinedMenuItem::minimize(app, label(Text::Minimize))?,
            &PredefinedMenuItem::close_window(app, label(Text::CloseWindow))?,
        ],
    )?;

    Menu::with_items(app, &[&app_submenu, &edit_submenu, &window_submenu])
}
