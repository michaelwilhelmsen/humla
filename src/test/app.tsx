import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import App from "../App";
import { mockTauri } from "./tauri";

// Surfaces the real router URL so tests can assert on it — the settings
// dialog is route-backed, so open/close must be visible in the location.
// With `withState`, the history entry's state follows the URL after a `|`.
export function LocationProbe({ withState = false }: { withState?: boolean }) {
  const loc = useLocation();
  const at = loc.pathname + loc.search;
  return (
    <div data-testid="location">
      {withState ? `${at}|${JSON.stringify(loc.state ?? null)}` : at}
    </div>
  );
}

/** The text of each note card on the page, in order. */
export const cardTexts = () => screen.queryAllByRole("link").map((a) => a.textContent ?? "");

/** Picks `option` from a note grid's filter or sort menu, named `control`. */
export async function pickFilter(control: string, option: string) {
  await userEvent.click(screen.getByRole("button", { name: control }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: option }));
}

export function renderApp(
  initialPath = "/",
  handlers: Parameters<typeof mockTauri>[0] = {},
  options?: Parameters<typeof mockTauri>[1],
) {
  mockTauri(handlers, options);
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <App />
      <LocationProbe />
    </MemoryRouter>,
  );
}

export async function openSettingsFromSidebar() {
  await userEvent.click(screen.getByRole("link", { name: /settings/i }));
  return await screen.findByRole("dialog", { name: /settings/i });
}
