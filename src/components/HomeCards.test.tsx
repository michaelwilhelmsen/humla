import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { HomeCards, useHomeCard } from "./HomeCards";

type Wants = boolean | null;

function Card({ name, wants }: { name: Parameters<typeof useHomeCard>[0]; wants: Wants }) {
  return useHomeCard(name, wants) ? <p>{name}</p> : null;
}

const cards = (calendar: Wants, meetings: Wants, speakers: Wants) => (
  <HomeCards>
    <Card name="speaker-labels" wants={speakers} />
    <Card name="system-audio" wants={false} />
    <Card name="meetings" wants={meetings} />
    <Card name="calendar" wants={calendar} />
  </HomeCards>
);

const shown = () => screen.queryAllByRole("paragraph").map((p) => p.textContent);

describe("Home's cards", () => {
  it("show one at a time, the newest first", () => {
    render(cards(true, true, true));
    expect(shown()).toEqual(["calendar"]);
  });

  it("wait for a newer one to know whether it has something to say", () => {
    const { rerender } = render(cards(null, true, true));
    expect(shown()).toEqual([]);
    rerender(cards(false, true, true));
    expect(shown()).toEqual(["meetings"]);
  });

  it("don't wait for an older one", () => {
    render(cards(false, true, null));
    expect(shown()).toEqual(["meetings"]);
  });

  it("put nothing in the place of one that was closed", () => {
    const { rerender } = render(cards(true, true, true));
    rerender(cards(false, true, true));
    expect(shown()).toEqual([]);
  });

  it("start again the next time Home is opened", () => {
    render(cards(true, true, true)).unmount();
    render(cards(false, true, true));
    expect(shown()).toEqual(["meetings"]);
  });
});
