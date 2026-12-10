import { expect, test } from "vitest";
import rust from "../../src-tauri/src/interface_language.rs?raw";
import { INTERFACE_LOCALES } from "./locale";

test("the frontend's locales are the backend's", () => {
  const tag = rust.match(/pub fn tag\(self\)[\s\S]*?\n {4}\}/)?.[0] ?? "";
  const tags = [...tag.matchAll(/=> "([^"]+)"/g)].map((m) => m[1]);
  expect(tags).toEqual([...INTERFACE_LOCALES]);
});
