import { useEffect, useState } from "react";
import { ipc, type PermissionKind, type PermissionStatus, type PermissionsStatus } from "../lib/ipc";
import { systemAudioKind } from "../lib/systemAudio";
import { isWindows, osWords } from "../lib/platform";

const LABEL: Record<PermissionKind, string> = {
  microphone: "Microphone",
  screen: "Screen Recording",
  systemAudio: "System audio",
  notifications: "Notifications",
};

function help(kind: PermissionKind): string {
  switch (kind) {
    case "microphone": return "Required to record your voice.";
    case "screen": return "Required to capture system audio (the other side of meetings).";
    case "systemAudio": return "Required to capture the other side of meetings.";
    case "notifications": return `For recordings started from the ${osWords().tray} or a link.`;
  }
}

function statusLabel(s: PermissionStatus): { text: string; tone: "ok" | "bad" | "muted" } {
  switch (s) {
    case "granted": return { text: "Granted", tone: "ok" };
    case "denied": return { text: "Denied", tone: "bad" };
    case "restricted": return { text: "Restricted", tone: "bad" };
    case "not_determined": return { text: "Not requested", tone: "muted" };
    default: return { text: "Unknown", tone: "muted" };
  }
}

export function Permissions() {
  const [status, setStatus] = useState<PermissionsStatus | null>(null);
  const [busy, setBusy] = useState<PermissionKind | null>(null);
  // macOS's notification prompt waits for an answer, so it never holds the
  // other rows.
  const [askingNotifications, setAskingNotifications] = useState(false);

  async function refresh() {
    try {
      const s = await ipc.permissionsStatus();
      setStatus(s);
    } catch {
      // ignore — sidecar may not be present in some build configs
    }
  }

  useEffect(() => {
    // No interval polling — every status call spawns the audio-capture
    // sidecar (same binary is reused via a `status` subcommand), which both
    // wastes cycles and makes audio-capture flicker in Activity Monitor while
    // the user is just sitting on Settings → General. macOS doesn't change
    // TCC state without a trip through System Settings, and coming back from
    // there fires the focus event below.
    refresh();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  async function request(kind: PermissionKind) {
    const mark = (on: boolean) =>
      kind === "notifications" ? setAskingNotifications(on) : setBusy(on ? kind : null);
    mark(true);
    try {
      const s = await ipc.permissionsRequest(kind);
      setStatus(s);
      // Screen recording adds the app to the privacy list on request, but it
      // can't be granted programmatically — open System Settings so the user
      // can toggle the switch.
      if (kind === "screen" && s.screen !== "granted") {
        await ipc.permissionsOpenSettings("screen");
      }
    } catch {
      await refresh();
    } finally {
      mark(false);
    }
  }

  async function open(kind: PermissionKind) {
    await ipc.permissionsOpenSettings(kind);
  }

  if (!status) return null;
  // Windows records system audio without a permission.
  const audioKind = isWindows() ? null : systemAudioKind(status);
  const kinds: PermissionKind[] = audioKind
    ? ["microphone", audioKind, "notifications"]
    : ["microphone", "notifications"];

  // Rows, not cards: the settings Section around this draws the card and the
  // hairlines between its children.
  return (
    <>
      {kinds.map((kind) => {
        const s = statusLabel(status[kind]);
        // Microphone can be prompted only when it's "not_determined". Screen
        // Recording always reports "denied" until CGRequestScreenCaptureAccess
        // has been called once — which is the call that adds the app to the
        // System Settings list. So allow Request whenever screen isn't granted.
        const showRequest =
          status[kind] === "not_determined" ||
          (kind === "screen" && status[kind] !== "granted");
        const showOpen = status[kind] !== "granted";
        const asking = kind === "notifications" ? askingNotifications : busy === kind;
        const blocked = kind === "notifications" ? askingNotifications : busy !== null;
        return (
          <div
            key={kind}
            className="flex items-start justify-between gap-4 py-3.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{LABEL[kind]}</span>
                <span
                  className="nd-chip"
                  style={{
                    color:
                      s.tone === "ok"
                        ? "var(--color-success)"
                        : s.tone === "bad"
                        ? "var(--color-danger)"
                        : "var(--color-text-muted)",
                    borderColor:
                      s.tone === "ok"
                        ? "var(--color-success)"
                        : s.tone === "bad"
                        ? "var(--color-danger)"
                        : "var(--color-line-visible)",
                  }}
                >
                  {s.text}
                </span>
              </div>
              <p className="text-xs text-[var(--color-text-muted)] mt-1">{help(kind)}</p>
            </div>
            <div className="flex gap-2 shrink-0">
              {showRequest && (
                <button
                  onClick={() => request(kind)}
                  disabled={blocked}
                  className="px-3 py-1.5 rounded-md text-sm border border-[var(--color-line-visible)] bg-[var(--color-surface)] hover:border-[var(--color-text)] disabled:opacity-50 transition-colors"
                >
                  {asking ? "Requesting…" : "Request"}
                </button>
              )}
              {showOpen && (
                <button
                  onClick={() => open(kind)}
                  className="px-3 py-1.5 rounded-md text-sm border border-[var(--color-line-visible)] bg-[var(--color-surface)] hover:border-[var(--color-text)] transition-colors"
                >
                  Open {osWords().settings}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {audioKind === "screen" && (
        <p className="text-xs text-[var(--color-text-muted)] py-3.5">
          Restart Humla after enabling Screen Recording.
        </p>
      )}
    </>
  );
}
