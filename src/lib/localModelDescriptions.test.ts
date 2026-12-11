import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOCAL_MODEL_DESCRIPTIONS } from "./localModelDescriptions";

const rust = readFileSync(`${__dirname}/../../src-tauri/src/local_whisper.rs`, "utf8");
const table = rust.slice(rust.indexOf("const MODELS"), rust.indexOf("];", rust.indexOf("const MODELS")));
const ids = [...table.matchAll(/\bid: "([^"]+)"/g)].map((m) => m[1]);

describe("local model descriptions", () => {
  it("describe exactly the models the backend lists", () => {
    expect(ids.length).toBeGreaterThan(0);
    expect(Object.keys(LOCAL_MODEL_DESCRIPTIONS).sort()).toEqual([...ids].sort());
  });
});
