import { useId, useState, type ReactNode } from "react";
import { CalendarDays, CalendarOff, Check, type LucideIcon } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { CalendarAccessButton } from "../../../components/CalendarAccessButton";
import { Hint } from "../../../components/ui/Hint";
import { failure } from "../../../lib/commandError";
import { ipc, type CalendarAccount, type CalendarSettings } from "../../../lib/ipc";
import { useCalendar } from "../../../lib/useCalendar";
import { Section } from "../components/Section";
import { Toggle } from "../components/Toggle";

// Settings → Calendar (#298): Humla's access, and the calendars it looks at.
export function CalendarTab() {
  const { t } = useLingui();
  const { answer, failed, ask, change } = useCalendar(ipc.calendarSettings);
  const [error, setError] = useState<string | null>(null);

  function setEnabled(ids: string[], on: boolean) {
    setError(null);
    change(
      (was) => switched(was, ids, on),
      () => ipc.calendarSetEnabled(ids, on),
    ).catch((e) => setError(failure(e).message));
  }

  if (!answer) {
    if (!failed) return null;
    return (
      <Lead icon={CalendarOff} title={t`Couldn't read your calendars`}>
        <button type="button" className="nd-btn nd-btn-primary" onClick={ask}>
          <Trans>Try again</Trans>
        </button>
      </Lead>
    );
  }
  if (answer.access === "unsupported") {
    return <Lead icon={CalendarOff} title={t`Calendar needs macOS 14 or later`} />;
  }
  if (answer.access === "not_determined") {
    return (
      <Lead
        icon={CalendarDays}
        title={t`Connect your calendar`}
        text={t`See your next meetings on Home, each with its own note. Humla reads them from the Calendar app on this Mac.`}
      >
        <CalendarAccessButton access={answer.access} />
      </Lead>
    );
  }
  if (answer.access !== "granted") {
    return (
      <Lead
        icon={CalendarOff}
        title={
          answer.access === "write_only"
            ? t`Humla needs full access to your calendar`
            : t`Humla can't read your calendar`
        }
        text={t`Give it full access in System Settings to see your meetings on Home.`}
      >
        <CalendarAccessButton access={answer.access} />
      </Lead>
    );
  }
  if (answer.accounts.length === 0) {
    return (
      <Lead
        icon={CalendarDays}
        title={t`No calendars yet`}
        text={t`Add an account in the Calendar app on this Mac to see its meetings on Home.`}
      />
    );
  }
  return (
    <>
      <Section title={t`Show meetings from`}>
        {answer.accounts.map((account) => (
          <Account key={account.id} account={account} setEnabled={setEnabled} />
        ))}
      </Section>
      <p className="-mt-5 flex items-center gap-1.5 px-4 text-xs text-[var(--color-text-muted)]">
        <Check size={14} strokeWidth={2} aria-hidden className="shrink-0 text-[var(--color-success)]" />
        <Trans>Connected to the Calendar app on this Mac</Trans>
      </p>
      {error && (
        <p role="alert" className="mt-3 px-4 text-xs text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </>
  );
}

function switched(settings: CalendarSettings, ids: string[], on: boolean): CalendarSettings {
  return {
    ...settings,
    accounts: settings.accounts.map((account) => ({
      ...account,
      calendars: account.calendars.map((c) => (ids.includes(c.id) ? { ...c, on } : c)),
    })),
  };
}

/** The whole page while there are no calendars to list. */
function Lead({
  icon: Icon,
  title,
  text,
  children,
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-[380px] flex-col items-center py-20 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
        <Icon size={26} strokeWidth={1.6} aria-hidden />
      </span>
      <h2 className="mt-5 text-balance text-lg font-semibold leading-snug tracking-[-0.01em]">{title}</h2>
      {text && (
        <p className="mt-2 text-balance text-sm leading-relaxed text-[var(--color-text-muted)]">{text}</p>
      )}
      {children && <div className="mt-6">{children}</div>}
    </div>
  );
}

function Account({
  account,
  setEnabled,
}: {
  account: CalendarAccount;
  setEnabled: (ids: string[], on: boolean) => void;
}) {
  const { t } = useLingui();
  const nameId = useId();
  const name = account.title || t`Other calendars`;
  const switchable = account.calendars.filter((c) => c.limit !== "managed");
  return (
    <div role="group" aria-labelledby={nameId} className="py-3">
      <div className={ROW}>
        <div className="flex min-w-0 items-center gap-1.5">
          <h3 id={nameId} className="truncate text-sm font-medium">
            {name}
          </h3>
          {account.quiet && (
            <Hint
              tone="warning"
              text={t`Calendar may have stopped syncing this account. A Microsoft 365 administrator can allow it again until April 2027.`}
            />
          )}
        </div>
        {switchable.length > 1 && (
          <Toggle
            label={t`Meetings from ${name}`}
            checked={switchable.some((c) => c.on)}
            onChange={(on) => setEnabled(switchable.map((c) => c.id), on)}
          />
        )}
      </div>
      {account.calendars.map((calendar) => (
        <div key={calendar.id} className={ROW}>
          <div className="flex min-w-0 items-center gap-1.5 text-sm">
            <span className={calendar.limit === "managed" ? "text-[var(--color-text-muted)]" : undefined}>
              {calendar.title}
            </span>
            {calendar.limit && (
              <Hint
                text={
                  calendar.limit === "managed"
                    ? t`Left out, since you manage it for someone else.`
                    : t`Its events don't say who is invited, so Humla can't tell which are yours.`
                }
              />
            )}
          </div>
          {calendar.limit !== "managed" && (
            <Toggle
              label={calendar.title}
              checked={calendar.on}
              onChange={(on) => setEnabled([calendar.id], on)}
            />
          )}
        </div>
      ))}
    </div>
  );
}

const ROW = "flex min-h-8 items-center justify-between gap-6 py-1";
