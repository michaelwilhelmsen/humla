import { describe, expect, it } from "vitest";
import { makeNote } from "../test/fixtures";
import { resolveStoredSort, sortNotes } from "./noteSort";

const notes = [
  makeNote({ id: "a", title: "Øvelse", created_at: 2, updated_at: 9 }),
  makeNote({ id: "b", title: "", created_at: 3, updated_at: 3 }),
  makeNote({ id: "c", title: "alpha 10", created_at: 1, updated_at: 5 }),
  makeNote({ id: "d", title: "Alpha 9", created_at: 4, updated_at: 4 }),
];
const ids = (sort: Parameters<typeof sortNotes>[1]) => sortNotes(notes, sort).map((n) => n.id);

describe("sortNotes", () => {
  it("orders by when a note was made, either way", () => {
    expect(ids("newest")).toEqual(["d", "b", "a", "c"]);
    expect(ids("oldest")).toEqual(["c", "a", "b", "d"]);
  });

  it("puts the most recently edited first", () => {
    expect(ids("edited")).toEqual(["a", "c", "d", "b"]);
  });

  it("orders titles ignoring case, numbers by value, untitled last", () => {
    const order = ids("title");
    expect(order.slice(0, 2)).toEqual(["d", "c"]);
    expect(order[order.length - 1]).toBe("b");
  });

  it("leaves the list it was given alone", () => {
    const copy = [...notes];
    sortNotes(notes, "title");
    expect(notes).toEqual(copy);
  });
});

describe("resolveStoredSort", () => {
  it("keeps a known choice and falls back to newest", () => {
    expect(resolveStoredSort("title")).toBe("title");
    expect(resolveStoredSort("bogus")).toBe("newest");
    expect(resolveStoredSort(null)).toBe("newest");
  });
});
