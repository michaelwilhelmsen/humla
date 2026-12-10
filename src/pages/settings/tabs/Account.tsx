import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Cloud, CloudOff, LogOut } from "lucide-react";
import { cloudApi, useCloudStore, HUMLA_CLOUD_URL } from "../../../lib/cloud";
import { useCloudSignIn } from "../../../lib/useCloudSignIn";
import { TwoFactorCodeForm } from "../../../components/TwoFactorCodeForm";
import { MicrosoftSignIn } from "../../../components/MicrosoftSignIn";
import { TwoFactorSection } from "./TwoFactor";
import { OrgInviteCard } from "../../../components/OrgInviteCard";
import { Row, Section } from "../components/Section";
import { Btn } from "../components/Btn";
import { ValuePill } from "../components/ValuePill";
import { Toggle } from "../components/Toggle";
import type { SettingsHook } from "../useSettings";
import { ManagedRow } from "../ManagedRow";
import { MANAGED_SOURCE, sourceName, usePolicyGroups } from "../../../lib/orgPolicy";
import { intlLocale } from "../../../lib/locale";

const inputCls =
  "w-full text-sm px-3 py-2 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors";

// Policies stay in force after sign-out, so the list shows in every state.
// Each organisation's rules apply to its own departments; a managed profile's
// to every workspace.
export function PoliciesSection() {
  const { t } = useLingui();
  const groups = usePolicyGroups();
  const status = useCloudStore((s) => s.status);
  if (groups.length === 0) return null;
  const known = [...status.workspaces, ...(status.locked_workspaces ?? [])];
  const departments = (g: { workspaces: string[]; everyWorkspace: boolean }) =>
    g.everyWorkspace
      ? t`Every workspace`
      : g.workspaces.map((id) => known.find((w) => w.id === id)?.name).filter(Boolean).join(", ");
  return (
    <Section title={t`Policies`}>
      {groups.map((g) => (
        <div key={g.key}>
          <p className="pt-3.5 text-xs text-[var(--color-text-muted)]">
            {[sourceName(g.source), departments(g)]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="flex flex-col divide-y divide-[var(--color-line)]">
            {g.rows.map((r) => (
              <ManagedRow
                key={r.key}
                label={r.label}
                source={r.source}
                reason={r.reason}
                control={<ValuePill>{r.value}</ValuePill>}
              />
            ))}
          </div>
        </div>
      ))}
    </Section>
  );
}

export function InvitesSection() {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const invites = status.logged_in ? (status.invites ?? []) : [];
  if (invites.length === 0) return null;
  return (
    <Section title={t`Invitations`}>
      {invites.map((invite) => (
        <OrgInviteCard key={invite.id} invite={invite} />
      ))}
    </Section>
  );
}

function ServerRow({ url, managed }: { url: string; managed?: boolean }) {
  const { t } = useLingui();
  const value = <ValuePill>{url}</ValuePill>;
  return managed ? (
    <ManagedRow label={t`Server`} source={MANAGED_SOURCE} reason="" control={value} />
  ) : (
    <Row label={t`Server`} control={value} />
  );
}

// Account section: connect to a Humla Cloud server, sign in/out. The server
// URL + credentials drive everything else (workspace management renders
// below, from Organization.tsx, once signed in). Local-only use needs none
// of this — it's entirely opt-in.
export function AccountTab({ s, update }: Pick<SettingsHook, "s" | "update">) {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const refresh = useCloudStore((s) => s.refresh);

  const [serverUrl, setServerUrl] = useState(status.base_url);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const auth = useCloudSignIn(email);

  // A session that ended by itself names its account, so the form can ask the
  // user back without them retyping it. Status arrives after the first render.
  const signedOutEmail = status.signed_out_email;
  useEffect(() => {
    if (signedOutEmail) setEmail((current) => current || signedOutEmail);
  }, [signedOutEmail]);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      await cloudApi.configure(serverUrl.trim());
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  // One-click path for downloaders: point at the hosted Humla Cloud and continue
  // to sign in / create an account — no URL to type.
  async function useHumlaCloud() {
    setBusy(true);
    setError(null);
    try {
      // Don't mirror the URL into the self-hosted input — that field is for
      // custom servers only; the hosted URL showing up there reads as a bug.
      await cloudApi.configure(HUMLA_CLOUD_URL);
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    if (await auth.signIn(email.trim(), password)) setPassword("");
  }

  async function signUp() {
    if (await auth.signUp(email.trim(), password, name.trim())) setPassword("");
  }

  async function resendVerification() {
    setBusy(true);
    setVerifyMsg(null);
    try {
      await cloudApi.resendVerification();
      setVerifyMsg(t`Verification email sent — check your inbox.`);
    } catch (e) {
      setVerifyMsg(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function forgotPassword() {
    const addr = email.trim();
    if (!addr) {
      setResetMsg(t`Enter your email above first, then try again.`);
      return;
    }
    setBusy(true);
    setResetMsg(null);
    try {
      await cloudApi.requestPasswordReset(addr);
      // The server answers 204 even for unknown addresses (no account
      // enumeration), so this only promises the request went out.
      setResetMsg(t`Password reset email sent to ${addr} — check your inbox.`);
    } catch (e) {
      setResetMsg(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await cloudApi.logout();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await cloudApi.logout();
      await cloudApi.configure("");
      setServerUrl("");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  // Signed in ----------------------------------------------------------------
  // (The active workspace is shown and managed in the Workspace section
  // rendered below this one — not duplicated here.)
  if (status.logged_in && status.user) {
    return (
      <>
        <Section title={t`Account`}>
          <div className="flex items-center justify-between gap-3 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="shrink-0 grid place-items-center w-10 h-10 rounded-full bg-[var(--color-pill-hover)] text-[var(--color-text-muted)]">
                <Cloud size={18} strokeWidth={1.5} />
              </div>
              <div className="min-w-0">
                <div className="text-sm truncate">{status.user.name || status.user.email}</div>
                <div className="text-xs text-[var(--color-text-muted)] truncate">{status.user.email}</div>
              </div>
            </div>
            <Btn onClick={signOut} disabled={busy}>
              <span className="inline-flex items-center gap-1.5">
                <LogOut size={14} strokeWidth={1.5} /> <Trans>Sign out</Trans>
              </span>
            </Btn>
          </div>
          {!status.user.verified && (
            <div className="py-3.5">
              <div className="rounded-md border border-[var(--color-warning)] bg-[var(--color-pill-hover)] px-3 py-2 text-xs flex flex-col gap-2">
                <div>
                  <span style={{ color: "var(--color-warning)" }}>⚠</span>{" "}
                  <Trans>Email not verified. Team invites wait until it is.</Trans>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Btn onClick={resendVerification} disabled={busy}>
                    {busy ? t`Sending…` : t`Resend verification email`}
                  </Btn>
                  {verifyMsg && <span className="text-[var(--color-text-muted)]">{verifyMsg}</span>}
                </div>
              </div>
            </div>
          )}
          <ServerRow url={status.base_url} managed={status.server_managed} />
          <Row
            label={t`Upload recording audio`}
            description={t`Transcripts and summaries always sync. Off keeps audio on this Mac. Personal notes never leave it.`}
            control={
              <Toggle
                label={t`Upload recording audio`}
                checked={s.sync_audio !== "false"}
                onChange={(on) => update("sync_audio", on ? "true" : "false")}
              />
            }
          />
          {!status.server_managed && (
            <Row
              label={t`Disconnect server`}
              description={t`Signs you out. Your notes stay on this Mac.`}
              control={
                <Btn onClick={disconnect} disabled={busy} aria-label={t`Disconnect server`}>
                  <span className="inline-flex items-center gap-1.5">
                    <CloudOff size={14} strokeWidth={1.5} /> <Trans>Disconnect</Trans>
                  </span>
                </Btn>
              }
            />
          )}
        </Section>
        <TwoFactorSection />
      </>
    );
  }

  // Signing in, second step: the code from the authenticator app ------------
  if (status.configured && auth.step === "code") {
    return (
      <Section title={t`Two-factor authentication`}>
        <ServerRow url={status.base_url} managed={status.server_managed} />
        <div className="py-3.5">
          <TwoFactorCodeForm
            busy={auth.busy}
            error={auth.error}
            onSubmit={(factor) => void auth.verify(factor).then((ok) => ok && setPassword(""))}
            onBack={auth.back}
          />
        </div>
      </Section>
    );
  }

  // Configured but signed out ------------------------------------------------
  if (status.configured) {
    const isSignup = mode === "signup";
    const submit = isSignup ? signUp : signIn;
    const canSubmit = !!email.trim() && !!password && (!isSignup || !!name.trim());
    const toggleMode = () => {
      setMode(isSignup ? "signin" : "signup");
      auth.setError(null);
    };
    const formBusy = busy || auth.busy;
    return (
      <Section title={isSignup ? t`Create account` : t`Sign in`}>
        {!isSignup && signedOutEmail && (
          <div className="py-3.5 text-xs text-[var(--color-text-muted)]">
            <Trans>Your session has ended. Sign in again to keep syncing.</Trans>
          </div>
        )}
        <ServerRow url={status.base_url} managed={status.server_managed} />
        {isSignup && (
          <Row label={t`Name`}>
            <input className={inputCls} type="text" autoComplete="name" value={name}
              onChange={(e) => setName(e.target.value)} placeholder={t`Your name`} />
          </Row>
        )}
        <Row label={t`Email`}>
          <input className={inputCls} type="email" autoComplete="username" value={email}
            onChange={(e) => setEmail(e.target.value)} onBlur={auth.emailBlurred}
            placeholder="you@example.com" />
        </Row>
        <Row label={t`Password`}>
          <input className={inputCls} type="password"
            autoComplete={isSignup ? "new-password" : "current-password"} value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && canSubmit && submit()}
            placeholder={isSignup ? t`At least 8 characters` : "••••••••"} />
        </Row>
        <div className="py-3.5 flex flex-col gap-3">
          {(auth.error || error) && (
            <div className="text-xs text-[var(--color-danger)]">{auth.error || error}</div>
          )}
          <div className="flex gap-2">
            <Btn onClick={submit} disabled={formBusy || !canSubmit}>
              {auth.busy && !auth.waitingForMicrosoft
                ? (isSignup ? t`Creating…` : t`Signing in…`)
                : isSignup ? t`Create account` : t`Sign in`}
            </Btn>
            {!status.server_managed && (
              <Btn onClick={disconnect} disabled={formBusy}>
                <Trans>Change server</Trans>
              </Btn>
            )}
          </div>
          <MicrosoftSignIn auth={auth} />
          <div className="flex items-center gap-4">
            <button type="button" onClick={toggleMode}
              className="text-xs text-[var(--color-interactive)] hover:underline">
              {isSignup ? t`Already have an account? Sign in` : t`Need an account? Create one`}
            </button>
            {!isSignup && (
              <button type="button" onClick={forgotPassword} disabled={busy}
                className="text-xs text-[var(--color-interactive)] hover:underline disabled:opacity-50">
                <Trans>Forgot password?</Trans>
              </button>
            )}
          </div>
          {resetMsg && (
            <div className="text-xs text-[var(--color-text-muted)]">{resetMsg}</div>
          )}
        </div>
      </Section>
    );
  }

  // Not configured -----------------------------------------------------------
  const seatPrice = new Intl.NumberFormat(intlLocale(), {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(5);
  return (
    <Section title={t`Connect to sync`}>
      <div className="py-3.5 flex flex-col gap-3">
        <p className="text-sm text-[var(--color-text-muted)]">
          <Trans>Humla works fully offline. Your notes always live on your Mac first.</Trans>
        </p>
        {error && <div className="text-xs text-[var(--color-danger)]">{error}</div>}
        {/* Humla Cloud pitch: the one place the hosted offer gets to sell
            itself — accent-washed so it stands out from the surrounding
            settings chrome without shouting. */}
        {/* Borderless, matching the create-team-workspace sheet's pitch panel —
            the same element, and two of them styled differently reads as a bug.
            The onboarding SELECTION cards keep their accent border: there it
            distinguishes the chosen card from the unchosen, so it is state
            rather than decoration. */}
        <div className="rounded-lg bg-[var(--color-accent-soft)] p-4 flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <Cloud size={15} strokeWidth={1.7} /> Humla Cloud
          </div>
          <p className="text-sm text-[var(--color-text-muted)]">
            <Trans>
              Share notes across your team — synced to every device, backed up,
              and ready for teammates.
            </Trans>
          </p>
          <div className="flex items-baseline gap-1.5 pt-1">
            <span className="text-2xl font-semibold tracking-tight">{seatPrice}</span>
            <span className="text-xs text-[var(--color-text-muted)]">
              <Trans>per seat, per month</Trans>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1.5">
            <button
              type="button"
              onClick={useHumlaCloud}
              disabled={busy}
              className="nd-btn nd-btn-primary"
            >
              {busy ? t`Connecting…` : t`Upgrade to Humla Cloud`}
            </button>
            <span className="text-xs text-[var(--color-text-muted)] whitespace-nowrap">
              <Trans>14-day free trial · cancel anytime</Trans>
            </span>
          </div>
        </div>
      </div>
      <Row label={t`Self-hosted server`}>
        <div className="flex gap-2">
          <input className={inputCls} type="url" value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && connect()}
            placeholder="https://sync.example.com" />
          <Btn onClick={connect} disabled={busy || !serverUrl.trim()}>
            {busy ? t`Connecting…` : t`Connect`}
          </Btn>
        </div>
      </Row>
    </Section>
  );
}
