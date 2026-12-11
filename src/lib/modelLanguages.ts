import { languageName } from "./languages";

export type LanguageScope = {
  kind: "multilingual" | "language_specific";
  /** Empty for a multilingual model. */
  languages: string[];
  /** Whether it can take a note set to detect its language (`auto`). */
  detectsLanguage: boolean;
};

/** What the line under a local model's name shows: a flag per language, or a count. */
export type LanguagesLine =
  | { kind: "flags"; flags: { flag: string | null; names: string }[] }
  | { kind: "count"; count: number };

const MAX_FLAGS = 6;

// A language shows the flag of the country most associated with it, or its
// name when it has none here.
const REGION: Record<string, string> = {
  no: "NO", nn: "NO", en: "GB", sv: "SE", da: "DK", fi: "FI", is: "IS", de: "DE",
  nl: "NL", fr: "FR", es: "ES", it: "IT", pt: "PT", pl: "PL", cs: "CZ", sk: "SK",
  sl: "SI", hr: "HR", hu: "HU", ro: "RO", bg: "BG", el: "GR", et: "EE", lv: "LV",
  lt: "LT", mt: "MT", uk: "UA", ru: "RU", ja: "JP", zh: "CN", ko: "KR", tr: "TR",
};

function flagOf(region: string): string {
  return String.fromCodePoint(...[...region].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export function modelLanguages(model: { languages: string[]; languageCount: number }): LanguagesLine {
  if (model.languages.length === 0 || model.languageCount > MAX_FLAGS) {
    return { kind: "count", count: model.languageCount };
  }
  const flags: { flag: string | null; names: string }[] = [];
  for (const code of model.languages) {
    const region = REGION[code];
    const flag = region ? flagOf(region) : null;
    const same = flag && flags.find((f) => f.flag === flag);
    if (same) same.names = `${same.names}, ${languageName(code)}`;
    else flags.push({ flag, names: languageName(code) });
  }
  return { kind: "flags", flags };
}

/** Mirrors `ModelKind::supports`; `modelLanguageVectors.json` pins both. */
export function supportsLanguage(model: LanguageScope, language: string): boolean {
  if (language === "auto") return model.detectsLanguage;
  return model.kind === "multilingual" || model.languages.includes(language);
}
