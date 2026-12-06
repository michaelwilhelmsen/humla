import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { requestFind } from "./findInNote";
import { useNoteFind } from "./useNoteFind";

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;

describe("useNoteFind", () => {
  it("reopens without the transcript row the last search stepped to", () => {
    const { result } = renderHook(() => useNoteFind(null, () => {}), { wrapper });
    act(() => requestFind());
    act(() => result.current.setRow(40));
    expect(result.current.row).toBe(40);

    act(() => result.current.close());
    act(() => requestFind());
    expect(result.current.open).toBe(true);
    expect(result.current.row).toBeNull();
  });
});
