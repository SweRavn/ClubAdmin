// SPDX-License-Identifier: AGPL-3.0-only
// What a form holds, and whether that is something else than was saved.

/** Fields that are not the user's (the CSRF token, where to return). */
export const SKIPPED: ReadonlySet<string> = new Set(["csrf", "back"]);

const lines = (value: string) => value.replace(/\r\n?/g, "\n");
/** Whether a field says something else than the server wrote in it. */
export function isChanged(element: Element): boolean {
  if (element instanceof HTMLTextAreaElement)
    return lines(element.value) !== lines(element.defaultValue);
  if (element instanceof HTMLSelectElement) {
    const options = Array.from(element.options);
    // Without a chosen option in the HTML the browser shows the first.
    if (!element.multiple && !options.some((o) => o.defaultSelected))
      return element.selectedIndex > 0;
    return options.some((o) => o.selected !== o.defaultSelected);
  }
  if (!(element instanceof HTMLInputElement) || element.type === "hidden") return false;
  if (element.type === "checkbox" || element.type === "radio")
    return element.checked !== element.defaultChecked;
  return element.type === "file" ? element.value !== "" : element.value !== element.defaultValue;
}

/** Everything the form would send, to compare with (hidden fields too: rows are moved with them). */
export function valuesOf(form: HTMLFormElement): string {
  return JSON.stringify(
    Array.from(new FormData(form))
      .filter(([name]) => !SKIPPED.has(name))
      .map(([name, value]) => [name, typeof value === "string" ? value : [value.name, value.size]]),
  );
}
