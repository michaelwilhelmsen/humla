export type LanguageScope = {
  kind: "multilingual" | "language_specific";
  /** Empty for a multilingual model. */
  languages: string[];
  /** Whether it can take a note set to detect its language (`auto`). */
  detectsLanguage: boolean;
};

/** Mirrors `ModelKind::supports`; `modelLanguageVectors.json` pins both. */
export function supportsLanguage(model: LanguageScope, language: string): boolean {
  if (language === "auto") return model.detectsLanguage;
  return model.kind === "multilingual" || model.languages.includes(language);
}
