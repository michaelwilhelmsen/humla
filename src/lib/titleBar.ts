import { isWindows } from "./platform";
import { trafficLightSpacerCssPx } from "./zoom";

// The window's title-bar zone. On macOS the webview runs under the title bar
// (`titleBarStyle: Overlay`) with the traffic lights over the nav card's
// top-left corner; Windows draws a native title bar above the webview, so
// nothing in the page has to make room for window controls there.

/** Height in CSS px of the strip at the top of the nav card. */
export function navTopInsetPx(zoom: number): number {
  return isWindows() ? 10 : trafficLightSpacerCssPx(zoom);
}

/** A title-bar row's left padding while the sidebar is collapsed: clear of the
 *  expand button, and on macOS of the traffic lights before it. */
export function collapsedRowInset(): string {
  return isWindows() ? "pl-[50px]" : "pl-[116px]";
}

/** Where the collapsed sidebar's expand button sits. */
export function expandButtonLeft(): string {
  return isWindows() ? "left-1.5" : "left-[72px]";
}
