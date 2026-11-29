import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockTauri } from "../../../test/tauri";
import { PermissionsStep } from "./Permissions";
import { setPlatform } from "../../../lib/platform";
import type { StepContext } from "../types";

function ctx(): StepContext {
  return {
    stepId: "permissions",
    index: 1,
    total: 6,
    goNext: vi.fn(),
    goBack: vi.fn(),
    goTo: vi.fn(),
    canGoBack: true,
    complete: vi.fn(),
  } as unknown as StepContext;
}

function status(microphone: string, notifications: string) {
  return { microphone, screen: "granted", notifications };
}

describe("onboarding permissions: notifications", () => {
  it("offers notifications without making Continue wait for the answer", async () => {
    const asked: unknown[] = [];
    mockTauri({
      permissions_status: () => status("granted", "not_determined"),
      permissions_request: (args) => {
        asked.push(args);
        return new Promise(() => {});
      },
    });
    const step = ctx();
    render(<PermissionsStep ctx={step} />);

    expect(await screen.findByText("Notifications")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Allow notifications" }));
    expect(asked).toEqual([{ kind: "notifications" }]);

    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(step.goNext).toHaveBeenCalled();
  });

  // macOS's notification prompt waits for an answer; the microphone, which
  // Humla can't record without, must stay askable meanwhile.
  it("keeps the microphone askable while macOS waits on the notifications answer", async () => {
    mockTauri({
      permissions_status: () => status("not_determined", "not_determined"),
      permissions_request: (args) =>
        (args as { kind: string }).kind === "notifications"
          ? new Promise(() => {})
          : status("granted", "not_determined"),
    });
    render(<PermissionsStep ctx={ctx()} />);

    await userEvent.click(await screen.findByRole("button", { name: "Allow notifications" }));
    const mic = screen.getByRole("button", { name: "Allow microphone" }) as HTMLButtonElement;
    expect(mic.disabled).toBe(false);
  });
});

describe("onboarding permissions: system audio", () => {
  function perms(systemAudio: string, screen = "denied") {
    return { microphone: "granted", screen, systemAudio, notifications: "granted" };
  }

  it("asks for System Audio Recording, with no restart, on macOS 14.2+", async () => {
    const asked: unknown[] = [];
    mockTauri({
      permissions_status: () => perms(asked.length ? "granted" : "not_determined"),
      permissions_request: (args) => {
        asked.push(args);
        return perms("granted");
      },
    });
    render(<PermissionsStep ctx={ctx()} />);

    await userEvent.click(await screen.findByRole("button", { name: "Enable system audio" }));
    expect(asked).toEqual([{ kind: "systemAudio" }]);
    expect(await screen.findAllByText("Granted")).toHaveLength(3);
    expect(screen.queryByText("Restart required")).toBeNull();
    expect(screen.queryByText(/Skip — I only record/)).toBeNull();
    expect(screen.queryByText(/Screen Recording/)).toBeNull();
  });

  it("opens System Settings once system audio was turned down", async () => {
    const opened: unknown[] = [];
    mockTauri({
      permissions_status: () => perms("denied"),
      permissions_open_settings: (args) => {
        opened.push(args);
        return null;
      },
    });
    render(<PermissionsStep ctx={ctx()} />);

    await userEvent.click(await screen.findByRole("button", { name: "Open System Settings" }));
    expect(opened).toEqual([{ kind: "systemAudio" }]);
    expect(screen.getByText(/Skip — I only record/)).toBeTruthy();
  });

  it("keeps Screen Recording before macOS 14.2", async () => {
    mockTauri({ permissions_status: () => perms("unsupported") });
    render(<PermissionsStep ctx={ctx()} />);

    expect(await screen.findByText(/macOS bundles system-audio capture/)).toBeTruthy();
  });
});

describe("onboarding permissions on Windows", () => {
  it("asks for the microphone only and points a refusal at Windows' privacy page", async () => {
    setPlatform("windows");
    const opened: unknown[] = [];
    mockTauri({
      permissions_status: () => ({
        microphone: "denied",
        screen: "unsupported",
        systemAudio: "unsupported",
        notifications: "granted",
      }),
      permissions_open_settings: (args) => {
        opened.push(args);
        return null;
      },
    });
    render(<PermissionsStep ctx={ctx()} />);

    expect(await screen.findByText(/Privacy & security → Microphone/)).toBeTruthy();
    expect(screen.queryByText("System audio")).toBeNull();
    expect(screen.queryByText(/Screen Recording/)).toBeNull();
    expect(screen.queryByText(/macOS|System Settings/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open Windows Settings" }));
    expect(opened).toEqual([{ kind: "microphone" }]);
  });

  it("continues once the microphone is on, with no system-audio skip", async () => {
    setPlatform("windows");
    mockTauri({
      permissions_status: () => ({
        microphone: "granted",
        screen: "unsupported",
        systemAudio: "unsupported",
        notifications: "granted",
      }),
    });
    const step = ctx();
    render(<PermissionsStep ctx={step} />);

    await screen.findByText("Microphone");
    expect(screen.queryByText(/in-person meetings/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(step.goNext).toHaveBeenCalled();
  });
});
