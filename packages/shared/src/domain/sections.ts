// SPDX-License-Identifier: AGPL-3.0-only
// Sections and collections (P3.20, ADR 0069). A section is a group of kind
// `section` with groups below it (one tree for leading and money, at most
// GROUP_MAX_LEVELS below the club); a collection (kind `collection`)
// gathers groups across the tree, picked by hand or by a rule over their
// own fields, and reaches their members without leading them. The members
// of the groups below a section (or in a collection) are its reached
// members: they get its announcements and are in its chats, but only its
// leaders see who they are. People appear only as PersonSummary from the
// presenter (ADR 0022).

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { GENDER_CATEGORIES, GROUP_FUNCTIONS, GROUP_KINDS, type GroupKind } from "./core.ts";

/** Groups nest at most this many levels below the club (a top-level group is level 1). */
export const GROUP_MAX_LEVELS = 5;

/** Kinds without activities, attendance, a waiting list or places of their own (their groups have those). */
export const GROUP_KINDS_WITHOUT_ACTIVITIES: readonly GroupKind[] = ["section", "collection"];

/** Kinds whose default channel and default audience reach the groups below or in them. */
export const GROUP_KINDS_WITH_REACH: readonly GroupKind[] = ["section", "collection"];

/** At most this many groups picked for a collection. */
export const COLLECTION_MAX_PICKS = 200;

/** Move a group (with everything below it) under another group, or to the top of the club (null). */
export const MoveGroupSchema = z
  .object({ parentGroupId: z.uuid().nullable() })
  .strict()
  .openapi("MoveGroup");
export type MoveGroupInput = z.infer<typeof MoveGroupSchema>;

/** A group in a section's or collection's tree: structure and counts, never names of people. */
export const GroupTreeItemSchema = z
  .object({
    id: z.uuid(),
    parentGroupId: z.uuid().nullable(),
    name: z.string(),
    kind: z.enum(GROUP_KINDS),
    /** Levels below the group asked for (its children: 1; a collection's groups: 1). */
    depth: z.number().int(),
    /** People in the group itself (each once). */
    memberCount: z.number().int(),
  })
  .openapi("GroupTreeItem");
export type GroupTreeItem = z.infer<typeof GroupTreeItemSchema>;

/** The groups below a group (or in a collection), by level and name (keyset: `cursor` = last item's ID). */
export const GroupTreeSchema = z
  .object({ items: z.array(GroupTreeItemSchema), nextCursor: z.uuid().nullable() })
  .openapi("GroupTree");
export type GroupTree = z.infer<typeof GroupTreeSchema>;

const GroupLabelSchema = z.object({ id: z.uuid(), name: z.string(), kind: z.enum(GROUP_KINDS) });

/**
 * Someone a section or collection reaches through a group below or in it,
 * with that group (a person in two teams appears once per team).
 */
export const ReachedMemberSchema = z
  .object({
    person: PersonSummarySchema,
    group: GroupLabelSchema,
    functions: z.array(z.enum(GROUP_FUNCTIONS)),
  })
  .openapi("ReachedMember");

/** Reached members by group, then name (keyset: `cursor` = the last item's membership ID). */
export const ReachedMemberListSchema = z
  .object({
    items: z.array(ReachedMemberSchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ReachedMemberList");
export type ReachedMemberList = z.infer<typeof ReachedMemberListSchema>;

const ruleKinds = GROUP_KINDS.filter((k) => k !== "collection") as [
  Exclude<GroupKind, "collection">,
  ...Exclude<GroupKind, "collection">[],
];
const year = z.number().int().min(1900).max(2200);

/**
 * A collection's rule over the groups' own fields; every criterion given
 * must match (for example `{ kinds: ["team"], birthYearFrom: 2008 }`: the
 * teams born 2008 or later). Evaluated when read: a new group that matches
 * is in at once. Archived groups and collections never match.
 */
export const CollectionRuleSchema = z
  .object({
    kinds: z.array(z.enum(ruleKinds)).min(1).max(10).optional(),
    /** The sport of a profile, in any of its languages and spellings. */
    sport: z.string().trim().min(1).max(50).optional(),
    genderCategory: z.enum(GENDER_CATEGORIES).optional(),
    birthYearFrom: year.optional(),
    birthYearTo: year.optional(),
    level: z.string().trim().min(1).max(50).optional(),
  })
  .strict()
  .refine((r) => Object.values(r).some((v) => v !== undefined), { message: "empty_rule" })
  .refine(
    (r) =>
      r.birthYearFrom === undefined ||
      r.birthYearTo === undefined ||
      r.birthYearTo >= r.birthYearFrom,
    { message: "birth_years" },
  )
  .openapi("CollectionRule");
export type CollectionRule = z.infer<typeof CollectionRuleSchema>;

/**
 * A collection's groups: picked (`groupIds`) or by a rule, never both.
 * With `preview` nothing is stored: the answer shows the groups it would give.
 */
export const PutCollectionSchema = z
  .object({
    groupIds: z.array(z.uuid()).max(COLLECTION_MAX_PICKS).optional(),
    rule: CollectionRuleSchema.optional(),
    preview: z.boolean().default(false),
  })
  .strict()
  .refine((c) => (c.groupIds === undefined) !== (c.rule === undefined), {
    message: "picks_or_rule",
  })
  .openapi("PutCollection");
export type PutCollectionInput = z.input<typeof PutCollectionSchema>;

/** A collection: its picks or rule and the groups they give (by name). */
export const CollectionSchema = z
  .object({
    groupIds: z.array(z.uuid()).nullable(),
    rule: CollectionRuleSchema.nullable(),
    groups: z.array(GroupLabelSchema),
    /** False for a preview (nothing stored). */
    saved: z.boolean(),
  })
  .openapi("Collection");
export type CollectionResponse = z.infer<typeof CollectionSchema>;

/** One group's money in a section's or collection's summary (read only, ADR 0069 decision 7). */
export const MoneySummaryGroupSchema = z
  .object({
    group: GroupLabelSchema,
    /** The group's cash desk (P3.8), if it has one. */
    cashDesk: z
      .object({
        id: z.uuid(),
        status: z.enum(["active", "closed"]),
        currency: z.string(),
        balanceMinor: z.number().int(),
      })
      .nullable(),
    /**
     * The group's own cost centre in the books' open year (null without
     * books, without a centre, or for those who do not read the books):
     * income and costs in minor units, each line once.
     */
    books: z
      .object({
        costCentreId: z.uuid(),
        code: z.string(),
        incomeMinor: z.number().int(),
        costMinor: z.number().int(),
      })
      .nullable(),
  })
  .openapi("MoneySummaryGroup");

export const MoneySummarySchema = z
  .object({
    groups: z.array(MoneySummaryGroupSchema),
    /** The desks' balances per currency, and the books' sums (the groups' sums: each amount once). */
    totals: z.object({
      cashDesks: z.array(z.object({ currency: z.string(), balanceMinor: z.number().int() })),
      books: z
        .object({
          currency: z.string(),
          incomeMinor: z.number().int(),
          costMinor: z.number().int(),
        })
        .nullable(),
    }),
    /** The books' year the sums are from (null without books or for those who do not read them). */
    fiscalYear: z.object({ id: z.uuid(), startsOn: z.iso.date(), endsOn: z.iso.date() }).nullable(),
  })
  .openapi("MoneySummary");
export type MoneySummary = z.infer<typeof MoneySummarySchema>;
