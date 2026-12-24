// SPDX-License-Identifier: AGPL-3.0-only
// The only way a person reaches a public page (P3.11, ADR 0077, decision 4).
// It takes what the functions of migration 0104 return (`app.publishable_people`
// has decided who may be shown, now) and gives a name as it is to be shown:
// never an ID, a birth year or a child's family name.

import { publicName, type PublicPerson, z } from "@laganda/shared";

/** Strict: a function that returned more than this would fail here, not leak. */
const PublishablePersonSchema = z
  .object({ givenName: z.string(), familyName: z.string().nullable(), child: z.boolean() })
  .strict()
  .refine((p) => !p.child || p.familyName === null, "a child's family name");

export class PublicPersonPresenter {
  /** Names in the given order; people without one (erased meanwhile) are left out. */
  present(people: readonly unknown[]): PublicPerson[] {
    return people
      .map((p) => ({ name: publicName(PublishablePersonSchema.parse(p)) }))
      .filter((p) => p.name !== "");
  }

  /** One person's name, or null. */
  name(person: unknown): string | null {
    return this.present([person])[0]?.name ?? null;
  }
}
