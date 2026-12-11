import { useEffect, useState } from "react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Permissions } from "../../../components/Permissions";
import { ipc, type StoredAudioStats } from "../../../lib/ipc";
import { formatBytes } from "../components/format";
import { HotkeyField } from "../components/HotkeyField";
import { LaunchAtLoginField } from "../components/LaunchAtLoginField";
import { Row, Section } from "../components/Section";
import { Toggle } from "../components/Toggle";
import { Disclosure } from "../components/Disclosure";
import { ThresholdRow } from "../components/ThresholdRow";
import type { SettingsHook } from "../useSettings";
import { retainsAudio } from "../../../lib/audioGate";
import { detectsMeetings } from "../../../lib/meetingDetection";
import { policySource, useWorkspaceScope, useOrgPolicy } from "../../../lib/orgPolicy";
import { ManagedRow } from "../ManagedRow";

// Recording section: capture permissions, audio retention, and menu-bar mode
// (#21) — the triggers that start a recording from outside the window.
export function RecordingSection({
  s,
  update,
}: Pick<SettingsHook, "s" | "update">) {
  const { t } = useLingui();
  const policy = useOrgPolicy();
  const workspaceScope = useWorkspaceScope();
  const audioManaged = policySource(policy, "audio_forbidden");
  const keeping = retainsAudio(s.keep_audio, policy.audio_forbidden);
  const manualTranscription = s.transcribe_manually === "true";
  const closeToTray = s.close_to_tray === "true";
  const keepAwake = s.keep_awake !== "false";
  const detectMeetings = s.auto_detect_meetings !== "false";
  const detectionSupported = useMeetingDetectionSupported();
  return (
    <>
      <Section title={t`Permissions`}>
        <Permissions />
      </Section>

      <Section title={t`Audio retention`} scope={workspaceScope}>
        {audioManaged ? (
          <ManagedRow
            label={t`Keep recorded audio`}
            source={audioManaged.source}
            reason={audioManaged.reason}
            control={<Toggle label={t`Keep recorded audio`} checked={false} onChange={() => {}} disabled />}
          />
        ) : (
          <Row
            label={t`Keep recorded audio`}
            // The copy states which regime is in force; off names its cost.
            description={
              keeping
                ? t`For playback and speaker re-detection. About 2 MB per minute per source.`
                : t`Transcript only. No playback or speaker re-detection.`
            }
            control={
              <Toggle
                label={t`Keep recorded audio`}
                checked={keeping}
                onChange={(on) => update("keep_audio", on ? "true" : "false")}
              />
            }
          />
        )}
        {/* Progressive disclosure, not a disabled control (#146): deferring
            transcription only makes sense when the audio survives the
            recording, so with retention off there is nothing here to explain
            — and a greyed-out switch would invite the user to wonder why.
            `keep_audio` also gates it in the backend
            (`sessions::defer_transcription`), so turning retention off doesn't
            silently leave a regime running that the UI no longer shows. */}
        {keeping && (
          <Row
            label={t`Transcribe manually`}
            description={t`Lighter on your Mac while recording.`}
            control={
              <Toggle
                label={t`Transcribe manually`}
                checked={manualTranscription}
                onChange={(on) =>
                  update("transcribe_manually", on ? "true" : "false")
                }
              />
            }
          />
        )}
        <StoredAudioCleanup />
      </Section>

      <Section title={t`Power`}>
        <Row
          label={t`Keep Mac awake while recording`}
          description={t`Stops your Mac from going to sleep during a recording.`}
          control={
            <Toggle
              label={t`Keep Mac awake while recording`}
              checked={keepAwake}
              onChange={(on) => update("keep_awake", on ? "true" : "false")}
            />
          }
        />
      </Section>

      <Section title={t`Meetings`}>
        <Row
          label={t`Detect meetings`}
          description={
            detectionSupported === false
              ? t`Needs macOS 14 or later.`
              : t`Sees when a meeting app uses the microphone, never what it hears.`
          }
          control={
            <Toggle
              label={t`Detect meetings`}
              checked={detectionSupported === true && detectMeetings}
              disabled={detectionSupported !== true}
              onChange={(on) => update("auto_detect_meetings", on ? "true" : "false")}
            />
          }
        />
      </Section>

      <Section title={t`Menu bar`}>
        <Row
          label={t`Open at login`}
          description={t`Starts in the menu bar, without a window. If Humla is in Login Items in System Settings, remove it there.`}
          control={<LaunchAtLoginField />}
        />
        <Row
          label={t`Keep running in the menu bar`}
          // Off by default, so closing the window still quits until the user
          // opts in — and the copy states which of the two regimes is in force
          // rather than describing the switch.
          description={
            closeToTray
              ? t`Closing the window keeps Humla in the menu bar.`
              : t`Closing the window quits Humla.`
          }
          control={
            <Toggle
              label={t`Keep running in the menu bar`}
              checked={closeToTray}
              onChange={(on) => update("close_to_tray", on ? "true" : "false")}
            />
          }
        />
        <Row
          label={t`Record shortcut`}
          description={t`Start and stop a recording from any app.`}
          control={<HotkeyField />}
        />
      </Section>

      <Disclosure label={t`Advanced`} className="pb-6" contentClassName="mt-4">
        <Section title={t`Audio`}>
          <ThresholdRow
            label={t`Silence RMS threshold`}
            description={t`Quieter audio is skipped. Too high cuts quiet speech. Default 0.008.`}
            value={s.silence_rms_threshold}
            placeholder="0.008"
            onChange={(v) => update("silence_rms_threshold", v)}
          />
        </Section>
      </Disclosure>
    </>
  );
}

