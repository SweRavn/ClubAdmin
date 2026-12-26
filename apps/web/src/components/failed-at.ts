// SPDX-License-Identifier: AGPL-3.0-only
// Where a form failed (P3.33, ADR 0055): the page's error is shown by the
// button that was pressed (error-at-button.tsx), not only at the top, which
// is off the screen in a long form. And a choice saved with one tap
// (`data-now`) shows at once, and is undone if it is not saved.

/** On a choice's buttons: shown as chosen at once; the value is what is said when it could not be sent. */
export const NOW = "data-now";

let host: HTMLElement | null = null;
const listeners = new Set<() => void>();

const changed = () => {
  for (const listener of listeners) listener();
};
export const onHostChange = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
/** The place by the button of the form that failed last, while it is on the page. */
export const errorHost = (): HTMLElement | null => (host?.isConnected ? host : null);

export function clearFailure(): void {
  if (!host) return;
  host.remove();
  host = null;
  changed();
}

/** Makes the place after the button (after its group of choices), else last in the form. */
export function failedAt(form: HTMLElement, button: HTMLElement | null, text?: string): void {
  clearFailure();
  const place = document.createElement("div");
  place.className = "w-full basis-full scroll-my-24 text-left";
  const by = button?.closest<HTMLElement>("[role='group']") ?? button;
  // A button that is not seen (a menu that closed) has no place next to it.
  if (by?.isConnected && by.getClientRects().length > 0) by.after(place);
  else form.append(place);
  if (text !== undefined) {
    const message = document.createElement("p");
    message.setAttribute("role", "alert");
    message.dataset.testid = "not-saved";
    message.className = "mt-1 rounded-md bg-protected-soft px-3 py-2 text-sm";
    message.textContent = text;
    place.append(message);
    place.scrollIntoView({ block: "nearest" });
  }
  host = place;
  // What the page itself says is moved here; a text of its own is not mixed with it.
  if (text === undefined) changed();
}

/** Shows a choice as made; returns how to undo it. */
export function showChoice(button: HTMLButtonElement): () => void {
  const buttons = Array.from(button.form?.elements ?? []).filter(
    (b) => b instanceof HTMLButtonElement && b.name === button.name && b.hasAttribute(NOW),
  );
  const before = buttons.map((b) => b.getAttribute("aria-pressed") ?? "false");
  for (const b of buttons) b.setAttribute("aria-pressed", String(b === button));
  return () => {
    for (const [i, b] of buttons.entries()) b.setAttribute("aria-pressed", before[i] ?? "false");
  };
}
