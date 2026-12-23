import { useEffect, useState } from "react";
import { ipc, type PermissionKind, type PermissionStatus, type PermissionsStatus } from "../lib/ipc";
import { systemAudioKind } from "../lib/systemAudio";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

/** What recording uses. The calendar's is asked for in Settings → Calendar. */
type Kind = Exclude<PermissionKind, "calendar">;

const LABEL: Record<Kind, MessageDescriptor> = {
  microphone: msg`Microphone`,
  screen: msg`Screen Recording`,
  systemAudio: msg`System audio`,
  notifications: msg`Notifications`,
};

const HELP: Record<Kind, MessageDescriptor> = {
  microphone: msg`Required to record your voice.`,
  screen: msg`Required to capture system audio (the other side of meetings).`,
  systemAudio: msg`Required to capture the other side of meetings.`,
  notifications: msg`For recordings started from the menu bar or a link.`,
};

function statusLabel(s: PermissionStatus): { text: MessageDescriptor; tone: "ok" | "bad" | "muted" } {
  switch (s) {
    case "granted": return { text: msg({ message: "Granted", comment: "Permission status" }), tone: "ok" };
    case "denied": return { text: msg({ message: "Denied", comment: "Permission status" }), tone: "bad" };
    case "restricted": return { text: msg({ message: "Restricted", comment: "Permission status" }), tone: "bad" };
    case "not_determined": return { text: msg({ message: "Not requested", comment: "Permission status" }), tone: "muted" };
    default: return { text: msg({ message: "Unknown", comment: "Permission status" }), tone: "muted" };
  }
}

export function Permissions() {
  const { t, i18n } = useLingui();
  const [status, setStatus] = useState<PermissionsStatus | null>(null);
  const [busy, setBusy] = useState<Kind | null>(null);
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

  async function request(kind: Kind) {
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

  async function open(kind: Kind) {
    await ipc.permissionsOpenSettings(kind);
  }

  if (!status) return null;
  const audioKind = systemAudioKind(status);

  // Rows, not cards: the settings Section around this draws the card and the
  // hairlines between its children.
  return (
    <>
      {(["microphone", audioKind, "notifications"] as Kind[]).map((kind) => {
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
                <span className="text-sm font-medium">{i18n._(LABEL[kind])}</span>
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
                  {i18n._(s.text)}
                </span>
              </div>
              <p className="text-xs text-[var(--color-text-muted)] mt-1">{i18n._(HELP[kind])}</p>
            </div>
            <div className="flex gap-2 shrink-0">
              {showRequest && (
                <button
                  onClick={() => request(kind)}
                  disabled={blocked}
                  className="px-3 py-1.5 rounded-md text-sm border border-[var(--color-line-visible)] bg-[var(--color-surface)] hover:border-[var(--color-text)] disabled:opacity-50 transition-colors"
                >
                  {asking ? t`Requesting…` : t({ message: "Request", comment: "Button: asks macOS for a permission" })}
                </button>
              )}
              {showOpen && (
                <button
                  onClick={() => open(kind)}
                  className="px-3 py-1.5 rounded-md text-sm border border-[var(--color-line-visible)] bg-[var(--color-surface)] hover:border-[var(--color-text)] transition-colors"
                >
                  <Trans>Open System Settings</Trans>
                </button>
              )}
            </div>
          </div>
        );
      })}
      {audioKind === "screen" && (
        <p className="text-xs text-[var(--color-text-muted)] py-3.5">
          <Trans>Restart Humla after enabling Screen Recording.</Trans>
        </p>
      )}
    </>
  );
}
