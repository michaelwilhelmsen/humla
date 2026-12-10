import { describe, expect, it } from "vitest";
import { activateLocale } from "./locale";
import { LANGUAGES, languageOptionLabel, languagesByName } from "./languages";

const byCode = (code: string) => LANGUAGES.find((l) => l.value === code)!;

describe("language names", () => {
  it("keeps the English names Whisper's list uses", () => {
    expect(languageOptionLabel(byCode("auto"))).toBe("Auto-detect");
    expect(languageOptionLabel(byCode("no"))).toBe("Norwegian (Norsk)");
    expect(languageOptionLabel(byCode("nn"))).toBe("Nynorsk");
    expect(languageOptionLabel(byCode("tl"))).toBe("Tagalog");
    expect(languageOptionLabel(byCode("en"))).toBe("English");
  });

  it("names every language in the interface language, with its own name beside it", () => {
    activateLocale("nb");
    expect(languageOptionLabel(byCode("de"))).toBe("Tysk (Deutsch)");
    // Its own name and the interface's agree, so it is said once.
    expect(languageOptionLabel(byCode("no"))).toBe("Norsk");
    expect(byCode("jw").label).not.toBe("jw");
  });

  it("puts auto first and sorts the rest by the name shown", () => {
    activateLocale("nb");
    const names = languagesByName().map((l) => l.label);
    expect(languagesByName()[0].value).toBe("auto");
    const rest = names.slice(1);
    expect(rest).toEqual([...rest].sort(new Intl.Collator("nb").compare));
    expect(LANGUAGES[1].value).toBe("af");
  });
});