// `null` until the backend answers.
function useMeetingDetectionSupported(): boolean | null {
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void detectsMeetings().then((ok) => {
      if (!cancelled) setSupported(ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return supported;
}

// Turning the toggle off is going-forward only — existing notes keep their
// audio, since silently deleting a user's recordings on a settings change
// would be worse than the dishonesty #24 fixes. This is the explicit action
// for what's already on disk.
//
// Two-step inline confirm: Tauri's webview no-ops window.confirm (it would
// deadlock the main thread), and the deletion is irreversible, so the armed
// state spells out the count.
function StoredAudioCleanup() {
  const { t } = useLingui();
  const [stats, setStats] = useState<StoredAudioStats | null>(null);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ipc.storedAudioStats()
      .then((next) => {
        if (!cancelled) setStats(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await ipc.deleteStoredAudio();
      setDone(true);
      setArmed(false);
      setStats(await ipc.storedAudioStats().catch(() => null));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  // Nothing stored → no dangling affordance, except right after a sweep where
  // the confirmation is the whole point of having clicked.
  if (!stats || stats.notes === 0) {
    if (!done) return null;
    return (
      <Row label={t`Stored audio`}>
        <p className="text-xs text-[var(--color-text-muted)]">
          <Trans>No audio stored.</Trans>
        </p>
      </Row>
    );
  }

  return (
    <Row
      label={t`Stored audio`}
      description={t`${plural(stats.notes, { one: "# note", other: "# notes" })} · ${formatBytes(stats.bytes)}. Transcripts stay.`}
      control={
        <div className="flex flex-col items-end gap-1">
          {armed ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="nd-btn"
                onClick={() => setArmed(false)}
                disabled={busy}
              >
                <Trans>Cancel</Trans>
              </button>
              {/* Inline style, not a text-* utility: `.nd-btn` is unlayered, so
                  it wins the cascade over Tailwind's layered utilities and the
                  destructive red silently doesn't render. Same pattern as the
                  Sidebar's delete confirm. */}
              <button
                type="button"
                className="nd-btn"
                style={{ color: "var(--color-danger)" }}
                onClick={remove}
                disabled={busy}
              >
                {busy ? t`Deleting…` : t`${plural(stats.files, { one: "Delete # file", other: "Delete # files" })}`}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="nd-btn"
              onClick={() => setArmed(true)}
            >
              <Trans>Delete stored audio…</Trans>

            </button>
          )}
          {error && (
            <p className="text-xs text-[var(--color-danger)]">{error}</p>
          )}
        </div>
      }
    />
  );
}
