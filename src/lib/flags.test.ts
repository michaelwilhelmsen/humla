import { describe, expect, it } from "vitest";
import { flagStack, LANGUAGE_COUNTRY } from "./flags";
import { LANGUAGES } from "./languages";

describe("which flag stands for a language", () => {
  it("covers every language a note can be in", () => {
    const missing = LANGUAGES.map((l) => l.value).filter((c) => c !== "auto" && !(c in LANGUAGE_COUNTRY));
    expect(missing).toEqual([]);
  });
});

describe("a model's flag stack", () => {
  it("shows the common languages first", () => {
    const parakeet = ["bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk"];
    expect(flagStack({ languages: parakeet, languageCount: 25 })).toEqual({ codes: ["en", "de", "fr"], more: 22 });
  });

  it("stands a multilingual model on the common languages, counting the rest", () => {
    expect(flagStack({ languages: [], languageCount: 99 })).toEqual({ codes: ["en", "de", "fr"], more: 96 });
  });

  it("shows Bokmål and Nynorsk as one Norwegian flag", () => {
    expect(flagStack({ languages: ["no", "nn"], languageCount: 2 })).toEqual({ codes: ["no"], more: 0 });
  });

  it("keeps languages without a country apart", () => {
    expect(flagStack({ languages: ["la", "eu"], languageCount: 2 })).toEqual({ codes: ["la", "eu"], more: 0 });
  });
});
