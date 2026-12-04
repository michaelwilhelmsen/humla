import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockTauri } from "../../../test/tauri";
import { MeetingsStep } from "./Meetings";
import type { StepContext } from "../types";

function ctx(): StepContext {
  return {
    stepId: "meetings",
    index: 2,
    total: 8,
    goNext: vi.fn(),
    goBack: vi.fn(),
    goTo: vi.fn(),
    canGoBack: true,
    complete: vi.fn(),
  };
}

function setup(opts: { detect?: string | null; notifications?: string } = {}) {
  const writes: Record<string, string> = {};
  mockTauri({
    settings_get: (args) => {
      const key = (args as { key: string }).key;
      if (key in writes) return writes[key];
      if (key === "auto_detect_meetings") return opts.detect ?? null;
      return null;
    },
    settings_set: (args) => {
      const { key, value } = args as { key: string; value: string };
      writes[key] = value;
      return null;
    },
    permissions_status: () => ({
      microphone: "granted",
      screen: "granted",
      systemAudio: "granted",
      notifications: opts.notifications ?? "granted",
    }),
  });
  return { writes };
}

const detectSwitch = () => screen.findByRole("switch", { name: "Detect meetings" });

describe("onboarding meetings step", () => {
  it("explains meeting detection, which then needs no card on Home", async () => {
    const { writes } = setup();
    render(<MeetingsStep ctx={ctx()} />);
    expect(await screen.findByRole("heading", { name: "Humla can notice your meetings" })).toBeTruthy();
    expect(
      screen.getByText("Let Humla offer to take notes when you start a meeting. It never starts recording on its own."),
    ).toBeTruthy();
    await waitFor(() => expect(writes.meeting_notice).toBe("seen"));
  });

  it("starts with detection on and stores turning it off", async () => {
    const { writes } = setup();
    render(<MeetingsStep ctx={ctx()} />);
    const toggle = await detectSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(toggle);
    expect(writes.auto_detect_meetings).toBe("false");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("asks for notifications when macOS never has, without holding up Continue", async () => {
    const asked: unknown[] = [];
    mockTauri({
      settings_get: () => null,
      settings_set: () => null,
      permissions_status: () => ({ notifications: "not_determined" }),
      permissions_request: (args) => {
        asked.push(args);
        return new Promise(() => {});
      },
    });
    const step = ctx();
    render(<MeetingsStep ctx={step} />);
    expect(await screen.findByText("Without notifications, you won't see the offer.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Allow notifications" }));
    expect(asked).toEqual([{ kind: "notifications" }]);
    await userEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(step.goNext).toHaveBeenCalled();
  });

  it("says what declining notifications costs, with detection still on", async () => {
    const opened: unknown[] = [];
    mockTauri({
      settings_get: () => null,
      settings_set: () => null,
      permissions_status: () => ({ notifications: "not_determined" }),
      permissions_request: () => ({ notifications: "denied" }),
      permissions_open_settings: (args) => {
        opened.push(args);
        return null;
      },
    });
    render(<MeetingsStep ctx={ctx()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Allow notifications" }));
    expect(await screen.findByText("Notifications are off for Humla, so you won't see the offer.")).toBeTruthy();
    expect((await detectSwitch()).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(opened).toEqual([{ kind: "notifications" }]);
  });

  it("says nothing about notifications once they're allowed", async () => {
    setup({ notifications: "granted" });
    render(<MeetingsStep ctx={ctx()} />);
    await detectSwitch();
    await waitFor(() => expect(screen.queryByText("Notifications")).toBeNull());
    expect(screen.queryByRole("button", { name: "Allow notifications" })).toBeNull();
  });

  it("shows detection off when it was turned off before", async () => {
    setup({ detect: "false" });
    render(<MeetingsStep ctx={ctx()} />);
    await waitFor(async () => expect((await detectSwitch()).getAttribute("aria-checked")).toBe("false"));
  });
});
