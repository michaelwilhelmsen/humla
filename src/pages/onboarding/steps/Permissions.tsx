// Step 2 — Permissions (design/ONBOARDING.md § 2). The microphone gates
// Continue; system audio and notifications never block it. System audio is
// System Audio Recording on macOS 14.2+ and Screen Recording before that, which
// has no prompt of its own (System Settings opens and a focus re-poll picks up
// the switch) and only works after a relaunch through `ipc.relaunchApp`.
import { useEffect, useRef, useState } from "react";
import { ShieldCheck, Mic, MonitorSpeaker, Bell, RotateCw, ArrowRight } from "lucide-react";
import { ipc, type PermissionStatus, type PermissionsStatus } from "../../../lib/ipc";
import { systemAudioKind, systemAudioReady } from "../../../lib/systemAudio";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { StepContext } from "../types";
import { StepShell } from "../StepShell";

type Tone = "ok" | "bad" | "muted";

function pill(status: PermissionStatus): { text: MessageDescriptor; tone: Tone } {
  switch (status) {
    case "granted":
      return { text: msg({ message: "Granted", comment: "Permission status" }), tone: "ok" };
    case "denied":
      return { text: msg({ message: "Denied", comment: "Permission status" }), tone: "bad" };
    case "restricted":
      return { text: msg({ message: "Restricted", comment: "Permission status" }), tone: "bad" };
    case "not_determined":
      return { text: msg({ message: "Not requested", comment: "Permission status" }), tone: "muted" };
    default:
      return { text: msg({ message: "Unknown", comment: "Permission status" }), tone: "muted" };
  }
}

function pillColors(tone: Tone): { color: string; borderColor: string } {
  switch (tone) {
    case "ok":
      return { color: "var(--color-success)", borderColor: "var(--color-success)" };
    case "bad":
      return { color: "var(--color-danger)", borderColor: "var(--color-danger)" };
    default:
      return {
        color: "var(--color-text-muted)",
        borderColor: "var(--color-line-visible)",
      };
  }
}

function StatusPill({ status }: { status: PermissionStatus }) {
  const { i18n } = useLingui();
  const p = pill(status);
  return (
    <span className="nd-chip" style={pillColors(p.tone)}>
      {i18n._(p.text)}
    </span>
  );
}

