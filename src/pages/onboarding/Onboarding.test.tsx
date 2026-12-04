import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockTauri } from "../../test/tauri";
import { Onboarding } from "./Onboarding";

function setup(supported: boolean) {
  mockTauri({
    settings_get: () => null,
    settings_set: () => null,
    meeting_detection_supported: () => supported,
    permissions_status: () => ({
      microphone: "granted",
      screen: "granted",
      systemAudio: "granted",
      notifications: "granted",
    }),
  });
}

const permissions = () => screen.findByRole("heading", { name: "Grant recording permissions" });
const meetings = () => screen.findByRole("heading", { name: "Humla can notice your meetings" });
const language = () => screen.findByRole("heading", { name: "What language are your meetings mostly in?" });
const continueButton = () => screen.findByRole("button", { name: /^Continue/ });

describe("onboarding: the meetings step", () => {
  it("follows the permissions step", async () => {
    setup(true);
    render(<Onboarding startAt="permissions" />);
    await permissions();
    await userEvent.click(await continueButton());
    expect(await meetings()).toBeTruthy();
    await userEvent.click(await continueButton());
    expect(await language()).toBeTruthy();
  });

  it("is passed over both ways on a Mac too old to detect meetings", async () => {
    setup(false);
    render(<Onboarding startAt="permissions" />);
    await permissions();
    await userEvent.click(await continueButton());
    expect(await language()).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await permissions()).toBeTruthy();
  });
});
