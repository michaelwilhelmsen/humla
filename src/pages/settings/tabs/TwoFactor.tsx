import { useCallback, useState } from "react";
import { msg, plural } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { save } from "@tauri-apps/plugin-dialog";
import {
  cloudApi,
  cloudError,
  joinNames,
  useCloudStore,
  type SecondFactor,
  type TwoFactorSetup,
} from "../../../lib/cloud";
import { TwoFactorCodeForm } from "../../../components/TwoFactorCodeForm";
import { Row, Section } from "../components/Section";
import { Btn } from "../components/Btn";
import { Modal } from "../components/Modal";
import { ValuePill } from "../components/ValuePill";

const inputCls =
  "w-full text-sm px-3 py-2 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors";

type FlowKind = "enable" | "replace" | "codes" | "disable";

const FLOW_TITLE: Record<FlowKind, MessageDescriptor> = {
  enable: msg`Turn on two-factor authentication`,
  replace: msg`Replace your authenticator app`,
  codes: msg`New recovery codes`,
  disable: msg`Turn off two-factor authentication`,
};

const CONFIRM_LABEL: Record<Exclude<FlowKind, "enable">, MessageDescriptor> = {
  replace: msg`Continue`,
  codes: msg`Make new codes`,
  disable: msg`Turn off`,
};

// Settings → Account → Two-factor authentication. Shown only on a
// server that offers it.
export function TwoFactorSection() {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const [flow, setFlow] = useState<FlowKind | null>(null);
  const closeFlow = useCallback(() => setFlow(null), []);
  const tf = status.two_factor;
  if (!status.logged_in || !tf?.available) return null;

  const locked = (status.locked_workspaces ?? []).map((w) => w.name);
  const requiredBy = tf.required_by.map((w) => w.name);
  const left = tf.recovery_codes_left;
  const requiredNames = joinNames(requiredBy);
  const lockedNames = joinNames(locked);

  return (
    <Section title={t`Two-factor authentication`}>
      {tf.enabled ? (
        <>
          <Row
            label={t`Authenticator app`}
            control={
              <ValuePill color="var(--color-success)">
                <Trans comment="Status: two-factor authentication is turned on">On</Trans>
              </ValuePill>
            }
          />
          <Row
            label={t`Recovery codes`}
            description={
              left === 0
                ? t`No recovery codes left. Make new ones in case you lose your phone.`
                : t`${plural(left, { one: "# left. Each works once.", other: "# left. Each works once." })}`
            }
            control={
              <Btn onClick={() => setFlow("codes")}>
                <Trans>New codes…</Trans>
              </Btn>
            }
          />
          <Row
            label={t`Replace authenticator`}
            description={t`The old app stops working.`}
            control={
              <Btn onClick={() => setFlow("replace")}>
                <Trans>Replace…</Trans>
              </Btn>
            }
          />
          <Row
            label={t`Turn off`}
            description={
              requiredBy.length > 0
                ? t`${plural(requiredBy.length, {
                    one: `${requiredNames} requires it, so it stays on while you're a member.`,
                    other: `${requiredNames} require it, so it stays on while you're a member.`,
                  })}`
                : t`Sign in with your password alone.`
            }
            control={
              <Btn onClick={() => setFlow("disable")} disabled={requiredBy.length > 0}>
                <Trans>Turn off…</Trans>
              </Btn>
            }
          />
        </>
      ) : (
        <>
          {locked.length > 0 && (
            <div className="py-3.5">
              <div className="rounded-md border border-[var(--color-warning)] bg-[var(--color-pill-hover)] px-3 py-2 text-xs">
                {t`${plural(locked.length, {
                  one: `${lockedNames} requires two-factor authentication. Turn it on to open it.`,
                  other: `${lockedNames} require two-factor authentication. Turn it on to open them.`,
                })}`}
              </div>
            </div>
          )}
          <Row
            label={t`Authenticator app`}
            control={
              <Btn onClick={() => setFlow("enable")}>
                <Trans>Turn on…</Trans>
              </Btn>
            }
          />
        </>
      )}
      {flow && <TwoFactorFlow kind={flow} onClose={closeFlow} />}
    </Section>
  );
}

function TwoFactorFlow({ kind, onClose }: { kind: FlowKind; onClose: () => void }) {
  const { t, i18n } = useLingui();
  const refresh = useCloudStore((s) => s.refresh);
  const [stage, setStage] = useState<"confirm" | "scan" | "codes">("confirm");
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function step(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      const failure = cloudError(e);
      // A setup left too long is gone; starting it again needs the password.
      if (failure.reason === "setup_expired") setStage("confirm");
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  // Whatever stage it ends on, the account may have changed under the section.
  // Stable, because Modal moves focus into the dialog whenever its onClose changes.
  const close = useCallback(() => {
    void refresh();
    onClose();
  }, [refresh, onClose]);

  const confirm = (factor: SecondFactor | null) =>
    step(async () => {
      if (kind === "enable" || kind === "replace") {
        setSetup(await cloudApi.twoFactorSetup(password, factor));
        setStage("scan");
      } else if (kind === "codes" && factor) {
        setCodes(await cloudApi.twoFactorRecoveryCodes(password, factor));
        setStage("codes");
      } else if (kind === "disable" && factor) {
        await cloudApi.twoFactorDisable(password, factor);
        close();
      }
    });

  const link = (factor: SecondFactor) =>
    step(async () => {
      if (!("code" in factor)) return;
      setCodes(await cloudApi.twoFactorEnable(factor.code));
      setStage("codes");
    });

  return (
    <Modal open onClose={close} title={i18n._(FLOW_TITLE[kind])} size="sm">
      <div className="flex flex-col gap-4">
        {stage === "confirm" && (
          <>
            <p className="text-sm text-[var(--color-text-muted)]">
              {kind === "enable"
                ? t`Enter your password to start. You'll need an authenticator app on your phone, like 1Password, Google Authenticator, Apple Passwords or Authy.`
                : t`Enter your password, and a code from your authenticator app or one of your recovery codes.`}
            </p>
            <input
              className={inputCls}
              type="password"
              aria-label={t`Password`}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && kind === "enable" && password && confirm(null)}
            />
            {kind === "enable" ? (
              <>
                {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
                <div>
                  <button
                    type="button"
                    onClick={() => confirm(null)}
                    disabled={busy || !password}
                    className="nd-btn nd-btn-primary"
                  >
                    {busy ? t`Checking…` : t`Continue`}
                  </button>
                </div>
              </>
            ) : (
              <TwoFactorCodeForm
                busy={busy}
                error={error}
                disabled={!password}
                autoFocus={false}
                submitLabel={i18n._(CONFIRM_LABEL[kind])}
                onSubmit={(factor) => void confirm(factor)}
              />
            )}
          </>
        )}

        {stage === "scan" && setup && (
          <>
            <p className="text-sm text-[var(--color-text-muted)]">
              <Trans>Scan this with your authenticator app, then enter the code it shows.</Trans>
            </p>
            {setup.qr && <QrImage qr={setup.qr} />}
            <div className="flex flex-col gap-1">
              <span className="text-xs text-[var(--color-text-muted)]">
                <Trans>Can't scan it? Enter this key instead:</Trans>
              </span>
              <code className="nd-code text-sm select-all break-all">{groupKey(setup.secret)}</code>
            </div>
            <TwoFactorCodeForm
              busy={busy}
              error={error}
              allowRecovery={false}
              submitLabel={kind === "enable" ? t`Turn on` : t`Use this app`}
              onSubmit={(factor) => void link(factor)}
            />
          </>
        )}

        {stage === "codes" && <RecoveryCodes codes={codes} onDone={close} />}
      </div>
    </Modal>
  );
}

