// SPDX-License-Identifier: AGPL-3.0-only
// The person variables of an automation's message (P3.18, ADR 0066): filled
// in from a person the reader may see (PersonPresenter's summary), only in
// message bodies; never stored.
import type { PersonSummary } from "@clubadmin/shared";

/** `{person_givenName}` for a presented person, or the fallback (a preview's example). */
export function personVariables(
  person: PersonSummary | undefined,
  fallback = "",
): Record<string, string> {
  return { "person.givenName": person?.givenName ?? fallback };
}
