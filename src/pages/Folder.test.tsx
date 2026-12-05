import { describe, it, expect, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Folder } from "./Folder";
import { mockTauri } from "../test/tauri";
import { useNotesStore } from "../lib/store";
import { makeNote } from "../test/fixtures";

beforeEach(() => {
  useNotesStore.setState({ notes: [], folders: [], clients: [], recordedNoteIds: new Set() });
});

function renderFolder(entry = "/folder/f1") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/folder/:id" element={<Folder />} />
      </Routes>
    </MemoryRouter>,
  );
}

// The state dot is shared with All notes, and a note that reads Recorded on one
// view must not read Empty on the other.
describe("Folder view", () => {
  it("draws a recorded note's state the same way All notes does", () => {
    mockTauri();
    useNotesStore.setState({
      folders: [{ id: "f1", name: "Work", created_at: 0, updated_at: 0 }],
      notes: [makeNote({ id: "n1", title: "Alpha", folder_id: "f1" })],
      recordedNoteIds: new Set(["n1"]),
    });
    renderFolder();

    expect(screen.getByRole("link", { name: /Alpha/ }).textContent).toContain("Recorded");
  });

  it("calls a note with nothing in it empty", () => {
    mockTauri();
    useNotesStore.setState({
      folders: [{ id: "f1", name: "Work", created_at: 0, updated_at: 0 }],
      notes: [makeNote({ id: "n1", title: "Alpha", folder_id: "f1" })],
    });
    renderFolder();

    expect(screen.getByRole("link", { name: /Alpha/ }).textContent).toContain("Empty");
  });
});

describe("Folder filters", () => {
  const FOLDERS = [
    { id: "f1", name: "Work", created_at: 0, updated_at: 0 },
    { id: "f2", name: "Home", created_at: 0, updated_at: 0 },
  ];

  async function pick(control: string, option: string) {
    await userEvent.click(screen.getByRole("button", { name: control }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: option }));
  }

  const titles = () => screen.getAllByRole("link").map((a) => a.textContent ?? "").join(" ");

  it("narrows the folder's own notes, and the count says how much is hidden", async () => {
    mockTauri();
    useNotesStore.setState({
      folders: FOLDERS,
      notes: [
        makeNote({ id: "n1", title: "Alpha", folder_id: "f1", summary: "s" }),
        makeNote({ id: "n2", title: "Beta", folder_id: "f1" }),
        makeNote({ id: "n3", title: "Gamma", folder_id: "f2", summary: "s" }),
      ],
    });
    renderFolder();

    await pick("Status", "Summarized");
    expect(titles()).toContain("Alpha");
    expect(titles()).not.toContain("Beta");
    // The other folder's note was never in reach to begin with.
    expect(titles()).not.toContain("Gamma");
    expect(screen.getByText("1 of 2")).toBeTruthy();
  });

  // Every note here is filed, in this folder.
  it("offers no unfiled toggle", () => {
    mockTauri();
    useNotesStore.setState({
      folders: FOLDERS,
      notes: [makeNote({ id: "n1", title: "Alpha", folder_id: "f1" })],
    });
    renderFolder();

    expect(screen.queryByRole("button", { name: /No folder/ })).toBeNull();
  });

  it("says the filter emptied the view, not that the folder is empty", async () => {
    mockTauri();
    useNotesStore.setState({
      folders: FOLDERS,
      notes: [makeNote({ id: "n1", title: "Alpha", folder_id: "f1" })],
    });
    renderFolder();

    await pick("Status", "Summarized");
    expect(screen.getByText("No notes match these filters.")).toBeTruthy();
    expect(screen.queryByText("No notes in this folder yet.")).toBeNull();
  });
});

