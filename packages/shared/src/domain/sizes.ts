// SPDX-License-Identifier: AGPL-3.0-only
// Clothing sizes and jersey numbers (P2.11, ADR 0058): a person's sizes
// (global, the person or a guardian sets them and confirms them twice a
// year until they turn 20), a team member's jersey number, and the lists
// for leaders and the club's kit manager.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";

/** Children's heights in cm, then adult sizes (tops and bottoms). */
export const GARMENT_SIZES = [
  "80",
  "86",
  "92",
  "98",
  "104",
  "110",
  "116",
  "122",
  "128",
  "134",
  "140",
  "146",
  "152",
  "158",
  "164",
  "170",
  "176",
  "XXS",
  "XS",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "3XL",
  "4XL",
] as const;
export type GarmentSize = (typeof GARMENT_SIZES)[number];

/** Shoes, EU sizes 20–50. */
export const SHOE_SIZES = Array.from({ length: 31 }, (_, i) => String(20 + i));

/** The garments a person has a size for. */
export const CLOTHING_GARMENTS = ["top", "bottom", "shoe"] as const;
export type ClothingGarment = (typeof CLOTHING_GARMENTS)[number];

/** Until this age the sizes are checked (the country pack may differ). */
export const SIZE_CHECK_UNTIL_AGE = 20;
/** A question is not asked when the sizes were confirmed this recently (days). */
export const SIZE_CHECK_FRESH_DAYS = 90;

const garment = z.enum(GARMENT_SIZES).nullable();
const shoe = z
  .string()
  .refine((v) => SHOE_SIZES.includes(v), "unknown shoe size")
  .nullable();

export const SetClothingSizesSchema = z
  .object({ top: garment, bottom: garment, shoe })
  .partial()
  .strict()
  .openapi("SetClothingSizesRequest");
export type SetClothingSizesInput = z.input<typeof SetClothingSizesSchema>;

export const ClothingSizesSchema = z
  .object({
    top: z.string().nullable(),
    bottom: z.string().nullable(),
    shoe: z.string().nullable(),
    confirmedAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .openapi("ClothingSizes");
export type ClothingSizes = z.infer<typeof ClothingSizesSchema>;

/** Mine and my wards' sizes (the profile and family pages). */
export const MySizesSchema = z
  .object({
    items: z.array(
      z.object({
        person: PersonSummarySchema,
        sizes: ClothingSizesSchema,
        /** Asked now: in a check month, under 20 and not confirmed recently. */
        dueForCheck: z.boolean(),
        /** May change them (the person, a guardian with act_on_behalf). */
        canEdit: z.boolean(),
      }),
    ),
  })
  .openapi("MySizes");
export type MySizes = z.infer<typeof MySizesSchema>;

export const SizesListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  /** The club's list: one group only. */
  groupId: z.uuid().optional(),
});
export type SizesListQuery = z.infer<typeof SizesListQuerySchema>;

/** A group's or the club's sizes and numbers (leaders, the kit manager). */
export const SizesListSchema = z
  .object({
    items: z.array(
      z.object({
        person: PersonSummarySchema,
        sizes: ClothingSizesSchema,
        /** In a group's list: the membership's jersey number and ID. */
        jerseyNumber: z.number().int().nullable().optional(),
        membershipId: z.uuid().optional(),
      }),
    ),
    /** People the viewer may not see (protected identity): counted, not named. */
    hiddenCount: z.number().int(),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("SizesList");
export type SizesList = z.infer<typeof SizesListSchema>;

export const SetJerseyNumberSchema = z
  .object({ jerseyNumber: z.number().int().min(0).max(99).nullable() })
  .strict()
  .openapi("SetJerseyNumberRequest");
export type SetJerseyNumberInput = z.input<typeof SetJerseyNumberSchema>;

export const SizesExportQuerySchema = z.object({ groupId: z.uuid().optional() });

export const JerseyNumberSchema = z
  .object({ id: z.uuid(), jerseyNumber: z.number().int().nullable() })
  .openapi("JerseyNumber");
export type JerseyNumber = z.infer<typeof JerseyNumberSchema>;

/** A local date (YYYY-MM-DD) in a time zone. */
function localDateIn(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Full years between a birth date and a local date (both YYYY-MM-DD). */
export function yearsOld(birthDate: string, on: string): number {
  const [by, bm, bd] = birthDate.split("-").map(Number) as [number, number, number];
  const [y, m, d] = on.split("-").map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/**
 * Whether the question "are the sizes still right?" is due (P2.11): in one
 * of the check months, before the person's `untilAge` birthday, and the
 * sizes not confirmed within SIZE_CHECK_FRESH_DAYS.
 */
export function sizeCheckDue(input: {
  birthDate: string | null;
  confirmedAt: Date | null;
  months: readonly number[];
  untilAge: number;
  now: Date;
  timeZone: string;
}): boolean {
  if (!input.birthDate) return false;
  const today = localDateIn(input.now, input.timeZone);
  if (!input.months.includes(Number(today.slice(5, 7)))) return false;
  if (yearsOld(input.birthDate, today) >= input.untilAge) return false;
  return (
    input.confirmedAt === null ||
    input.now.getTime() - input.confirmedAt.getTime() > SIZE_CHECK_FRESH_DAYS * 86_400_000
  );
}
