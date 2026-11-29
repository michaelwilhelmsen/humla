import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getVersion } from "@tauri-apps/api/app";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { ipc } from "../../../lib/ipc";
import { emitDeveloperModeChange } from "../../../lib/useDeveloperMode";
import { Btn } from "../components/Btn";
import { Row, Section } from "../components/Section";
import { Toggle } from "../components/Toggle";
import { ManagedRow } from "../ManagedRow";
import { policySource, useDevicePolicy } from "../../../lib/orgPolicy";
import { osWords } from "../../../lib/platform";

const REPO_URL = "https://github.com/michaelwilhelmsen/humla";

/** Anonymous usage counters, deliberately placed directly under the Privacy claim
 *  rather than tucked into another tab. The claim and its one exception belong on
 *  the same screen — a promise stated in one place and qualified somewhere else is
 *  the shape that erodes trust.
 *
 *  It owns its own read/write instead of going through the settings map, because
 *  UNSET is a real third state: it means the install predates this feature and was
 *  never enrolled. Unset and "false" both render as off, but only an explicit "true"
 *  ever sends, so an older install stays silent until the person reading this row
 *  turns it on. */
function UsageCountersRow() {
  const [on, setOn] = useState<boolean | null>(null);
  const managed = policySource(useDevicePolicy(), "telemetry_off");

  useEffect(() => {
    let cancelled = false;
    ipc
      .getSetting("telemetry_enabled")
      .then((v) => {
        if (!cancelled) setOn(v === "true");
      })
      .catch(() => {
        if (!cancelled) setOn(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (managed) {
    return (
      <ManagedRow
        label="Send anonymous usage counters"
        source={managed.source}
        reason={managed.reason}
        control={<Toggle checked={false} onChange={() => {}} label="Send anonymous usage counters" disabled />}
      />
    );
  }

  return (
    <Row
      label="Send anonymous usage counters"
      description="Counts first launch and whether you finished setup. No identifier, no account, nothing about your notes or recordings — they are stored as plain daily tallies."
      control={
        <Toggle
          checked={on === true}
          onChange={(next) => {
            setOn(next);
            void ipc.setSetting("telemetry_enabled", next ? "true" : "false");
          }}
          label="Send anonymous usage counters"
        />
      }
    />
  );
}

// Number of taps on the version number required to enable developer
// mode. Borrowed from the Android pattern — quietly discoverable, no UI
// chrome cluttering the About tab for everyone else.
const TAPS_TO_ENABLE_DEV_MODE = 7;
const TAP_RESET_MS = 3000;

export function AboutTab() {
  const navigate = useNavigate();
  const [version, setVersion] = useState<string>("");
  const [dataDir, setDataDir] = useState<string>("");
  const [devMode, setDevMode] = useState<boolean>(false);
  const [tapCount, setTapCount] = useState<number>(0);
  const [tapHint, setTapHint] = useState<string>("");
  const tapResetTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    getVersion()
      .then((v) => {
        if (!cancelled) setVersion(v);
      })
      .catch(() => {
        if (!cancelled) setVersion("?");
      });
    ipc.appDataDir()
      .then((d) => {
        if (!cancelled) setDataDir(d);
      })
      .catch(() => {
        if (!cancelled) setDataDir("");
      });
    ipc.getSetting("developer_mode")
      .then((v) => {
        if (!cancelled) setDevMode(v === "true");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (tapResetTimer.current !== null) {
        window.clearTimeout(tapResetTimer.current);
      }
    };
  }, []);

  async function handleVersionTap() {
    if (devMode) return;
    const next = tapCount + 1;
    setTapCount(next);
    if (tapResetTimer.current !== null) {
      window.clearTimeout(tapResetTimer.current);
    }
    if (next >= TAPS_TO_ENABLE_DEV_MODE) {
      setTapCount(0);
      setTapHint("");
      setDevMode(true);
      await ipc.setSetting("developer_mode", "true");
      emitDeveloperModeChange(true);
      return;
    }
    // Show the hint only once the user has clearly started tapping —
    // a single accidental click on the version number shouldn't reveal
    // the easter egg.
    if (next >= 3) {
      const remaining = TAPS_TO_ENABLE_DEV_MODE - next;
      setTapHint(`${remaining} more tap${remaining === 1 ? "" : "s"} to enable developer mode`);
    }
    tapResetTimer.current = window.setTimeout(() => {
      setTapCount(0);
      setTapHint("");
    }, TAP_RESET_MS);
  }

  async function disableDevMode() {
    setDevMode(false);
    await ipc.setSetting("developer_mode", "false");
    emitDeveloperModeChange(false);
  }

  return (
    <>
      <Section title="Humla">
        <Row label="Version">
          <div
            className="text-sm cursor-default select-none inline-block"
            onClick={handleVersionTap}
          >
            {version || "—"}
          </div>
          {tapHint && (
            <p className="text-xs text-[var(--color-text-muted)] mt-1">
              {tapHint}
            </p>
          )}
          {devMode && (
            <p className="text-xs text-[var(--color-text-muted)] mt-1">
              Developer mode is on.{" "}
              <button
                type="button"
                onClick={disableDevMode}
                className="underline hover:text-[var(--color-text)]"
              >
                Turn off
              </button>
            </p>
          )}
          <p className="text-xs text-[var(--color-text-muted)] mt-2">
            Checked on launch, or from <code>Humla → Check for Updates…</code>.
          </p>
        </Row>
        <Row label="Source code">
          <button
            type="button"
            onClick={() => openExternal(REPO_URL)}
            className="text-sm underline hover:text-[var(--color-text)] text-left"
          >
            {REPO_URL}
          </button>
        </Row>
        <Row label="License">
          <div className="text-sm">MIT</div>
          <p className="text-xs text-[var(--color-text-muted)] mt-2">
            Open source. Use, modify, and share freely. See the LICENSE
            file in the repo for the full text.
          </p>
        </Row>
        <Row label="Privacy">
          <p className="text-sm">No tracking, no profiles, no third-party analytics.</p>
          <p className="text-xs text-[var(--color-text-muted)] mt-2">
            Your notes, audio, and transcripts stay on your {osWords().device}. Cloud
            transcription / summarisation only sends data to OpenAI when
            you explicitly select cloud providers.
          </p>
        </Row>
        <UsageCountersRow />
      </Section>

      <Section title="Storage">
        <Row label="Data directory">
          <div className="flex items-center gap-2">
            <code className="nd-code px-2 py-1 rounded bg-[var(--color-pill-hover)] flex-1 break-all">
              {dataDir || "—"}
            </code>
            <Btn onClick={() => dataDir && ipc.openInFinder(dataDir)} disabled={!dataDir}>
              Open in {osWords().fileManager}
            </Btn>
          </div>
          <p className="text-xs text-[var(--color-text-muted)] mt-2">
            Back up <code>notes.sqlite</code> to move your library to another {osWords().device}.
          </p>
        </Row>
      </Section>

      <Section title="Setup">
        <Row label="Setup assistant">
          <Btn onClick={() => navigate("/onboarding")}>Run setup again</Btn>
        </Row>
      </Section>
    </>
  );
}
