// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles (P3.23, ADR 0073): what the API takes and answers.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { FieldValuesSchema, ProfileFieldPatchSchema, ProfileFieldSchema } from "./fields.ts";
import {
  ActivityProfileContentSchema,
  OwnProfileContentSchema,
  PROFILE_FAMILIES,
  ProfileKindSchema,
  ProfileWordsSchema,
} from "./profile.ts";
import { ProfileReferenceSchema } from "./reference.ts";
import { ACTIVITY_TOOL_KEYS } from "./tools.ts";

export const ClubProfileParamsSchema = z.object({ clubId: z.uuid(), profileId: z.uuid() });
export const ClubToolParamsSchema = z.object({
  clubId: z.uuid(),
  tool: z.enum(ACTIVITY_TOOL_KEYS),
});

export const ActivityProfileSchema = z
  .object({
    /** A shipped profile's key (its texts are translated by key), or null. */
    key: z.string().nullable(),
    /** A club's own profile's ID, or null. */
    id: z.uuid().nullable(),
    content: ActivityProfileContentSchema,
    archived: z.boolean(),
    /** The tools in use for its groups: what it offers and what the club has said. */
    enabledTools: z.array(z.string()),
  })
  .openapi("ActivityProfile");
export type ActivityProfile = z.infer<typeof ActivityProfileSchema>;

export const ActivityProfilesQuerySchema = z.object({
  archived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true")
    .describe("Also archived profiles, for those who manage them"),
});

/** Shipped profiles first, then the club's own by name; at most CLUB_PROFILES_MAX of them. */
export const ActivityProfileListSchema = z
  .object({
    items: z.array(ActivityProfileSchema),
    /** What groups have that neither choose nor inherit one; null: the general profile. */
    defaultProfile: ProfileReferenceSchema.nullable(),
    canManage: z.boolean(),
  })
  .openapi("ActivityProfileList");
export type ActivityProfileList = z.infer<typeof ActivityProfileListSchema>;

export const CreateActivityProfileSchema = z
  .object({ content: OwnProfileContentSchema })
  .strict()
  .openapi("CreateActivityProfile");
export type CreateActivityProfileInput = z.input<typeof CreateActivityProfileSchema>;

export const UpdateActivityProfileSchema = z
  .object({ content: OwnProfileContentSchema.optional(), archived: z.boolean().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "nothing to change")
  .openapi("UpdateActivityProfile");
export type UpdateActivityProfileInput = z.input<typeof UpdateActivityProfileSchema>;

/** Null: as if nothing had been chosen here. */
export const PutProfileChoiceSchema = z
  .object({ profile: ProfileReferenceSchema.nullable() })
  .strict()
  .openapi("PutProfileChoice");
export type PutProfileChoiceInput = z.input<typeof PutProfileChoiceSchema>;

export const PutClubToolSchema = z
  .object({
    /** For this profile only; null: for every profile that offers the tool. */
    profile: ProfileReferenceSchema.nullable(),
    /** Null forgets what was said, so that the rule for all profiles applies again. */
    enabled: z.boolean().nullable(),
  })
  .strict()
  .openapi("PutClubTool");
export type PutClubToolInput = z.input<typeof PutClubToolSchema>;

export const PROFILE_SOURCES = ["group", "above", "club", "none"] as const;

/** A group's profile as it applies: its own, a group's above it, or the club's. */
export const GroupProfileSchema = z
  .object({
    key: z.string().nullable(),
    id: z.uuid().nullable(),
    family: z.enum(PROFILE_FAMILIES),
    name: z.string(),
    words: ProfileWordsSchema,
    kinds: z.array(ProfileKindSchema),
    fields: z.array(ProfileFieldSchema),
    /** The tools in use here. Whether the reader may use one is a permission. */
    tools: z.array(z.string()),
    /** Where it comes from; `above` names the group. */
    source: z.enum(PROFILE_SOURCES),
    from: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  })
  .openapi("GroupProfile");
export type GroupProfile = z.infer<typeof GroupProfileSchema>;

export const PutMemberFieldsSchema = z
  .object({ fields: ProfileFieldPatchSchema })
  .strict()
  .openapi("PutMemberFields");
export type PutMemberFieldsInput = z.input<typeof PutMemberFieldsSchema>;
export const MemberFieldsSchema = z
  .object({ membershipId: z.uuid(), fields: FieldValuesSchema })
  .openapi("MemberFields");
export type MemberFields = z.infer<typeof MemberFieldsSchema>;

// --- Parts of a group ---------------------------------------------------------------

export const GROUP_PARTS_MAX = 20;
export const GROUP_PART_MEMBERS_MAX = 200;

const PartMemberSchema = z.object({ membershipId: z.uuid(), person: PersonSummarySchema });

export const GroupPartSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    /** Its members the reader may see, by their membership in the group. */
    members: z.array(PartMemberSchema),
    /** Everyone in it, those the reader may not see included. */
    count: z.number().int(),
  })
  .openapi("GroupPart");
export type GroupPart = z.infer<typeof GroupPartSchema>;
export const GroupPartsSchema = z
  .object({
    parts: z.array(GroupPartSchema),
    /** Those in no part, whom the reader may see. */
    others: z.array(PartMemberSchema),
    canManage: z.boolean(),
  })
  .openapi("GroupParts");
export type GroupParts = z.infer<typeof GroupPartsSchema>;

/**
 * The whole division at once. A part left out is removed. A member who is not
 * mentioned stays where they are: the one who divides may not see everybody.
 */
export const PutGroupPartsSchema = z
  .object({
    parts: z
      .array(
        z
          .object({
            /** Left out for a new part. */
            id: z.uuid().optional(),
            name: z.string().trim().min(1).max(60),
            membershipIds: z.array(z.uuid()).max(GROUP_PART_MEMBERS_MAX),
          })
          .strict(),
      )
      .max(GROUP_PARTS_MAX),
    /** Members who are in no part from now on. */
    withoutPart: z.array(z.uuid()).max(500).default([]),
  })
  .strict()
  .refine((v) => {
    const all = [...v.parts.flatMap((p) => p.membershipIds), ...v.withoutPart];
    return new Set(all).size === all.length;
  }, "a member in at most one part")
  .refine((v) => {
    const names = v.parts.map((p) => p.name.toLowerCase());
    return new Set(names).size === names.length;
  }, "a name once")
  .openapi("PutGroupParts");
export type PutGroupPartsInput = z.input<typeof PutGroupPartsSchema>;
