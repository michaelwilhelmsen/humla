import { i18n, type I18n, type MessageDescriptor } from "@lingui/core";
import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { messages as en } from "../locales/en.po";
import { messages as nb } from "../locales/nb.po";
import { messages as zhHans } from "../locales/zh-Hans.po";
import { ipc, type InterfaceLanguage } from "./ipc";

// Mirrors `Locale::tag` in src-tauri/src/interface_language/mod.rs, which decides
// which of these is in force.
export const INTERFACE_LOCALES = ["en", "nb", "zh-Hans"] as const;
export type InterfaceLocale = (typeof INTERFACE_LOCALES)[number];

/** Each language in its own words, so it is readable whatever is in force. */
export const INTERFACE_LANGUAGE_NAMES: Record<InterfaceLocale, string> = {
  en: "English",
  nb: "Norsk bokmål",
  "zh-Hans": "简体中文",
};

export function isInterfaceLocale(value: unknown): value is InterfaceLocale {
  return INTERFACE_LOCALES.includes(value as InterfaceLocale);
}

i18n.load({ en, nb, "zh-Hans": zhHans });

const CACHE_KEY = "humla.locale";

export function activateLocale(locale: InterfaceLocale) {
  if (i18n.locale !== locale) i18n.activate(locale);
  document.documentElement.lang = locale;
  try {
    localStorage.setItem(CACHE_KEY, locale);
  } catch {
    /* the cache only spares a first frame in the wrong language */
  }
}

/** Before the first render: the last language in force, else English. The
 *  backend's answer follows in `useLocaleBoot`. */
export function applyCachedLocale() {
  const cached = (() => {
    try {
      return localStorage.getItem(CACHE_KEY);
    } catch {
      return null;
    }
  })();
  activateLocale(isInterfaceLocale(cached) ? cached : "en");
}

/** A label that is either a name written as is (a product, a language in its
 *  own words) or a descriptor translated where it is rendered. */
export type OptionLabel = string | MessageDescriptor;

export function optionLabel(i18n: I18n, label: OptionLabel): string {
  return typeof label === "string" ? label : i18n._(label);
}

/** The locale to hand `Intl` and `toLocale*String`, so dates follow the interface. */
export function intlLocale(): string {
  return i18n.locale || "en";
}

type LocaleState = {
  /** The user's pick; `null` takes the default. */
  choice: string | null;
  locale: InterfaceLocale;
  /** The default a configuration profile sets, in place of macOS's languages. */
  managed: InterfaceLocale | null;
  hydrate: () => Promise<void>;
  setChoice: (choice: InterfaceLocale | null) => Promise<void>;
};

function settle(answer: InterfaceLanguage) {
  const locale = isInterfaceLocale(answer.locale) ? answer.locale : "en";
  activateLocale(locale);
  return {
    choice: answer.choice,
    locale,
    managed: isInterfaceLocale(answer.managed) ? answer.managed : null,
  };
}

export const useLocaleStore = create<LocaleState>((set) => ({
  choice: null,
  locale: "en",
  managed: null,
  hydrate: async () => set(settle(await ipc.interfaceLanguageGet())),
  setChoice: async (choice) => set(settle(await ipc.interfaceLanguageSet(choice ?? ""))),
}));

/** Asks the backend for the language in force, and again whenever it changes
 *  outside the setting (a configuration profile arriving). */
export function useLocaleBoot() {
  const hydrate = useLocaleStore((s) => s.hydrate);
  useEffect(() => {
    void hydrate();
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen("interface_language_changed", () => void hydrate()).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [hydrate]);
}
