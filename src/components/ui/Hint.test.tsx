import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Hint } from "./Hint";

const TEXT = "Its events don't say who is invited.";

function show() {
  render(
    <>
      <input aria-label="Name" />
      <Hint text={TEXT} />
    </>,
  );
  return screen.getByRole("button", { name: TEXT });
}

const panel = () => screen.queryByRole("tooltip");

afterEach(() => vi.restoreAllMocks());

describe("Hint", () => {
  it("shows its text while the pointer is on it, or on the text", async () => {
    const icon = show();
    expect(panel()).toBeNull();
    fireEvent.pointerOver(icon, { relatedTarget: document.body });
    const text = await screen.findByRole("tooltip");
    expect(text.textContent).toBe(TEXT);
    fireEvent.pointerOut(icon, { relatedTarget: text });
    expect(panel()).not.toBeNull();
    fireEvent.pointerOut(text, { relatedTarget: document.body });
    await waitFor(() => expect(panel()).toBeNull());
  });

  it("stays when the icon is pressed", async () => {
    const icon = show();
    await userEvent.click(icon);
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    await userEvent.click(icon);
    expect(panel()).not.toBeNull();
  });

  it("shows it to the keyboard, and Escape closes nothing else", async () => {
    show();
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    await userEvent.tab();
    await userEvent.tab();
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    outside.mockClear();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(panel()).toBeNull());
    expect(outside).not.toHaveBeenCalled();
    window.removeEventListener("keydown", outside);
  });

  it("leaves the focus where it is", async () => {
    const icon = show();
    const name = screen.getByRole("textbox");
    name.focus();
    await userEvent.hover(icon);
    await screen.findByRole("tooltip");
    expect(document.activeElement).toBe(name);
    await userEvent.unhover(icon);
    await waitFor(() => expect(panel()).toBeNull());
    expect(document.activeElement).toBe(name);
  });
});