// Switching folders is not a remount — the route's params change under the same
// component — so the filter has to be cleared deliberately or it silently
// narrows the next folder.
describe("Folder filter reset", () => {
  function Switcher() {
    const navigate = useNavigate();
    return <button onClick={() => navigate("/folder/f2")}>Go to Home</button>;
  }

  it("clears the filter when the folder changes", async () => {
    mockTauri();
    useNotesStore.setState({
      folders: [
        { id: "f1", name: "Work", created_at: 0, updated_at: 0 },
        { id: "f2", name: "Home", created_at: 0, updated_at: 0 },
      ],
      notes: [
        makeNote({ id: "n1", title: "Alpha", folder_id: "f1", summary: "s" }),
        makeNote({ id: "n2", title: "Beta", folder_id: "f2" }),
      ],
    });
    render(
      <MemoryRouter initialEntries={["/folder/f1"]}>
        <Switcher />
        <Routes>
          <Route path="/folder/:id" element={<Folder />} />
        </Routes>
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Status" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Summarized" }));
    expect(screen.getByRole("button", { name: "Status" }).textContent).toContain("Summarized");

    await userEvent.click(screen.getByRole("button", { name: "Go to Home" }));
    expect(screen.getByRole("link", { name: /Beta/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Status" }).textContent).toContain("Any status");
  });
});

describe("Folder search", () => {
  const FOLDERS = [
    { id: "f1", name: "Work", created_at: 0, updated_at: 0 },
    { id: "f2", name: "Home", created_at: 0, updated_at: 0 },
  ];

  function Probe() {
    const loc = useLocation();
    return (
      <div data-testid="where">
        {loc.pathname + loc.search}|{JSON.stringify(loc.state ?? null)}
      </div>
    );
  }

  function renderAt(entry: string) {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/folder/:id" element={<Folder />} />
          <Route path="*" element={null} />
        </Routes>
        <Probe />
      </MemoryRouter>,
    );
  }

  const where = () => screen.getByTestId("where").textContent ?? "";

  beforeEach(() => {
    useNotesStore.setState({
      folders: FOLDERS,
      notes: [
        makeNote({ id: "n1", title: "Acme kickoff", folder_id: "f1" }),
        makeNote({ id: "n2", title: "Retro", folder_id: "f1", transcript: "You: acme again" }),
        makeNote({ id: "n3", title: "Acme at home", folder_id: "f2" }),
      ],
    });
  });

  it("searches only the folder's notes", () => {
    mockTauri();
    renderAt("/folder/f1?q=acme");

    const shown = screen.getAllByRole("link").map((a) => a.textContent ?? "");
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain("Acme kickoff");
    expect(shown[1]).toContain("Transcript · You: acme again");
    expect(screen.queryByText(/Acme at home/)).toBeNull();
  });

  it("widens the same search to every note", async () => {
    mockTauri();
    renderAt("/folder/f1?q=acme&status=summarized");

    fireEvent.click(screen.getByRole("button", { name: /Search all notes/ }));

    await waitFor(() => expect(where()).toContain("/all-notes?q=acme&status=summarized|"));
  });

  it("says the folder had nothing, not the library", () => {
    mockTauri();
    renderAt("/folder/f2?q=retro");
    expect(screen.getByText("No notes in this folder match “retro”.")).toBeTruthy();
  });

  it("offers the same search over every note when the folder has none", async () => {
    mockTauri();
    renderAt("/folder/f2?q=retro");

    const offers = screen.getAllByRole("button", { name: /Search all notes/ });
    await userEvent.click(offers[offers.length - 1]);

    await waitFor(() => expect(where()).toContain("/all-notes?q=retro|"));
  });

  it("opens a note with the list it came from, so a search there runs here", async () => {
    mockTauri();
    renderAt("/folder/f1?q=acme");

    fireEvent.click(screen.getByRole("link", { name: /Acme kickoff/ }));

    await waitFor(() =>
      expect(where()).toBe('/note/n1|{"list":"/folder/f1?q=acme","field":null}'),
    );
  });
});

describe("Folder selection", () => {
  const FOLDERS = [
    { id: "f1", name: "Work", created_at: 0, updated_at: 0 },
    { id: "f2", name: "Home", created_at: 0, updated_at: 0 },
  ];

  function renderAt(entry: string) {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/folder/:id" element={<Folder />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  beforeEach(() => {
    useNotesStore.setState({
      folders: FOLDERS,
      notes: [
        makeNote({ id: "n1", title: "Acme kickoff", folder_id: "f1", created_at: 3 }),
        makeNote({ id: "n2", title: "Retro", folder_id: "f1", created_at: 2 }),
        makeNote({ id: "n3", title: "Acme pricing", folder_id: "f1", created_at: 1 }),
      ],
    });
  });

  it("selects with the checkbox and Shift, and the bar counts them", () => {
    mockTauri();
    renderAt("/folder/f1");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Acme kickoff" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Acme pricing" }), { shiftKey: true });

    expect(screen.getByText("3 selected")).toBeTruthy();
  });

  it("moves the selected search results out of the folder", async () => {
    const moved: unknown[] = [];
    mockTauri({ notes_move: (args) => void moved.push(args) });
    renderAt("/folder/f1?q=acme");

    fireEvent.click(screen.getByRole("link", { name: /Acme kickoff/ }), { metaKey: true });
    fireEvent.click(screen.getByRole("link", { name: /Acme pricing/ }), { shiftKey: true });
    await userEvent.click(screen.getByRole("button", { name: /Move to folder/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Home" }));

    await waitFor(() => expect(moved).toHaveLength(2));
    expect(screen.queryByRole("link", { name: /Acme/ })).toBeNull();
    expect(screen.queryByText(/selected/)).toBeNull();
  });
});
