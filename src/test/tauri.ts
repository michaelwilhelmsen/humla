import { mockIPC } from "@tauri-apps/api/mocks";
import { resetStoredKeys } from "../components/provider/useProviderKey";

type Handler = (args: unknown) => unknown;

// Backend stand-in for component tests. Covers every command the app fires
// at boot with an "empty but healthy" default so any component tree can
// mount; individual tests override per-command via `handlers`.
// `events: true` turns on the mock's own listen/emit bookkeeping, so a test can
// `emit()` a backend event and have the app's real `listen()` handler run. Off
// by default: without it `plugin:event|listen` is answered by the stub below,
// which is all most tests need and avoids the extra machinery.
export function mockTauri(
  handlers: Record<string, Handler> = {},
  options: { events?: boolean } = {},
) {
  resetStoredKeys();
  mockIPC(async (cmd, args) => {
    if (cmd in handlers) return handlers[cmd](args);

    // Tauri plugin internals (event listeners, app metadata).
    if (cmd === "plugin:event|listen") return 1;
    if (cmd === "plugin:event|unlisten") return undefined;
    if (cmd === "plugin:app|version") return "0.0.0-test";
    if (cmd.startsWith("plugin:updater|")) throw new Error("no updater in tests");
    if (cmd.startsWith("plugin:")) return undefined;

    switch (cmd) {
      case "settings_get": {
        const key = (args as { key?: string } | undefined)?.key;
        return key === "onboarding_completed" ? "true" : null;
      }
      case "notes_list":
      case "notes_list_trash":
      case "folders_list":
      case "clients_list":
      case "summary_prompts_list":
      case "local_models":
      case "note_audio_files":
      case "note_audio_export_info":
      case "note_diagnostics_files":
      case "note_sessions":
      case "notes_with_recordings":
      case "note_timeline":
      case "speaker_label_stats":
      case "cloud_speaker_roster":
      case "window_notifications":
        return [];
      case "recording_state":
        return "idle";
      case "interface_language_get":
        return { choice: null, locale: "en", managed: null };
      case "record_hotkey_get":
        return "Command+Control+KeyR";
      case "launch_at_login_get":
        return false;
      case "note_timeline_repair":
        return { repaired: false, coversTranscript: true };
      case "stored_audio_stats":
        return { notes: 0, files: 0, bytes: 0, noteIds: [] };
      case "chat_get_breadth":
        return "note";
      case "chat_get_owner_filter":
      case "chat_get_pin":
        return "";
      case "permissions_status":
        return { microphone: "granted", screen: "granted", systemAudio: "granted", notifications: "granted" };
      case "notifications_status":
        return "granted";
      case "calendar_access":
        return "not_determined";
      case "calendar_up_next":
        return { state: "off" };
      case "calendar_has_meeting":
        return false;
      case "calendar_note_meeting":
        return { state: "missing" };
      case "calendar_settings":
        return { access: "not_determined", accounts: [], silenced: [] };
      case "cloud_status":
        return {
          configured: false,
          logged_in: false,
          base_url: "",
          user: null,
          current_workspace: null,
          workspaces: [],
          billing_enabled: false,
        };
      case "org_audio_notice":
        return null;
      case "org_admin_orgs":
        return [];
      case "org_status":
        return {
          policy: {
            org_name: null,
            reason: null,
            local_only: false,
            retention_days: 0,
            telemetry_off: false,
            audio_forbidden: false,
            rules: [],
          },
        };
      case "provider_key_get":
        return null;
      case "webhook_get_endpoint":
        return { url: "", headers: [] };
      case "anthropic_list_models":
      case "openai_list_models":
      case "custom_list_models":
      case "copilot_models":
        return [];
      case "copilot_status":
        return { login: null, cliPath: null, cliVersion: null, cliError: null, cliIsDownload: false, downloadVersion: "0.0.0-test" };
      case "copilot_sign_in_start":
        return { userCode: "ABCD-1234", verificationUri: "https://github.com/login/device", expiresIn: 900 };
      // No embedding server in a test environment — the honest default is the
      // failure a real machine without one gives (#179).
      case "local_llm_embed_probe":
        throw new Error("Couldn't reach http://localhost:11434/v1/embeddings");
      case "local_model_cancel":
        return false;
      case "diarize_status":
        return { downloaded: false, needsWarmUp: false, warmUpError: null, sizeBytes: 0, path: "" };
      case "app_data_dir":
        return "/tmp/humla-test";
      case "system_arch":
        return "aarch64";
      default:
        return null;
    }
  }, options.events ? { shouldMockEvents: true } : undefined);
}