/** The secret in groups of four, as authenticator apps ask for it. */
function groupKey(secret: string): string {
  return (secret.match(/.{1,4}/g) ?? []).join(" ");
}

function QrImage({ qr }: { qr: { size: number; path: string } }) {
  const { t } = useLingui();
  const quiet = 4;
  const side = qr.size + quiet * 2;
  // Scanners need dark modules on a light ground, whatever the theme.
  return (
    <svg
      role="img"
      aria-label={t`QR code for your authenticator app`}
      viewBox={`${-quiet} ${-quiet} ${side} ${side}`}
      shapeRendering="crispEdges"
      className="w-44 h-44 self-center rounded-md"
    >
      <rect x={-quiet} y={-quiet} width={side} height={side} fill="#ffffff" />
      <path d={qr.path} fill="#000000" />
    </svg>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useLingui();
  const [note, setNote] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setNote(t`Copied.`);
    } catch {
      setNote(t`Couldn't copy. Select the codes and copy them yourself.`);
    }
  }

  async function saveToFile() {
    try {
      const path = await save({
        defaultPath: t`Humla recovery codes.txt`,
        filters: [{ name: t({ message: "Text", comment: "File type in the save dialog: plain text" }), extensions: ["txt"] }],
      });
      if (!path) return;
      await cloudApi.saveRecoveryCodes(path, codes);
      setNote(t`Saved.`);
    } catch (e) {
      setNote(cloudError(e).message);
    }
  }

  return (
    <>
      <p className="text-sm text-[var(--color-text-muted)]">
        <Trans>
          Keep these somewhere safe. Each one signs you in once if you lose your phone, and this is
          the only time they're shown.
        </Trans>
      </p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-code text-sm select-all">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      {note && <p className="text-xs text-[var(--color-text-muted)]">{note}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onDone} className="nd-btn nd-btn-primary">
          <Trans>Done</Trans>
        </button>
        <Btn onClick={copy}>
          <Trans>Copy</Trans>
        </Btn>
        <Btn onClick={saveToFile}>
          <Trans>Save…</Trans>
        </Btn>
      </div>
    </>
  );
}
