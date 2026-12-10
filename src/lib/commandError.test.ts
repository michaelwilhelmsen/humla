import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CommandError, SETTINGS_MARK, failure, readFailure } from "./commandError";

describe("command errors", () => {
  it("uses the mark the backend writes", () => {
    const rust = readFileSync("src-tauri/src/interface_language/errors/mod.rs", "utf8");
    const mark = rust.match(/pub const SETTINGS_MARK: &str = "(.*)";/)?.[1];
    expect(mark?.replace(/\\u\{1f\}/g, "\u001f")).toBe(SETTINGS_MARK);
  });

  it("takes the mark off and says the fix is in Settings", () => {
    expect(readFailure(`${SETTINGS_MARK}Add a key.`)).toEqual({ message: "Add a key.", settings: true });
    expect(readFailure("Couldn't reach the server.")).toEqual({
      message: "Couldn't reach the server.",
      settings: false,
    });
  });

  it("reads as its message wherever it is shown", () => {
    const e = new CommandError(readFailure(`${SETTINGS_MARK}Add a key.`));
    expect(String(e)).toBe("Add a key.");
    expect(`${e}`).toBe("Add a key.");
    expect(failure(e)).toEqual({ message: "Add a key.", settings: true });
    expect(failure(new Error("boom"))).toEqual({ message: "boom", settings: false });
  });
});