export function PermissionsStep({ ctx }: { ctx: StepContext }) {
  const { t } = useLingui();
  const [status, setStatus] = useState<PermissionsStatus | null>(null);
  const [busy, setBusy] = useState<"microphone" | "screen" | "systemAudio" | null>(null);
  const [askingNotifications, setAskingNotifications] = useState(false);

  // The restart heuristic's memory. `screenGrantedAtMount` is captured from the
  // FIRST status read; if screen was already granted when we arrived, no restart
  // is ever needed (it took effect on a previous run / relaunch). If it wasn't,
  // and it later flips to granted, `needsRestart` latches true.
  const screenGrantedAtMount = useRef<boolean | null>(null);
  const [needsRestart, setNeedsRestart] = useState(false);

  async function refresh() {
    try {
      const s = await ipc.permissionsStatus();
      // Only Screen Recording needs a relaunch.
      if (systemAudioKind(s) === "systemAudio") {
        setStatus(s);
        return;
      }
      // Record the mount-time screen state exactly once, on the first read.
      if (screenGrantedAtMount.current === null) {
        screenGrantedAtMount.current = s.screen === "granted";
      }
      // Latch the restart requirement: not-granted at mount, granted now.
      if (screenGrantedAtMount.current === false && s.screen === "granted") {
        setNeedsRestart(true);
      }
      setStatus(s);
    } catch {
      // Sidecar may be absent in some build configs — leave prior state intact.
    }
  }

  useEffect(() => {
    // Persist the resume cursor immediately so a relaunch (either our button or
    // System Settings' own "Quit & Reopen") lands back on this step showing the
    // granted state. The shell already writes the cursor when navigating here,
    // but the spec requires the step itself to guarantee it *before* any restart
    // affordance can be reached — so we write through defensively on mount.
    ipc.setSetting("onboarding_step", "permissions").catch((e) => {
      console.warn("[onboarding] failed to persist step:", e);
    });

    // No interval polling — every status call re-spawns the audio-capture
    // sidecar (shared binary, `status` subcommand). macOS only changes TCC
    // state via a trip through System Settings, and returning from there fires
    // the focus event. Mirrors src/components/Permissions.tsx.
    refresh();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  async function requestMic() {
    setBusy("microphone");
    try {
      const s = await ipc.permissionsRequest("microphone");
      setStatus(s);
    } catch {
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function enableScreen() {
    setBusy("screen");
    try {
      // Requesting registers the app in the Screen Recording list (it can't be
      // granted programmatically), then we open System Settings so the user can
      // flip the switch. Returning fires the focus re-poll above.
      const s = await ipc.permissionsRequest("screen");
      setStatus(s);
      if (s.screen !== "granted") {
        await ipc.permissionsOpenSettings("screen");
      }
    } catch {
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function enableSystemAudio() {
    if (status && systemAudioKind(status) === "screen") return enableScreen();
    if (status?.systemAudio === "denied") return openSettings("systemAudio");
    setBusy("systemAudio");
    try {
      setStatus(await ipc.permissionsRequest("systemAudio"));
    } catch {
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function requestNotifications() {
    setAskingNotifications(true);
    try {
      setStatus(await ipc.permissionsRequest("notifications"));
    } catch {
      await refresh();
    } finally {
      setAskingNotifications(false);
    }
  }

  async function openSettings(kind: "microphone" | "systemAudio" | "notifications") {
    try {
      await ipc.permissionsOpenSettings(kind);
    } catch (e) {
      console.warn("[onboarding] failed to open settings:", e);
    }
  }

  async function doRestart() {
    try {
      await ipc.relaunchApp();
    } catch (e) {
      console.warn("[onboarding] relaunch failed:", e);
    }
  }

  // First status read still in flight — keep the shell chrome stable.
  if (!status) {
    return (
      <StepShell
        icon={<ShieldCheck size={26} strokeWidth={1.6} />}
        title={t`Grant recording permissions`}
        subtitle={t`System audio is only needed for remote calls.`}
      />
    );
  }

  const micGranted = status.microphone === "granted";
  const micBlocked =
    status.microphone === "denied" || status.microphone === "restricted";
  const audioKind = systemAudioKind(status);
  const audioStatus = status[audioKind];
  const audioReady = systemAudioReady(status);

  return (
    <StepShell
      icon={<ShieldCheck size={26} strokeWidth={1.6} />}
      title={t`Grant recording permissions`}
      subtitle={t`System audio is only needed for remote calls.`}
    >
      <div className="w-full max-w-md flex flex-col gap-3 text-left">
        {/* Microphone — required */}
        <div className="rounded-[var(--radius)] border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3.5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Mic
                  size={16}
                  strokeWidth={1.8}
                  className="shrink-0 text-[var(--color-text-muted)]"
                />
                <span className="text-sm font-semibold text-[var(--color-text)]">
                  <Trans>Microphone</Trans>
                </span>
                <StatusPill status={status.microphone} />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-muted)]">
                <Trans>Required.</Trans>
              </p>
              {micBlocked && (
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-danger)]">
                  <Trans>
                    Microphone access was declined. Enable it in System Settings,
                    then return here.
                  </Trans>
                </p>
              )}
            </div>
            <div className="shrink-0">
              {micGranted ? null : micBlocked ? (
                <button
                  type="button"
                  onClick={() => openSettings("microphone")}
                  className="nd-btn"
                >
                  <Trans>Open System Settings</Trans>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={requestMic}
                  disabled={busy !== null}
                  className="nd-btn nd-btn-primary"
                >
                  {busy === "microphone" ? t`Requesting…` : t`Allow microphone`}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* System audio — skippable */}
        <div className="rounded-[var(--radius)] border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3.5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <MonitorSpeaker
                  size={16}
                  strokeWidth={1.8}
                  className="shrink-0 text-[var(--color-text-muted)]"
                />
                <span className="text-sm font-semibold text-[var(--color-text)]">
                  <Trans>System audio</Trans>
                </span>
                <StatusPill status={audioStatus} />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-muted)]">
                {audioKind === "systemAudio"
                  ? t`Optional. For the other side of your calls.`
                  : t`macOS bundles system-audio capture under "Screen Recording." Humla uses it to hear the other side of your calls — it never captures your screen.`}
              </p>
            </div>
            <div className="shrink-0">
              {audioStatus !== "granted" && (
                <button
                  type="button"
                  onClick={enableSystemAudio}
                  disabled={busy !== null}
                  className="nd-btn"
                >
                  {busy === "screen"
                    ? t`Opening…`
                    : busy === "systemAudio"
                      ? t`Waiting for macOS…`
                      : audioStatus === "denied" && audioKind === "systemAudio"
                        ? t`Open System Settings`
                        : t`Enable system audio`}
                </button>
              )}
            </div>
          </div>

          {/* Restart affordance — only when a grant during this run needs a
              relaunch to take effect. */}
          {needsRestart && (
            <div
              className="mt-3 rounded-[var(--radius)] px-3 py-3 flex items-start justify-between gap-4"
              style={{ background: "var(--color-accent-soft)" }}
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--color-warning-text)]">
                  <Trans>Restart required</Trans>
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-muted)]">
                  <Trans>
                    System audio was just enabled. Humla needs to restart for it to
                    take effect — you'll return right here.
                  </Trans>
                </p>
              </div>
              <button
                type="button"
                onClick={doRestart}
                className="nd-btn nd-btn-primary shrink-0"
              >
                <RotateCw size={14} strokeWidth={2} />
                <Trans>Restart Humla</Trans>
              </button>
            </div>
          )}
        </div>

        {/* Notifications — optional */}
        <div className="rounded-[var(--radius)] border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3.5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Bell
                  size={16}
                  strokeWidth={1.8}
                  className="shrink-0 text-[var(--color-text-muted)]"
                />
                <span className="text-sm font-semibold text-[var(--color-text)]">
                  <Trans>Notifications</Trans>
                </span>
                <StatusPill status={status.notifications} />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-muted)]">
                <Trans>Optional. For recordings started from the menu bar or a link.</Trans>
              </p>
            </div>
            <div className="shrink-0">
              {status.notifications === "not_determined" ? (
                <button
                  type="button"
                  onClick={requestNotifications}
                  disabled={askingNotifications}
                  className="nd-btn"
                >
                  {askingNotifications ? t`Waiting for macOS…` : t`Allow notifications`}
                </button>
              ) : status.notifications === "denied" ? (
                <button
                  type="button"
                  onClick={() => openSettings("notifications")}
                  className="nd-btn"
                >
                  <Trans>Open System Settings</Trans>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* Continue — gated on microphone, and on a pending restart: letting the
          user walk past the restart would ship them into their first meeting
          with system audio silently broken for this run. */}
      <div className="mt-8 w-full max-w-md flex flex-col items-center gap-3">
        <button
          type="button"
          className="nd-btn nd-btn-primary"
          disabled={!micGranted || needsRestart}
          onClick={ctx.goNext}
        >
          <Trans>Continue</Trans>
          <ArrowRight size={15} strokeWidth={2} />
        </button>

        {!micGranted && (
          <p className="text-xs text-[var(--color-text-muted)] text-center max-w-xs">
            <Trans>Allow microphone access to continue — Humla can't record without it.</Trans>
          </p>
        )}

        {/* Escape hatch: for the impatient, and for the case where relaunch()
            itself fails. Carries its consequence. */}
        {micGranted && needsRestart && (
          <button
            type="button"
            onClick={ctx.goNext}
            className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors text-center max-w-sm leading-relaxed"
          >
            <Trans>Continue without restarting</Trans>
            <span className="block text-[var(--color-text-muted)]">
              <Trans>System audio won't work until you quit and reopen Humla.</Trans>
            </span>
          </button>
        )}

        {/* System-audio skip — carries its consequence. Advances; never blocks. */}
        {micGranted && !audioReady && (
          <button
            type="button"
            onClick={ctx.goNext}
            className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors text-center max-w-sm leading-relaxed"
          >
            <Trans>Skip — I only record in-person meetings.</Trans>
            <span className="block text-[var(--color-text-muted)]">
              <Trans>
                Remote call audio won't be captured. You can enable it later in
                Settings.
              </Trans>
            </span>
          </button>
        )}
      </div>
    </StepShell>
  );
}
