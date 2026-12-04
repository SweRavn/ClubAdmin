// SPDX-License-Identifier: AGPL-3.0-only
// Dietary choices and allergies (P3.4, ADR 0062): a person's needs (global,
// set by the person or a guardian with explicit consent), the lists for a
// group's leaders and a food-serving event's organisers, and the counts per
// choice. Allergies are health data and some preferences can reveal religion
// (GDPR art. 9): the API keeps them sealed and never puts them in notices.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";

/** Preferences (some can reveal religion). */
export const DIETARY_PREFERENCES = [
  "vegetarian",
  "vegan",
  "pescetarian",
  "halal",
  "kosher",
  "no_pork",
  "no_beef",
] as const;

/** Intolerances and allergies (health data); each may be marked severe. */
export const DIETARY_ALLERGIES = [
  "lactose_intolerance",
  "milk_allergy",
  "gluten_free",
  "nut_allergy",
  "peanut_allergy",
  "egg_allergy",
  "fish_allergy",
  "shellfish_allergy",
  "soy_allergy",
  "sesame_allergy",
  "other_allergy",
] as const;

export const DIETARY_CHOICES = [...DIETARY_PREFERENCES, ...DIETARY_ALLERGIES] as const;
export type DietaryChoice = (typeof DIETARY_CHOICES)[number];
export type DietaryAllergy = (typeof DIETARY_ALLERGIES)[number];

/** The longest note (characters). */
export const DIETARY_NOTE_MAX = 300;

export function isDietaryChoice(value: string): value is DietaryChoice {
  return (DIETARY_CHOICES as readonly string[]).includes(value);
}

export function isDietaryAllergy(value: string): value is DietaryAllergy {
  return (DIETARY_ALLERGIES as readonly string[]).includes(value);
}

export const SetDietaryNeedsSchema = z
  .object({
    choices: z.array(z.enum(DIETARY_CHOICES)).max(DIETARY_CHOICES.length),
    /** The chosen allergies where a trace is dangerous (e.g. an adrenaline pen). */
    severe: z.array(z.enum(DIETARY_ALLERGIES)).max(DIETARY_ALLERGIES.length).default([]),
    note: z.string().trim().max(DIETARY_NOTE_MAX).nullish(),
    /** Explicit consent (GDPR art. 9(2)(a)); saving without it is refused. */
    consent: z.boolean(),
  })
  .strict()
  .refine((v) => new Set(v.choices).size === v.choices.length, {
    message: "a choice is given twice",
    path: ["choices"],
  })
  .refine((v) => v.severe.every((a) => v.choices.includes(a)), {
    message: "only a chosen allergy can be severe",
    path: ["severe"],
  })
  .openapi("SetDietaryNeedsRequest");
export type SetDietaryNeedsInput = z.input<typeof SetDietaryNeedsSchema>;

/** The stored (sealed) value: what a person chose. */
export interface DietaryValue {
  choices: string[];
  severe: string[];
  note: string | null;
}

export const DietaryNeedsSchema = z
  .object({
    /** Values from DIETARY_CHOICES; a value from a newer catalogue is shown as "other". */
    choices: z.array(z.string()),
    /** The allergies marked severe (a subset of choices). */
    severe: z.array(z.string()),
    note: z.string().nullable(),
    consentedAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .openapi("DietaryNeeds");
export type DietaryNeeds = z.infer<typeof DietaryNeedsSchema>;

/** Mine and my wards' needs. */
export const MyDietarySchema = z
  .object({
    items: z.array(
      z.object({
        person: PersonSummarySchema,
        needs: DietaryNeedsSchema.nullable(),
        /** May change them (the person; a guardian with act_on_behalf for a child). */
        canEdit: z.boolean(),
        /** May withdraw the consent, which deletes them (a guardian until the adult age). */
        canWithdraw: z.boolean(),
      }),
    ),
  })
  .openapi("MyDietary");
export type MyDietary = z.infer<typeof MyDietarySchema>;

export const DietaryCountSchema = z
  .object({
    choice: z.string(),
    count: z.number().int(),
    /** Of them, marked severe. */
    severe: z.number().int(),
  })
  .openapi("DietaryCount");
export type DietaryCount = z.infer<typeof DietaryCountSchema>;

export const DietaryListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type DietaryListQuery = z.infer<typeof DietaryListQuerySchema>;

/** A group's or a food-serving event's participants with needs, and the counts. */
export const DietaryListSchema = z
  .object({
    /** Participants with needs the viewer may see (by name), a page. */
    items: z.array(z.object({ person: PersonSummarySchema, needs: DietaryNeedsSchema })),
    /** Per choice, over every participant (protected ones too), most common first. */
    counts: z.array(DietaryCountSchema),
    /** Participants counted. */
    participants: z.number().int(),
    /** Of them, with needs recorded. */
    withNeeds: z.number().int(),
    /** Participants with needs the viewer may not see (protected identity): counted, not named. */
    hiddenCount: z.number().int(),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("DietaryList");
export type DietaryList = z.infer<typeof DietaryListSchema>;

/**
 * The counts per choice (P3.4): every value counted once per person, a value
 * outside the catalogue as `other`; most common first, then catalogue order.
 */
export function countDietary(values: readonly DietaryValue[]): DietaryCount[] {
  const counts = new Map<string, { count: number; severe: number }>();
  for (const value of values) {
    const severe = new Set(value.severe);
    const seen = new Set<string>();
    for (const raw of value.choices) {
      const choice = isDietaryChoice(raw) ? raw : "other";
      if (seen.has(choice)) continue;
      seen.add(choice);
      const entry = counts.get(choice) ?? { count: 0, severe: 0 };
      entry.count += 1;
      if (severe.has(raw)) entry.severe += 1;
      counts.set(choice, entry);
    }
  }
  const order = (choice: string) => {
    const i = (DIETARY_CHOICES as readonly string[]).indexOf(choice);
    return i < 0 ? DIETARY_CHOICES.length : i;
  };
  return [...counts]
    .map(([choice, c]) => ({ choice, ...c }))
    .sort((a, b) => b.count - a.count || order(a.choice) - order(b.choice));
}
