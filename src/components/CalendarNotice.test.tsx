import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emit } from "@tauri-apps/api/event";
import { mockTauri } from "../test/tauri";
import { CalendarNotice } from "./CalendarNotice";

/** What macOS and the settings table hold; `answers` is what the user says to
 *  macOS's prompts. */
function setup(
  opts: {
    settings?: Record<string, string>;
    access?: string;
    notifications?: string;
    answers?: { calendar?: string; notifications?: string };
    supported?: boolean;
  } = {},
) {
  const mac = { access: opts.access ?? "not_determined", notifications: opts.notifications ?? "granted" };
  const settings: Record<string, string> = { onboarding_completed: "true", ...opts.settings };
  const calls = { access: 0, opened: [] as string[] };
  mockTauri(
    {
      settings_get: (args) => settings[(args as { key: string }).key] ?? null,
      settings_set: (args) => {
        const { key, value } = args as { key: string; value: string };
        settings[key] = value;
        return null;
      },
      meeting_detection_supported: () => opts.supported ?? true,
      calendar_access: () => {
        calls.access += 1;
        return mac.access;
      },
      notifications_status: () => mac.notifications,
      permissions_request: async (args) => {
        const { kind } = args as { kind: "calendar" | "notifications" };
        if (kind === "calendar") {
          mac.access = opts.answers?.calendar ?? "granted";
          await emit("calendar_changed");
        } else {
          mac.notifications = opts.answers?.notifications ?? "granted";
        }
        return { notifications: mac.notifications };
      },
      permissions_open_settings: (args) => {
        calls.opened.push((args as { kind: string }).kind);
        return null;
      },
    },
    { events: true },
  );
  return { mac, settings, calls };
}

const heading = (name: string) => screen.findByRole("heading", { name }, { timeout: 3_000 });
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

describe("Home: the calendar card", () => {
  it("connects the calendar, then offers what the notifications need", async () => {
    const { settings } = setup({ notifications: "not_determined" });
    render(<CalendarNotice />);
    expect(await heading("Connect your calendar")).toBeTruthy();
    await press("Connect calendar");
    expect(await heading("Let Humla tell you when a meeting starts")).toBeTruthy();
    await press("Allow notifications");
    expect(await heading("Keep Humla running in the menu bar")).toBeTruthy();
    expect(settings.calendar_notice).toBeUndefined();
    await press("Keep running");
    await waitFor(() => expect(screen.queryByRole("heading")).toBeNull());
    expect(settings).toMatchObject({ close_to_tray: "true", calendar_notice: "seen" });
  });

  it("is gone for good after Not now, and macOS is never asked", async () => {
    const { settings, mac } = setup();
    render(<CalendarNotice />);
    await press("Not now");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(settings.calendar_notice).toBe("seen");
    expect(mac.access).toBe("not_determined");
  });

  it("is gone for good when the calendar is turned down in macOS", async () => {
    const { settings } = setup({ answers: { calendar: "denied" } });
    render(<CalendarNotice />);
    await press("Connect calendar");
    await waitFor(() => expect(screen.queryByRole("heading")).toBeNull(), { timeout: 3_000 });
    expect(settings.calendar_notice).toBe("seen");
  });

  it("points to System Settings where notifications are off", async () => {
    const { calls } = setup({ access: "granted", notifications: "denied" });
    render(<CalendarNotice />);
    expect(await screen.findByText("Notifications are off for Humla.")).toBeTruthy();
    await press("Open System Settings");
    expect(calls.opened).toEqual(["notifications"]);
  });

  it("asks nothing once everything is in place", async () => {
    const { settings } = setup({ access: "granted", settings: { close_to_tray: "true" } });
    render(<CalendarNotice />);
    await waitFor(() => expect(settings.calendar_notice).toBe("seen"));
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it.each([
    ["it was answered before", { settings: { calendar_notice: "seen" } }],
    ["the onboarding wizard is still ahead", { settings: { onboarding_completed: "false" } }],
    ["this macOS has no full calendar access", { supported: false }],
  ])("isn't there when %s, and the calendar isn't asked about", async (_, opts) => {
    const { calls } = setup(opts);
    render(<CalendarNotice />);
    await settle();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(calls.access).toBe(0);
  });

  it("isn't there when the calendar doesn't answer, but can come back", async () => {
    const { settings } = setup();
    const read = vi.fn(() => Promise.reject(new Error("no answer")));
    mockTauri({
      settings_get: (args) => settings[(args as { key: string }).key] ?? null,
      meeting_detection_supported: () => true,
      calendar_access: read,
    });
    render(<CalendarNotice />);
    await waitFor(() => expect(read).toHaveBeenCalled());
    await settle();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(settings.calendar_notice).toBeUndefined();
  });
});
