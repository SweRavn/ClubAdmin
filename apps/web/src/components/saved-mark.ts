// SPDX-License-Identifier: AGPL-3.0-only
// What a form saved in place shows (ADR 0055, rule 10): "✓ Sparat" next to
// the button that was used. One mark on the page at a time, gone when the
// form is changed or its editor opened again. Like the field errors
// (field-errors.ts) it is put next to what the server rendered, so no page
// needs code for it. Fetched when a form is first sent (enhanced-form.tsx).

import { announce } from "./announce.ts";

export { announce };

/** A `<details>` that a save inside it does not close (a plan put together in steps). */
const STAYS_OPEN = "data-stays-open";

let mark: HTMLElement | null = null;

export function clearSavedMark(): void {
  mark?.remove();
  mark = null;
}

/**
 * The editor that a save of the form closes: the nearest `<details>`, unless
 * it stays open. A button of its own among other forms there ("Dela") is a
 * choice, not the edit: it closes nothing.
 */
export function editorOf(form: HTMLFormElement): HTMLDetailsElement | null {
  const details = form.closest("details");
  if (!details || details.hasAttribute(STAYS_OPEN)) return null;
  return hasFields(form) || details.querySelectorAll("form").length === 1 ? details : null;
}

/** Shows the mark after a button, or last in an editor's own button (its summary). */
export function showSavedMark(target: HTMLElement, text: string): void {
  clearSavedMark();
  mark = document.createElement("span");
  mark.className = "ca-saved";
  mark.dataset.testid = "saved-mark";
  mark.textContent = text;
  if (target.tagName === "SUMMARY") target.append(mark);
  else target.after(mark);
}

/** Closes the editor; its button is back and has the focus if the form had it. */
export function closeEditor(editor: HTMLDetailsElement, focus: boolean): HTMLElement | null {
  const button = editor.querySelector<HTMLElement>(":scope > summary");
  editor.open = false;
  if (focus) button?.focus();
  const onToggle = () => {
    if (!editor.open) return;
    editor.removeEventListener("toggle", onToggle);
    if (mark && button?.contains(mark)) clearSavedMark();
  };
  editor.addEventListener("toggle", onToggle);
  return button;
}

/** The form's elements the user fills in or chooses. */
export function hasFields(form: HTMLFormElement): boolean {
  return Array.from(form.elements).some(
    (e) =>
      (e instanceof HTMLInputElement && e.type !== "hidden") ||
      e instanceof HTMLSelectElement ||
      e instanceof HTMLTextAreaElement,
  );
}

export interface UsedButton {
  /** Its place among the form's buttons, from the end: rows are added before it. */
  fromEnd: number;
  text: string;
}
const buttonsOf = (form: HTMLFormElement) =>
  Array.from(form.elements).filter((e): e is HTMLButtonElement => e instanceof HTMLButtonElement);

/** The button the form was sent with, to find again; a choice (`aria-pressed`) shows its value itself. */
export function usedButton(form: HTMLFormElement, button: HTMLElement | null): UsedButton | null {
  const buttons = buttonsOf(form);
  const at = buttons.indexOf(button as HTMLButtonElement);
  if (!button || at < 0 || button.hasAttribute("aria-pressed")) return null;
  return { fromEnd: buttons.length - at, text: button.textContent };
}

export function sameButton(form: HTMLFormElement, used: UsedButton): HTMLElement | null {
  const button = buttonsOf(form).at(-used.fromEnd);
  return button?.textContent === used.text ? button : null;
}

/** Where the focus and the open sections in a form are, by order: its fields are made anew. */
export function placeIn(form: HTMLFormElement): {
  focused: boolean;
  restore: () => void;
} {
  const active = document.activeElement;
  const at = Array.from(form.elements).indexOf(active as Element);
  const name = active instanceof HTMLElement ? active.getAttribute("name") : null;
  const open = Array.from(form.querySelectorAll("details")).map((d) => d.open);
  return {
    // Some browsers do not focus a button that is clicked.
    focused: active === null || active === document.body || form.contains(active),
    restore: () => {
      const sections = Array.from(form.querySelectorAll("details"));
      if (sections.length === open.length) {
        for (const [i, d] of sections.entries()) d.open = open[i] ?? d.open;
      }
      const same = at >= 0 ? form.elements[at] : undefined;
      if (same instanceof HTMLElement && same.getAttribute("name") === name) {
        same.focus({ preventScroll: true });
      }
    },
  };
}

/**
 * Before the form's fields are made anew from what the server has; the
 * returned function, called when they are, closes the editor or puts the
 * focus back, and says that the form is saved.
 */
export function saying(form: HTMLFormElement, button: UsedButton | null, text: string): () => void {
  const place = placeIn(form);
  const marked = hasFields(form);
  return () => {
    const editor = editorOf(form);
    let target: HTMLElement | null;
    if (editor) target = closeEditor(editor, place.focused);
    else {
      place.restore();
      target = button ? sameButton(form, button) : null;
    }
    if (!marked) return;
    if (target) showSavedMark(target, text);
    announce(text);
  };
}
