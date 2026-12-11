import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  AF, AL, AM, AZ, BA, BD, BG, BY, CD, CN, CZ, DE, DK, EE, ES, ES_CT, ET, FI, FO, FR, GB, GB_WLS, GE, GR,
  HK, HR, HT, HU, ID, IL, IN, IR, IS, IT, JP, KE, KH, KR, KZ, LA, LK, LT, LU, LV, MG, MK, MM, MN, MT, MY,
  NG, NL, NO, NP, NZ, PH, PK, PL, PT, RO, RS, RU, SA, SE, SI, SK, SO, TH, TJ, TM, TR, UA, UZ, VN, ZA, ZW,
} from "country-flag-icons/react/1x1";
import { cn } from "../../lib/cn";
import { flagStack, LANGUAGE_COUNTRY } from "../../lib/flags";
import { languageName } from "../../lib/languages";

export const FLAG_ARTWORK: Record<string, typeof NO> = {
  AF, AL, AM, AZ, BA, BD, BG, BY, CD, CN, CZ, DE, DK, EE, ES, ES_CT, ET, FI, FO, FR, GB, GB_WLS, GE, GR,
  HK, HR, HT, HU, ID, IL, IN, IR, IS, IT, JP, KE, KH, KR, KZ, LA, LK, LT, LU, LV, MG, MK, MM, MN, MT, MY,
  NG, NL, NO, NP, NZ, PH, PK, PL, PT, RO, RS, RU, SA, SE, SI, SK, SO, TH, TJ, TM, TR, UA, UZ, VN, ZA, ZW,
};

/**
 * A language's flag, cropped round. The outer ring takes `--flag-ring` (the
 * surface it sits on) so overlapping flags separate; the hairline inside keeps
 * a white flag from melting into a white card.
 */
export function Flag({ language, size = 18, className }: { language: string; size?: number; className?: string }) {
  const country = LANGUAGE_COUNTRY[language];
  const Artwork = country ? FLAG_ARTWORK[country] : undefined;
  return (
    <span
      aria-hidden
      data-flag={language}
      className={cn("relative inline-flex shrink-0 overflow-hidden rounded-full", className)}
      style={{ width: size, height: size, boxShadow: "0 0 0 1.5px var(--flag-ring, var(--color-surface))" }}
    >
      {Artwork ? (
        <Artwork width={size} height={size} className="block" />
      ) : (
        <span className="grid h-full w-full place-items-center bg-[var(--color-surface-2)] text-[8px] font-semibold text-[var(--color-text-muted)]">
          {language.slice(0, 2)}
        </span>
      )}
      <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_var(--color-line-visible)]" />
    </span>
  );
}

/** Up to three of a model's languages as overlapping flags, then "+N". */
export function FlagStack({ model }: { model: { languages: string[]; languageCount: number } }) {
  const { t } = useLingui();
  const { codes, more } = flagStack(model);
  const label =
    more === 0 && model.languages.length > 0
      ? model.languages.map(languageName).join(", ")
      : t`${plural(model.languageCount, { one: "# language", other: "# languages" })}`;
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex shrink-0 items-center">
      {codes.map((code, i) => (
        <Flag key={code} language={code} className={i > 0 ? "-ml-1.5" : undefined} />
      ))}
      {more > 0 && <span className="ml-1.5 text-xs text-[var(--color-text-muted)]">+{more}</span>}
    </span>
  );
}
