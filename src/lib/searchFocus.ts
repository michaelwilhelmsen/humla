// ⌘K lands in the sidebar's search field. A hidden sidebar has no field, so
// the layout is asked to show it and the field takes focus as it mounts.

const OPEN_EVENT = "humla:open-search";
let focusOnMount = false;

export function focusSearch(): void {
  const field = document.querySelector<HTMLInputElement>("[data-search-input]");
  if (field) {
    field.focus();
    field.select();
    return;
  }
  focusOnMount = true;
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** True once after `focusSearch` found no field to focus. */
export function takeFocusOnMount(): boolean {
  const pending = focusOnMount;
  focusOnMount = false;
  return pending;
}

export function onOpenSearch(listener: () => void): () => void {
  window.addEventListener(OPEN_EVENT, listener);
  return () => window.removeEventListener(OPEN_EVENT, listener);
}
