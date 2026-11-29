// Which desktop OS the webview runs on, and the words and keys that follow
// from it. Everything that isn't Windows gets the macOS behaviour, Linux dev
// builds and jsdom included. Read it at render time, never into a module-level
// constant, so tests and the mock harness can pin it with `setPlatform`.

export type Platform = "mac" | "windows";

let pinned: Platform | null = null;

/** Pin the platform (tests, `?platform=windows` in the mock harness); `null` reads the user agent again. */
export function setPlatform(p: Platform | null): void {
  pinned = p;
}

export function platform(): Platform {
  if (pinned) return pinned;
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return /Windows/.test(ua) ? "windows" : "mac";
}

export function isWindows(): boolean {
  return platform() === "windows";
}

export function isMac(): boolean {
  return platform() === "mac";
}

/** An in-app shortcut as the OS prints it: `"⌘N"` on macOS, `"Ctrl+N"` on Windows. */
export function shortcutLabel(key: string): string {
  return isWindows() ? `Ctrl+${key}` : `⌘${key}`;
}

/** The command modifier held: ⌘ on macOS, Ctrl on Windows. On macOS Ctrl-click is the secondary click. */
export function hasCommandKey(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isWindows() ? e.ctrlKey : e.metaKey;
}

export type OsWords = {
  /** "Mac" / "PC", as in "this Mac", "your PC". */
  device: string;
  /** "macOS" / "Windows". */
  name: string;
  settings: string;
  fileManager: string;
  credentialStore: string;
  /** Where the tray icon lives. */
  tray: string;
};

const MAC_WORDS: OsWords = {
  device: "Mac",
  name: "macOS",
  settings: "System Settings",
  fileManager: "Finder",
  credentialStore: "Keychain",
  tray: "menu bar",
};

const WINDOWS_WORDS: OsWords = {
  device: "PC",
  name: "Windows",
  settings: "Windows Settings",
  fileManager: "File Explorer",
  credentialStore: "Credential Manager",
  tray: "system tray",
};

export function osWords(): OsWords {
  return isWindows() ? WINDOWS_WORDS : MAC_WORDS;
}
