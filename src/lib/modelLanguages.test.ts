import { describe, expect, it } from "vitest";
import { supportsLanguage, type LanguageScope } from "./modelLanguages";
import vectors from "./modelLanguageVectors.json";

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
