// SPDX-License-Identifier: AGPL-3.0-only
// Badges (P3.23 part C, ADR 0073): a club's own list, and who has which. Read
// by the person, their guardians and the group's leaders, nobody else.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";

/** How many badges a club can have in its list, and how many people get one at once. */
export const BADGES_MAX = 200;
export const BADGE_AWARD_PEOPLE_MAX = 200;

const name = z.string().trim().min(1).max(60);
const description = z.string().trim().min(1).max(500);

export const ClubBadgeParamsSchema = z.object({ clubId: z.uuid(), badgeId: z.uuid() });
export const BadgeAwardParamsSchema = z.object({ groupId: z.uuid(), awardId: z.uuid() });

export const BadgeSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    /** No longer given; those who have it keep it. */
    archived: z.boolean(),
  })
  .openapi("Badge");
export type Badge = z.infer<typeof BadgeSchema>;
export const BadgeListSchema = z
  .object({ items: z.array(BadgeSchema), canManage: z.boolean() })
  .openapi("BadgeList");
export type BadgeList = z.infer<typeof BadgeListSchema>;

export const CreateBadgeSchema = z
  .object({ name, description: description.nullable().default(null) })
  .strict()
  .openapi("CreateBadge");
export type CreateBadgeInput = z.input<typeof CreateBadgeSchema>;
export const UpdateBadgeSchema = z
  .object({ name, description: description.nullable(), archived: z.boolean() })
  .partial()
  .strict()
  .openapi("UpdateBadge");
export type UpdateBadgeInput = z.input<typeof UpdateBadgeSchema>;

const AwardSchema = z.object({ id: z.uuid(), badgeId: z.uuid(), awardedOn: z.iso.date() });
/** A group's people and their badges, for those who give them. */
export const GroupBadgesSchema = z
  .object({
    /** The club's badges, with the archived ones that someone here has. */
    badges: z.array(BadgeSchema),
    people: z.array(z.object({ person: PersonSummarySchema, awards: z.array(AwardSchema) })),
    /** Members the reader may not see. */
    hidden: z.int(),
    /** The group's profile has badges; without it none are given. */
    offered: z.boolean(),
  })
  .openapi("GroupBadges");
export type GroupBadges = z.infer<typeof GroupBadgesSchema>;

export const GiveBadgeSchema = z
  .object({
    badgeId: z.uuid(),
    personIds: z.array(z.uuid()).min(1).max(BADGE_AWARD_PEOPLE_MAX),
    awardedOn: z.iso.date(),
  })
  .strict()
  .openapi("GiveBadge");
export type GiveBadgeInput = z.input<typeof GiveBadgeSchema>;

/** One person's badges in a club, the latest first. */
export const PersonBadgesSchema = z
  .object({
    items: z.array(z.object({ id: z.uuid(), badge: BadgeSchema, awardedOn: z.iso.date() })),
  })
  .openapi("PersonBadges");
export type PersonBadges = z.infer<typeof PersonBadgesSchema>;
