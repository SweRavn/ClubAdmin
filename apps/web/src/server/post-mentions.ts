// SPDX-License-Identifier: AGPL-3.0-only
// People in a post's text (P3.11 part B, ADR 0077, decision 9). The API keeps
// `@{person ID}`; the text field shows `@Name`. The form carries which name
// is whom (hidden `m.<person ID>` fields), so it works without a script.
import { isUuid } from "@laganda/shared";

export interface MentionLabel {
  id: string;
  label: string;
}

/** A label each, also for two with the same name. */
export function mentionLabels(people: readonly MentionLabel[]): MentionLabel[] {
  const used = new Set<string>();
  const ids = new Set<string>();
  return people.flatMap(({ id, label: name }) => {
    if (ids.has(id)) return [];
    ids.add(id);
    let label = name;
    for (let n = 2; used.has(label); n++) label = `${name} ${n}`;
    used.add(label);
    return [{ id, label }];
  });
}

/**
 * The text as it is edited. Somebody the reader may not see is `someone`
 * and stays in the text; somebody taken away is only the word.
 */
export function toEditable(
  body: string,
  people: readonly MentionLabel[],
  someone: string,
): { text: string; labels: MentionLabel[] } {
  const known = new Set(people.map((p) => p.id));
  const unseen = [...body.matchAll(/@\{([^{}\n]+)\}/g)]
    .map((m) => m[1]!)
    .filter((id) => isUuid(id) && !known.has(id));
  const labels = mentionLabels([...people, ...unseen.map((id) => ({ id, label: someone }))]);
  const byId = new Map(labels.map((l) => [l.id, l.label]));
  const text = body.replace(/@\{([^{}\n]*)\}/g, (_token, id: string) => {
    const label = byId.get(id);
    return label ? `@${label}` : someone;
  });
  return { text, labels };
}

/** What the form says `@Name` means, read from its `m.<person ID>` fields. */
export function labelsOf(form: FormData): MentionLabel[] {
  return [...form.entries()].flatMap(([name, value]) => {
    const id = name.startsWith("m.") ? name.slice(2) : "";
    return isUuid(id) && typeof value === "string" && value ? [{ id, label: value }] : [];
  });
}

/** The text as it is kept: a full name, or a first name only one of them has. */
export function fromEditable(text: string, labels: readonly MentionLabel[]): string {
  const names = new Map<string, string | null>();
  for (const { id, label } of labels) {
    const first = label.split(" ")[0]!.toLocaleLowerCase("sv");
    names.set(first, names.has(first) ? null : id);
  }
  for (const { id, label } of labels) names.set(label.toLocaleLowerCase("sv"), id);
  // The longest first: "Anna Berg" before "Anna".
  const sorted = [...names].sort(([a], [b]) => b.length - a.length);
  const low = text.toLocaleLowerCase("sv");
  let out = "";
  for (let at = 0; at < text.length;) {
    const found =
      // "alva@..." is an address, which the check looks for as it is.
      text[at] === "@" && low.length === text.length && !/[\p{L}\p{N}._-]/u.test(text[at - 1] ?? "")
        ? sorted.find(
            ([name]) =>
              low.startsWith(name, at + 1) &&
              // The whole name, or in the genitive ("@Alvas mål").
              /^s?(?![\p{L}\p{N}])/iu.test(text.slice(at + 1 + name.length)),
          )
        : undefined;
    if (found?.[1]) {
      out += `@{${found[1]}}`;
      at += 1 + found[0].length;
    } else {
      out += text[at]!;
      at++;
    }
  }
  return out;
}
