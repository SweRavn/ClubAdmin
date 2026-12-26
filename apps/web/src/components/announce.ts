// SPDX-License-Identifier: AGPL-3.0-only
// Says a short text to screen readers (ADR 0055): "Sparat", "Kopierad". One
// live region for the page, made the first time and filled a moment later, as
// a region that arrives with its text is not read everywhere.

const ID = "announcer";
let timer: ReturnType<typeof setTimeout> | null = null;

export function announce(text: string): void {
  let region = document.getElementById(ID);
  if (!region) {
    region = document.createElement("div");
    region.id = ID;
    region.className = "sr-only";
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  // Emptied first, so the same text again is read again.
  region.textContent = "";
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    region.textContent = text;
  }, 100);
}
