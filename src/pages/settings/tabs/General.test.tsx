import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { GeneralTab } from "./General";
import { useLocaleStore } from "../../../lib/locale";
import { mockTauri } from "../../../test/tauri";

describe("Interface language", () => {
  beforeEach(() => mockTauri());

  it("matches macOS when no profile sets a default", () => {
    useLocaleStore.setState({ choice: null, locale: "en", managed: null });
    render(<GeneralTab />);
    expect(screen.getByRole("combobox", { name: "Interface language" })).toHaveTextContent("Match macOS");
    expect(screen.queryByText("This Mac's configuration sets the default.")).toBeNull();
  });

  it("names the profile's language as the default, and says where it comes from", () => {
    useLocaleStore.setState({ choice: null, locale: "en", managed: "nb" });
    render(<GeneralTab />);
    const select = screen.getByRole("combobox", { name: "Interface language" });
    expect(select).toHaveTextContent("Default (Norsk bokmål)");
    expect(select).not.toHaveTextContent("Match macOS");
    expect(screen.getByText("This Mac's configuration sets the default.")).toBeInTheDocument();
  });
});
