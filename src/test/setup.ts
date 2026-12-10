import "@testing-library/jest-dom/vitest";
import { createElement, type ReactNode } from "react";
import { afterEach, vi } from "vitest";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { activateLocale } from "../lib/locale";
import { cleanup, configure } from "@testing-library/react";
import { mockIPC } from "@tauri-apps/api/mocks";

// findBy*'s default 1s can flake under parallel test workers when a
// component chains async loads (cloud status → members). Generous ceiling;
// passing tests don't get slower, only genuinely-absent elements do.
configure({ asyncUtilTimeout: 4000 });

// Every component reads its text through Lingui, so every render gets the
// provider the app's root gives it, in English unless a test switches.
activateLocale("en");
vi.mock("@testing-library/react", async (importOriginal) => {
  const rtl = await importOriginal<typeof import("@testing-library/react")>();
  const wrapper = ({ children }: { children: ReactNode }) => createElement(I18nProvider, { i18n }, children);
  return {
    ...rtl,
    render: ((ui: Parameters<typeof rtl.render>[0], options?: Parameters<typeof rtl.render>[1]) =>
      rtl.render(ui, { wrapper, ...options })) as typeof rtl.render,
    renderHook: ((cb: (props: unknown) => unknown, options?: object) =>
      rtl.renderHook(cb, { wrapper, ...options })) as typeof rtl.renderHook,
  };
});

// The event plugin unregisters listeners through this internal, which
// mockIPC doesn't provide.
(window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener: () => {},
};

afterEach(() => {
  cleanup();
  activateLocale("en");
  // Don't clearMocks(): unmount cleanups (event unlisten etc.) resolve
  // async after afterEach and need a live invoke. Park a benign handler
  // instead; each test installs its own via mockTauri().
  mockIPC(async () => null);
});

// Radix primitives (#114) lean on browser APIs jsdom doesn't implement:
// Floating UI measures the anchor with a ResizeObserver, menus/selects call
// scrollIntoView when roving focus, and Select's trigger uses pointer capture
// to distinguish a click from a drag. Absent, every popover test throws before
// it can assert anything.
if (!("ResizeObserver" in window)) {
  (window as unknown as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}

// jsdom lacks matchMedia; theme/palette boot and CSS hooks touch it.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
