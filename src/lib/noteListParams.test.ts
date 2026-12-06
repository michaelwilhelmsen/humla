import { describe, it, expect } from "vitest";
import { NO_FILTER, UNASSIGNED } from "./noteList";
import { backLink, isListPath, listSearch, parseListParams, searchFrom, searchTarget } from "./noteListParams";

describe("list params", () => {
  it("round-trips the query and every filter through the URL", () => {
    const params = {
      q: "acme budget ",
      filter: { state: "summarized" as const, client: UNASSIGNED, owner: "u1", folder: UNASSIGNED },
    };
    const search = listSearch(params);
    expect(search).toBe("?q=acme+budget+&status=summarized&client=none&owner=u1&folder=none");
    expect(parseListParams(search)).toEqual(params);
  });

  it("writes nothing for no query and no filters", () => {
    expect(listSearch({ q: "", filter: NO_FILTER })).toBe("");
    expect(parseListParams("")).toEqual({ q: "", filter: NO_FILTER });
  });

  it("drops a status it doesn't know", () => {
    expect(parseListParams("?status=bogus").filter.state).toBeNull();
  });
});

describe("isListPath", () => {
  it("knows All notes and a folder, and nothing else", () => {
    expect(isListPath("/all-notes")).toBe(true);
    expect(isListPath("/folder/f1")).toBe(true);
    expect(isListPath("/folder/f1/chat")).toBe(false);
    expect(isListPath("/note/n1")).toBe(false);
    expect(isListPath("/")).toBe(false);
  });
});

describe("searchTarget", () => {
  it("searches the list in view, keeping its filters", () => {
    expect(searchTarget({ pathname: "/folder/f1", search: "?status=summarized&q=old" }, "acme")).toBe(
      "/folder/f1?q=acme&status=summarized",
    );
    expect(searchTarget({ pathname: "/all-notes", search: "?client=c1" }, "")).toBe(
      "/all-notes?client=c1",
    );
  });

  it("searches the list a note was opened from", () => {
    const at = { pathname: "/note/n1", search: "", state: { list: "/folder/f1?owner=u1&q=x" } };
    expect(searchTarget(at, "acme")).toBe("/folder/f1?q=acme&owner=u1");
  });

  it("searches every note from anywhere else", () => {
    expect(searchTarget({ pathname: "/note/n1", search: "" }, "acme")).toBe("/all-notes?q=acme");
    expect(searchTarget({ pathname: "/chat", search: "", state: { list: "/chat" } }, "acme")).toBe(
      "/all-notes?q=acme",
    );
  });
});

describe("searchFrom", () => {
  it("reads the search a note was opened from, and where its match was", () => {
    expect(searchFrom({ list: "/folder/f1?q=acme+demo&status=summarized", field: "transcript" })).toEqual({
      q: "acme demo",
      field: "transcript",
    });
  });

  it("is nothing for a list without a search, or no list at all", () => {
    expect(searchFrom({ list: "/all-notes?status=summarized" })).toBeNull();
    expect(searchFrom({ list: "/all-notes?q=%20%20" })).toBeNull();
    expect(searchFrom(null)).toBeNull();
    expect(searchFrom({ list: "/note/n2?q=acme" })).toBeNull();
  });

  it("drops a field it doesn't know", () => {
    expect(searchFrom({ list: "/all-notes?q=acme", field: "chat" })?.field).toBeNull();
  });
});

describe("backLink", () => {
  const folders = [
    { id: "f1", name: "Kunder" },
    { id: "f2", name: "Produkt" },
  ];

  it("goes back to the list the note was opened from, search and filters included", () => {
    expect(backLink({ list: "/all-notes?q=acme&status=summarized" }, folders, "f2")).toEqual({
      to: "/all-notes?q=acme&status=summarized",
      label: "All notes",
    });
    expect(backLink({ list: "/folder/f1?q=acme" }, folders, "f2")).toEqual({
      to: "/folder/f1?q=acme",
      label: "Kunder",
    });
  });

  it("goes to the note's folder when it was opened from no list, or from one that is gone", () => {
    expect(backLink(null, folders, "f2")).toEqual({ to: "/folder/f2", label: "Produkt" });
    expect(backLink({ list: "/folder/gone?q=acme" }, folders, "f2")).toEqual({ to: "/folder/f2", label: "Produkt" });
  });

  it("goes to All notes when there is neither", () => {
    expect(backLink(null, folders, null)).toEqual({ to: "/all-notes", label: "All notes" });
    expect(backLink(null, folders, "gone")).toEqual({ to: "/all-notes", label: "All notes" });
  });
});
