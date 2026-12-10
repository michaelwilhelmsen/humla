import { describe, expect, it } from "vitest";
import { cloudError } from "./cloud";
import { CommandError, SETTINGS_MARK } from "./commandError";

describe("cloudError", () => {
  it("keeps whether a cloud command's fix is in Settings", () => {
    expect(cloudError({ reason: "two_factor_required", message: "Turn on 2FA.", settings: true })).toEqual({
      reason: "two_factor_required",
      message: "Turn on 2FA.",
      settings: true,
    });
    expect(cloudError({ reason: "", message: "Offline." })).toEqual({ reason: "", message: "Offline.", settings: false });
  });

  it("reads a command's error and a marked string the same way", () => {
    const marked = `${SETTINGS_MARK}Sign in again.`;
    const expected = { reason: "", message: "Sign in again.", settings: true };
    expect(cloudError(new CommandError({ message: "Sign in again.", settings: true }))).toEqual(expected);
    expect(cloudError(marked)).toEqual(expected);
  });
});
