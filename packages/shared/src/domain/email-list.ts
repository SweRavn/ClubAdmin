// SPDX-License-Identifier: AGPL-3.0-only
// Several email addresses typed or pasted into one field: separated by
// commas, semicolons, spaces or new lines, also as mail programs copy them
// ("Anna Berg <anna@example.org>, ...").

import { EmailSchema } from "./schemas.ts";

export interface EmailList {
  /** Normalised (lower case), each once, in the order they were written. */
  emails: string[];
  /** What is not an email address, as written. */
  invalid: string[];
}

const SEPARATORS = /[\s,;]+/;
const trimmed = (part: string) => part.replace(/^[<("']+|[>)"'.]+$/g, "");

export function parseEmailList(text: string): EmailList {
  const emails = new Set<string>();
  const invalid = new Set<string>();
  const take = (written: string) => {
    const email = EmailSchema.safeParse(written.replace(/^mailto:/i, ""));
    if (email.success) emails.add(email.data);
    else invalid.add(written);
  };
  // "Name <address>": the name, up to the separator before it, is left out.
  // A name in quotes may have a comma in it ("Berg, Anna" <anna@…>).
  const rest = text.replace(
    /("[^"\n]*"\s*|[^,;<>\n"]*)<([^<>]*)>/g,
    (_, name: string, address: string) => {
      take(address.trim());
      // Addresses in front of the name without a comma between: "a@b.se Anna <c@d.se>".
      return name.startsWith('"')
        ? " "
        : ` ${name
            .split(SEPARATORS)
            .filter((word) => word.includes("@"))
            .join(" ")} `;
    },
  );
  for (const part of rest.split(SEPARATORS)) {
    const written = trimmed(part);
    if (written !== "") take(written);
  }
  return { emails: [...emails], invalid: [...invalid] };
}
