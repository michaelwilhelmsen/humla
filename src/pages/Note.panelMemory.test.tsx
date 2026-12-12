import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "../test/app";
import { makeNote } from "../test/fixtures";
import { mockLayoutBox } from "../test/layout";

// The context panel opens on every note the way the user last left it.

beforeAll(() => mockLayoutBox({ clientBox: false }));
beforeEach(() => localStorage.clear());

function openNote(id: string) {
  const note = makeNote({ id, title: `Note ${id}` });
  renderApp(`/note/${id}`, {
    notes_list: () => [note],
    notes_get: () => note,
    note_timeline: () => [],
  });
}

const toggle = () => screen.findByRole("button", { name: "Toggle context panel" });

describe("the note's context panel", () => {
  it("keeps a closed panel out of the focus order and returns focus to its toggle", async () => {
    openNote("n1");
    await userEvent.click(await screen.findByRole("button", { name: "Close panel" }));
    expect(await toggle()).toHaveFocus();
    expect(document.querySelector("main aside")).toHaveAttribute("inert");
  });

  it("offers recording without empty summary actions on a blank note", async () => {
    openNote("n1");
    await screen.findByRole("button", { name: "Record" });
    expect(screen.queryByRole("button", { name: /summarize|regenerate summary/i })).toBeNull();
  });

  it("keeps every view available through the narrow panel menu", async () => {
    localStorage.setItem("humla.panelWidth", "260");
    openNote("n1");
    await userEvent.click(await screen.findByRole("button", { name: "Summary" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Transcript" }));
    expect(await screen.findByText("No transcript yet.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Transcript" }));
    expect(screen.getByRole("menuitemradio", { name: "Chat" })).toBeEnabled();
  });

  it("opens by default", async () => {
    openNote("n1");
    expect(await toggle()).toHaveAttribute("aria-pressed", "true");
  });

  it("stays closed on the next note once the user closed it", async () => {
    openNote("n1");
    await userEvent.click(await toggle());
    expect(await toggle()).toHaveAttribute("aria-pressed", "false");
    cleanup();

    openNote("n2");
    expect(await toggle()).toHaveAttribute("aria-pressed", "false");
  });

  it("reopens on the next note once the user opened it again", async () => {
    localStorage.setItem("humla.panelOpen", "false");
    openNote("n1");
    await userEvent.click(await toggle());
    cleanup();

    openNote("n2");
    expect(await toggle()).toHaveAttribute("aria-pressed", "true");
  });

  it("opens at the width the user last dragged it to", async () => {
    localStorage.setItem("humla.panelWidth", "520");
    openNote("n1");
    await toggle();
    const panel = document.querySelector<HTMLElement>("[aria-hidden='false'][style*='width']");
    expect(panel?.style.width).toBe("520px");
  });
});

describe("the context panel's window cap", () => {
  it("gives way to the body column on a narrow window, keeping the saved width", async () => {
    const clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
    Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 900 });
    try {
      localStorage.setItem("humla.panelWidth", "600");
      openNote("n1");
      await toggle();
      const panel = document.querySelector<HTMLElement>("[aria-hidden='false'][style*='width']");
      expect(panel?.style.width).toBe("474px");
      expect(localStorage.getItem("humla.panelWidth")).toBe("600");
    } finally {
      if (clientWidth) Object.defineProperty(Element.prototype, "clientWidth", clientWidth);
    }
  });
});
