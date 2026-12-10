import { invoke } from "@tauri-apps/api/core";

/** Starts a backend error whose fix is in Settings. Mirrors `SETTINGS_MARK`
 *  in src-tauri/src/interface_language/errors/mod.rs. */
export const SETTINGS_MARK = "\u001fsettings\u001f";

/** A backend error: what it says, and whether Settings is where to fix it. */
export type Failure = { message: string; settings: boolean };

export function readFailure(text: string): Failure {
  return text.startsWith(SETTINGS_MARK)
    ? { message: text.slice(SETTINGS_MARK.length), settings: true }
    : { message: text, settings: false };
}

/** A command's refusal. It reads as its message, so `String(e)` shows it. */
export class CommandError extends Error {
  readonly settings: boolean;

  constructor(failure: Failure) {
    super(failure.message);
    this.settings = failure.settings;
  }

  override toString(): string {
    return this.message;
  }
}

/** What a toast needs from a caught error. */
export function failure(e: unknown): Failure {
  if (e instanceof CommandError) return { message: e.message, settings: e.settings };
  if (e instanceof Error) return { message: e.message, settings: false };
  return readFailure(String(e));
}

/** `invoke`, with a command's error text turned into a [`CommandError`]. */
export async function invokeCommand<T>(...params: Parameters<typeof invoke>): Promise<T> {
  try {
    return await invoke<T>(...params);
  } catch (e) {
    throw typeof e === "string" ? new CommandError(readFailure(e)) : e;
  }
}
