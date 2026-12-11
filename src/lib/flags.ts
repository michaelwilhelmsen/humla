// Which country's flag stands for a language, for every code in `LANGUAGES`.
// `null` where no single country fits; those show their code on a plain disc.
export const LANGUAGE_COUNTRY: Record<string, string | null> = {
  af: "ZA", sq: "AL", am: "ET", ar: "SA", hy: "AM", as: "IN", az: "AZ", ba: "RU", eu: null, be: "BY",
  bn: "BD", bs: "BA", br: null, bg: "BG", my: "MM", yue: "HK", ca: "ES_CT", zh: "CN", hr: "HR", cs: "CZ",
  da: "DK", nl: "NL", en: "GB", et: "EE", fo: "FO", fi: "FI", fr: "FR", gl: null, ka: "GE", de: "DE",
  el: "GR", gu: "IN", ht: "HT", ha: "NG", haw: null, he: "IL", hi: "IN", hu: "HU", is: "IS", id: "ID",
  it: "IT", ja: "JP", jw: "ID", kn: "IN", kk: "KZ", km: "KH", ko: "KR", lo: "LA", la: null, lv: "LV",
  ln: "CD", lt: "LT", lb: "LU", mk: "MK", mg: "MG", ms: "MY", ml: "IN", mt: "MT", mi: "NZ", mr: "IN",
  mn: "MN", ne: "NP", no: "NO", nn: "NO", oc: null, ps: "AF", fa: "IR", pl: "PL", pt: "PT", pa: "IN",
  ro: "RO", ru: "RU", sa: "IN", sr: "RS", sn: "ZW", sd: "PK", si: "LK", sk: "SK", sl: "SI", so: "SO",
  es: "ES", su: "ID", sw: "KE", sv: "SE", tl: "PH", tg: "TJ", ta: "IN", tt: "RU", te: "IN", th: "TH",
  bo: null, tr: "TR", tk: "TM", uk: "UA", ur: "PK", uz: "UZ", vi: "VN", cy: "GB_WLS", yi: null, yo: "NG",
};

/** The order a model's languages are shown in: these first, the rest after. */
export const COMMON_LANGUAGES = ["en", "de", "fr", "es", "it", "pt", "nl", "sv", "no", "da", "fi", "pl", "ru", "uk", "ja", "zh", "ko"];

const FLAG_KEY = (code: string) => LANGUAGE_COUNTRY[code] ?? `lang:${code}`;

/**
 * The flags a model's language stack shows, one per country, and how many of
 * its languages they leave out. A multilingual model lists no languages, so
 * its stack is the common ones.
 */
export function flagStack(
  model: { languages: string[]; languageCount: number },
  max = 3,
): { codes: string[]; more: number } {
  const rank = (code: string) => {
    const i = COMMON_LANGUAGES.indexOf(code);
    return i < 0 ? COMMON_LANGUAGES.length : i;
  };
  const candidates =
    model.languages.length === 0
      ? COMMON_LANGUAGES
      : [...model.languages].sort((a, b) => rank(a) - rank(b));
  const codes: string[] = [];
  const shownKeys = new Set<string>();
  for (const code of candidates) {
    if (codes.length === max) break;
    if (shownKeys.has(FLAG_KEY(code))) continue;
    shownKeys.add(FLAG_KEY(code));
    codes.push(code);
  }
  const covered =
    model.languages.length === 0 ? codes.length : model.languages.filter((l) => shownKeys.has(FLAG_KEY(l))).length;
  return { codes, more: Math.max(0, model.languageCount - covered) };
}
