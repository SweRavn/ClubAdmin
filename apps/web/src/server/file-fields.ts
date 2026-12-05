// SPDX-License-Identifier: AGPL-3.0-only
// Small text files in a posted form (P3.6: a plugin's certificate and key):
// a file field named `asText:<field>` becomes the text field `<field>`, so
// the form actions keep reading text only. Files over the limit or that are
// not UTF-8 text are left out (the action then sees no value).

/** The prefix of a file field whose text becomes another field. */
export const FILE_AS_TEXT = "asText:";

const MAX_BYTES = 16 * 1024;

export async function inlineTextFiles(form: FormData): Promise<void> {
  for (const key of [...new Set(form.keys())]) {
    if (!key.startsWith(FILE_AS_TEXT)) continue;
    const value = form.get(key);
    form.delete(key);
    if (typeof value === "string" || value === null) continue;
    if (value.size === 0 || value.size > MAX_BYTES) continue;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await value.arrayBuffer());
      if (text.trim() !== "") form.set(key.slice(FILE_AS_TEXT.length), text);
    } catch {
      // Not text: ignored.
    }
  }
}
