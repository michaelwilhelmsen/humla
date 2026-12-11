import { describe, expect, it } from "vitest";
import { modelLanguages, supportsLanguage, type LanguageScope } from "./modelLanguages";
import vectors from "./modelLanguageVectors.json";

describe("the languages line under a local model", () => {
  it("shows one Norwegian flag for a model with Bokmål and Nynorsk", () => {
    expect(modelLanguages({ languages: ["no", "nn"], languageCount: 2 })).toEqual({
      kind: "flags",
      flags: [{ flag: "🇳🇴", names: "Norwegian, Nynorsk" }],
    });
  });

  it("shows a flag per language up to six", () => {
    const line = modelLanguages({ languages: ["en", "sv", "da", "de", "fr", "es"], languageCount: 6 });
    expect(line.kind === "flags" && line.flags.map((f) => f.flag)).toEqual(["🇬🇧", "🇸🇪", "🇩🇰", "🇩🇪", "🇫🇷", "🇪🇸"]);
  });

  it("shows a count above six", () => {
    expect(modelLanguages({ languages: ["en", "sv", "da", "de", "fr", "es", "it"], languageCount: 7 })).toEqual({
      kind: "count",
      count: 7,
    });
  });

  it("shows a multilingual model's count", () => {
    expect(modelLanguages({ languages: [], languageCount: 99 })).toEqual({ kind: "count", count: 99 });
  });

  it("names a language without a flag", () => {
    expect(modelLanguages({ languages: ["la"], languageCount: 1 })).toEqual({
      kind: "flags",
      flags: [{ flag: null, names: "Latin" }],
    });
  });
});

describe("whether a local model can transcribe a language", () => {
  const nb = { kind: "language_specific" as const, languages: ["no", "nn"], detectsLanguage: false };
  const parakeet = { kind: "language_specific" as const, languages: ["en", "sv", "de"], detectsLanguage: true };
  const turbo = { kind: "multilingual" as const, languages: [], detectsLanguage: true };

  it("matches any of a language-specific model's languages", () => {
    expect(supportsLanguage(nb, "nn")).toBe(true);
    expect(supportsLanguage(nb, "en")).toBe(false);
  });

  it("lets a multilingual model take every language", () => {
    expect(supportsLanguage(turbo, "nn")).toBe(true);
    expect(supportsLanguage(turbo, "auto")).toBe(true);
  });

  it("takes a note set to detect its language only on a model that detects it", () => {
    expect(supportsLanguage(parakeet, "auto")).toBe(true);
    expect(supportsLanguage(nb, "auto")).toBe(false);
  });
});

describe("which languages a local model takes", () => {
  it.each(vectors)("$kind $languages, $language → $supports", (c) => {
    const scope = { kind: c.kind, languages: c.languages, detectsLanguage: c.detectsLanguage } as LanguageScope;
    expect(supportsLanguage(scope, c.language)).toBe(c.supports);
  });
});
