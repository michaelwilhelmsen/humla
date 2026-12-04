import { describe, expect, it } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockTauri } from "../test/tauri";
import { MeetingNotice } from "./MeetingNotice";

function setup(opts: {
  completed?: string | null;
  notice?: string | null;
  supported?: boolean | "error";
  notifications?: string;
  answer?: string | "error";
}) {
  const writes: Record<string, string> = {};
  const asked: string[] = [];
  const opened: string[] = [];
  const macOS = { notifications: opts.notifications ?? "granted" };
  const status = (notifications: string) => ({
    microphone: "granted",
    screen: "granted",
    systemAudio: "granted",
    notifications,
  });
  mockTauri({
    settings_get: (args) => {
      const key = (args as { key: string }).key;
      if (key in writes) return writes[key];
      if (key === "onboarding_completed") return opts.completed === undefined ? "true" : opts.completed;
      if (key === "meeting_notice") return opts.notice ?? null;
      return null;
    },
    settings_set: (args) => {
      const { key, value } = args as { key: string; value: string };
      writes[key] = value;
      return null;
    },
    meeting_detection_supported: () => {
      if (opts.supported === "error") throw new Error("no answer");
      return opts.supported ?? true;
    },
    permissions_status: () => status(macOS.notifications),
    permissions_request: (args) => {
      asked.push((args as { kind: string }).kind);
      if (opts.answer === "error") throw new Error("macOS didn't answer");
      return status(opts.answer ?? "granted");
    },
    permissions_open_settings: (args) => {
      opened.push((args as { kind: string }).kind);
      return null;
    },
  });
  return { writes, asked, opened, macOS };
}

describe("MeetingNotice", () => {
  it("tells an install that finished setup that Humla now notices meetings", async () => {
    setup({});
    render(<MeetingNotice />);
    expect(await screen.findByRole("heading", { name: "Humla now notices meetings" })).toBeTruthy();
    expect(
      screen.getByText("It offers to take notes when you start a meeting, and never records on its own."),
    ).toBeTruthy();
  });

  it("waits while setup is unfinished, since the wizard explains it", async () => {
    setup({ completed: null });
    const { container } = render(<MeetingNotice />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("is not shown again once seen", async () => {
    setup({ notice: "seen" });
    const { container } = render(<MeetingNotice />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("is not shown on a Mac too old to detect meetings", async () => {
    setup({ supported: false });
    const { container } = render(<MeetingNotice />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("goes for good once acknowledged", async () => {
    const { writes } = setup({});
    const first = render(<MeetingNotice />);
    await userEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();

    const relaunched = render(<MeetingNotice />);
    await act(async () => {});
    expect(relaunched.container).toBeEmptyDOMElement();
    expect(writes.auto_detect_meetings).toBeUndefined();
  });

  it("turns meeting detection off from the card", async () => {
    const { writes } = setup({});
    const { container } = render(<MeetingNotice />);
    await userEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    expect(writes.auto_detect_meetings).toBe("false");
    expect(writes.meeting_notice).toBe("seen");
    expect(container).toBeEmptyDOMElement();
  });

  it("asks for notifications when macOS never has, since the offer is one", async () => {
    const { asked, writes } = setup({ notifications: "not_determined", answer: "granted" });
    const { container } = render(<MeetingNotice />);
    await userEvent.click(await screen.findByRole("button", { name: "Allow notifications" }));
    expect(asked).toEqual(["notifications"]);
    expect(writes.meeting_notice).toBe("seen");
    expect(container).toBeEmptyDOMElement();
  });

  it("says the offer won't show when notifications are declined at the prompt", async () => {
    setup({ notifications: "not_determined", answer: "denied" });
    render(<MeetingNotice />);
    await userEvent.click(await screen.findByRole("button", { name: "Allow notifications" }));
    expect(await screen.findByText(/Notifications are off for Humla, so you won't see the offer\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Got it" })).toBeTruthy();
  });

  it("points to System Settings when notifications are off", async () => {
    const { opened } = setup({ notifications: "denied" });
    render(<MeetingNotice />);
    expect(await screen.findByText(/Notifications are off for Humla, so you won't see the offer\./)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(opened).toEqual(["notifications"]);
  });

  it("stays, unseen, when macOS couldn't be asked", async () => {
    const { writes } = setup({ notifications: "not_determined", answer: "error" });
    render(<MeetingNotice />);
    await userEvent.click(await screen.findByRole("button", { name: "Allow notifications" }));
    expect(screen.getByRole("heading", { name: "Humla now notices meetings" })).toBeTruthy();
    expect(writes.meeting_notice).toBeUndefined();
  });

  it("notices notifications turned on in System Settings on coming back", async () => {
    const { macOS } = setup({ notifications: "denied" });
    render(<MeetingNotice />);
    expect(await screen.findByText(/Notifications are off for Humla/)).toBeTruthy();
    macOS.notifications = "granted";
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(screen.queryByText(/Notifications are off for Humla/)).toBeNull());
  });

  it("is shown when the version check fails, as the feature is on then too", async () => {
    setup({ supported: "error" });
    render(<MeetingNotice />);
    expect(await screen.findByRole("heading", { name: "Humla now notices meetings" })).toBeTruthy();
  });
});
