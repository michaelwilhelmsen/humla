import { expect, test } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import rust from "../../src-tauri/src/interface_language/mod.rs?raw";
import { INTERFACE_LOCALES, activateLocale, useLocaleBoot, useLocaleStore } from "./locale";
import { mockTauri } from "../test/tauri";

test("the frontend's locales are the backend's", () => {
  const tag = rust.match(/pub fn tag\(self\)[\s\S]*?\n {4}\}/)?.[0] ?? "";
  const tags = [...tag.matchAll(/=> "([^"]+)"/g)].map((m) => m[1]);
  expect(tags).toEqual([...INTERFACE_LOCALES]);
});

test("a language changed outside the setting is picked up", async () => {
  let answer = { choice: null, locale: "en", managed: null as string | null };
  mockTauri({ interface_language_get: () => answer }, { events: true });
  const { unmount } = renderHook(() => useLocaleBoot());
  await waitFor(() => expect(useLocaleStore.getState().managed).toBeNull());
  answer = { choice: null, locale: "nb", managed: "nb" };
  await emit("interface_language_changed");
  await waitFor(() => expect(useLocaleStore.getState()).toMatchObject({ locale: "nb", managed: "nb" }));
  unmount();
  useLocaleStore.setState({ choice: null, locale: "en", managed: null });
  activateLocale("en");
});
