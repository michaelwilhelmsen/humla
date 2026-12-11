// Whisper-supported languages.
//
// Source: the LANGUAGES dict in OpenAI's whisper/tokenizer.py (99 entries),
// plus Cantonese ("yue") added in large-v3 / large-v3-turbo. Same coverage
// for the cloud API and our bundled on-device model — whisper.cpp passes
// the code straight to the multilingual model, no separate allowlist.
//
// `value` is the ISO code Whisper expects (a few non-639-1 exceptions:
// haw, jw, yue). Names come from `Intl.DisplayNames` in the interface
// language; `native` is the language's own name where it differs and is
// widely recognizable, and `english` keeps the English name where CLDR's
// differs from Whisper's. "auto" is a frontend sentinel for auto-detect.

import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { intlLocale } from "./locale";

export type Language = {
  value: string;
  /** The name in the interface language, read when accessed. */
  label: string;
  native?: string;
};

type Row = { value: string; native?: string; english?: string };

const ROWS: Row[] = [
  { value: "auto" },
  { value: "af" },
  { value: "sq", native: "Shqip" },
  { value: "am", native: "አማርኛ" },
  { value: "ar", native: "العربية" },
  { value: "hy", native: "Հայերեն" },
  { value: "as", native: "অসমীয়া" },
  { value: "az", native: "Azərbaycan" },
  { value: "ba", native: "Башҡортса" },
  { value: "eu", native: "Euskara" },
  { value: "be", native: "Беларуская" },
  { value: "bn", native: "বাংলা", english: "Bengali" },
  { value: "bs", native: "Bosanski" },
  { value: "br", native: "Brezhoneg" },
  { value: "bg", native: "Български" },
  { value: "my", native: "မြန်မာ" },
  { value: "yue", native: "粵語" },
  { value: "ca", native: "Català" },
  { value: "zh", native: "中文" },
  { value: "hr", native: "Hrvatski" },
  { value: "cs", native: "Čeština" },
  { value: "da", native: "Dansk" },
  { value: "nl", native: "Nederlands" },
  { value: "en" },
  { value: "et", native: "Eesti" },
  { value: "fo", native: "Føroyskt" },
  { value: "fi", native: "Suomi" },
  { value: "fr", native: "Français" },
  { value: "gl", native: "Galego" },
  { value: "ka", native: "ქართული" },
  { value: "de", native: "Deutsch" },
  { value: "el", native: "Ελληνικά" },
  { value: "gu", native: "ગુજરાતી" },
  { value: "ht", native: "Kreyòl Ayisyen" },
  { value: "ha" },
  { value: "haw", native: "ʻŌlelo Hawaiʻi" },
  { value: "he", native: "עברית" },
  { value: "hi", native: "हिन्दी" },
  { value: "hu", native: "Magyar" },
  { value: "is", native: "Íslenska" },
  { value: "id", native: "Bahasa Indonesia" },
  { value: "it", native: "Italiano" },
  { value: "ja", native: "日本語" },
  { value: "jw", native: "Basa Jawa" },
  { value: "kn", native: "ಕನ್ನಡ" },
  { value: "kk", native: "Қазақша" },
  { value: "km", native: "ខ្មែរ" },
  { value: "ko", native: "한국어" },
  { value: "lo", native: "ລາວ" },
  { value: "la", native: "Latina" },
  { value: "lv", native: "Latviešu" },
  { value: "ln" },
  { value: "lt", native: "Lietuvių" },
  { value: "lb", native: "Lëtzebuergesch" },
  { value: "mk", native: "Македонски" },
  { value: "mg" },
  { value: "ms", native: "Bahasa Melayu" },
  { value: "ml", native: "മലയാളം" },
  { value: "mt", native: "Malti" },
  { value: "mi", native: "Te Reo Māori", english: "Maori" },
  { value: "mr", native: "मराठी" },
  { value: "mn", native: "Монгол" },
  { value: "ne", native: "नेपाली" },
  { value: "no", native: "Norsk" },
  { value: "nn", english: "Nynorsk" },
  { value: "oc", native: "Occitan" },
  { value: "ps", native: "پښتو" },
  { value: "fa", native: "فارسی" },
  { value: "pl", native: "Polski" },
  { value: "pt", native: "Português" },
  { value: "pa", native: "ਪੰਜਾਬੀ" },
  { value: "ro", native: "Română" },
  { value: "ru", native: "Русский" },
  { value: "sa", native: "संस्कृतम्" },
  { value: "sr", native: "Српски" },
  { value: "sn", native: "ChiShona" },
  { value: "sd", native: "سنڌي" },
  { value: "si", native: "සිංහල" },
  { value: "sk", native: "Slovenčina" },
  { value: "sl", native: "Slovenščina" },
  { value: "so", native: "Soomaali" },
  { value: "es", native: "Español" },
  { value: "su", native: "Basa Sunda" },
  { value: "sw", native: "Kiswahili" },
  { value: "sv", native: "Svenska" },
  { value: "tl", english: "Tagalog" },
  { value: "tg", native: "Тоҷикӣ" },
  { value: "ta", native: "தமிழ்" },
  { value: "tt", native: "Татарча" },
  { value: "te", native: "తెలుగు" },
  { value: "th", native: "ไทย" },
  { value: "bo", native: "བོད་སྐད་" },
  { value: "tr", native: "Türkçe" },
  { value: "tk", native: "Türkmençe" },
  { value: "uk", native: "Українська" },
  { value: "ur", native: "اردو" },
  { value: "uz", native: "Oʻzbekcha" },
  { value: "vi", native: "Tiếng Việt" },
  { value: "cy", native: "Cymraeg" },
  { value: "yi", native: "ייִדיש" },
  { value: "yo", native: "Yorùbá" },
];

// Codes Whisper spells differently from BCP 47.
const INTL_CODE: Record<string, string> = { jw: "jv" };

const displayNames = new Map<string, Intl.DisplayNames>();

function nameIn(locale: string, code: string): string | undefined {
  let names = displayNames.get(locale);
  if (!names) {
    names = new Intl.DisplayNames(locale, { type: "language", fallback: "none" });
    displayNames.set(locale, names);
  }
  try {
    return names.of(INTL_CODE[code] ?? code);
  } catch {
    return undefined;
  }
}

function rowName(row: Row): string {
  if (row.value === "auto") return t`Auto-detect`;
  const locale = intlLocale();
  if (locale === "en" && row.english) return row.english;
  const name = nameIn(locale, row.value) ?? nameIn("en", row.value) ?? row.value;
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

/** Auto first, then the rest; `label` follows the interface language. */
export const LANGUAGES: Language[] = ROWS.map((row) => ({
  value: row.value,
  native: row.native,
  get label() {
    return rowName(row);
  },
}));

/** A language code's name in the interface language. */
export function languageName(code: string): string {
  return LANGUAGES.find((l) => l.value === code)?.label ?? code;
}

export function languageOptionLabel(lang: Language): string {
  const label = lang.label;
  if (!lang.native || lang.native.toLocaleLowerCase() === label.toLocaleLowerCase()) return label;
  return `${label} (${lang.native})`;
}

/** Auto first, then sorted by the name shown in the interface language. */
export function languagesByName(): Language[] {
  const collator = new Intl.Collator(intlLocale());
  const [auto, ...rest] = LANGUAGES;
  return [auto, ...rest.sort((a, b) => collator.compare(a.label, b.label))];
}

/** `languagesByName`, read again when the interface language changes. */
export function useLanguagesByName(): Language[] {
  useLingui();
  return languagesByName();
}

