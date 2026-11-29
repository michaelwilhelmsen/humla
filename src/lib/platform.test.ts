import { afterEach, describe, expect, it, vi } from "vitest";
import { hasCommandKey, isMac, isWindows, osWords, platform, setPlatform, shortcutLabel } from "./platform";
import { collapsedRowInset, expandButtonLeft, navTopInsetPx } from "./titleBar";

const WEBVIEW2 =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const WKWEBVIEW = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";

afterEach(() => vi.unstubAllGlobals());

function userAgent(ua: string) {
  vi.stubGlobal("navigator", { userAgent: ua });
}

describe("platform", () => {
  it("reads Windows from WebView2's user agent", () => {
    userAgent(WEBVIEW2);
    expect(platform()).toBe("windows");
    expect(isWindows()).toBe(true);
    expect(isMac()).toBe(false);
  });

  it("treats every other webview as macOS, Linux dev builds included", () => {
    userAgent(WKWEBVIEW);
    expect(platform()).toBe("mac");
    userAgent(LINUX);
    expect(platform()).toBe("mac");
  });

  it("can be pinned over the user agent, and unpinned", () => {
    userAgent(WKWEBVIEW);
    setPlatform("windows");
    expect(isWindows()).toBe(true);
    setPlatform(null);
    expect(isWindows()).toBe(false);
  });
});

describe("shortcuts", () => {
  it("prints ⌘ on macOS and Ctrl+ on Windows", () => {
    expect(shortcutLabel("N")).toBe("⌘N");
    setPlatform("windows");
    expect(shortcutLabel("N")).toBe("Ctrl+N");
    expect(shortcutLabel(",")).toBe("Ctrl+,");
  });

  it("takes ⌘ as the command key on macOS, where Ctrl-click is a secondary click", () => {
    expect(hasCommandKey({ metaKey: true, ctrlKey: false })).toBe(true);
    expect(hasCommandKey({ metaKey: false, ctrlKey: true })).toBe(false);
  });

  it("takes Ctrl as the command key on Windows, never the Windows key", () => {
    setPlatform("windows");
    expect(hasCommandKey({ metaKey: false, ctrlKey: true })).toBe(true);
    expect(hasCommandKey({ metaKey: true, ctrlKey: false })).toBe(false);
  });
});

describe("osWords", () => {
  it("names the Mac's own things on macOS", () => {
    expect(osWords()).toEqual({
      device: "Mac",
      name: "macOS",
      settings: "System Settings",
      fileManager: "Finder",
      credentialStore: "Keychain",
      tray: "menu bar",
    });
  });

  it("names Windows' own things on Windows", () => {
    setPlatform("windows");
    expect(osWords()).toEqual({
      device: "PC",
      name: "Windows",
      settings: "Windows Settings",
      fileManager: "File Explorer",
      credentialStore: "Credential Manager",
      tray: "system tray",
    });
  });
});

describe("title bar", () => {
  it("clears the traffic lights on macOS", () => {
    expect(navTopInsetPx(1)).toBe(34);
    expect(navTopInsetPx(2)).toBe(17);
    expect(collapsedRowInset()).toBe("pl-[116px]");
    expect(expandButtonLeft()).toBe("left-[72px]");
  });

  it("makes no room for window controls on Windows, which has a native title bar", () => {
    setPlatform("windows");
    expect(navTopInsetPx(2)).toBe(10);
    expect(collapsedRowInset()).toBe("pl-[50px]");
    expect(expandButtonLeft()).toBe("left-1.5");
  });
});
