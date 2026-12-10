import { describe, expect, it } from "vitest";
import { messages as en } from "./en.po";
import { messages as nb } from "./nb.po";
import { messages as zhHans } from "./zh-Hans.po";
import nbSource from "./nb.po?raw";
import zhHansSource from "./zh-Hans.po?raw";

const isEmpty = (message: unknown) =>
  message == null ||
  (typeof message === "string" && message.trim() === "") ||
  (Array.isArray(message) && message.length === 0);

/** The msgids whose msgstr is empty. Read from the PO text because the compiled
 *  catalogue fills a missing translation with the English. */
function untranslated(po: string): string[] {
  const field = (block: string, key: string) => {
    const m = new RegExp(`^${key} ((?:".*"\\n?)+)`, "m").exec(block);
    return m ? [...m[1].matchAll(/"(.*)"/g)].map((q) => q[1]).join("") : "";
  };
  return po
    .split(/\n\s*\n/)
    .filter((block) => field(block, "msgid") !== "")
    .filter((block) => field(block, "msgstr").trim() === "")
    .map((block) => field(block, "msgid"));
}

describe.each([
  ["nb", nb, nbSource],
  ["zh-Hans", zhHans, zhHansSource],
])("the %s catalogue", (_, messages, source) => {
  it("has exactly English's message ids", () => {
    expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort());
  });

  it("leaves no message empty", () => {
    expect(Object.keys(messages).filter((id) => isEmpty(messages[id]))).toEqual([]);
    expect(untranslated(source)).toEqual([]);
  });
});

it("leaves no English message empty", () => {
  expect(Object.keys(en).filter((id) => isEmpty(en[id]))).toEqual([]);
});
