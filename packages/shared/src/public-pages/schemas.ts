// SPDX-License-Identifier: AGPL-3.0-only
// Public club pages (P3.11, ADR 0077): what everyone may read, and the
// settings behind it. The public answers are closed (`strict`): a person is a
// name as it is to be shown and nothing else, never an ID.

import { HOME_AWAY } from "../domain/activities.ts";
import { CONSENT_PURPOSES, GENDER_CATEGORIES, GROUP_KINDS } from "../domain/core.ts";
import { PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "../domain/pictures.ts";
import { z } from "../zod.ts";
import { HEX_COLOUR } from "./colours.ts";
import {
  PUBLIC_CLUB_ITEMS,
  PUBLIC_GROUP_ITEMS,
  PUBLIC_ITEM_BLOCKS,
  PUBLIC_ITEMS,
  PUBLIC_MARK_ITEMS,
  PUBLIC_POST_APPROVAL,
  PUBLIC_SHOWS,
  PUBLIC_SQUADS,
} from "./items.ts";
import { PublicPostSummarySchema } from "./post-schemas.ts";
import { PUBLIC_POST_PICTURE_SIZES } from "./posts.ts";

export const PUBLIC_THEMES = ["clear", "bold", "classic"] as const;
export type PublicTheme = (typeof PUBLIC_THEMES)[number];
export const DEFAULT_PRIMARY_COLOUR = "#1d4e89";

export const PUBLIC_ABOUT_MAX = 5_000;
export const PUBLIC_INTRODUCTION_MAX = 1_000;
export const PUBLIC_CONTACTS_MAX = 50;
/** A public answer lives at most this long in the cache if its invalidation fails (decision 16). */
export const PUBLIC_CACHE_TTL_SECONDS = 60;

const slug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const day = z.iso.date();
const colour = z.string().regex(HEX_COLOUR);

// --- Pictures of the public pages ------------------------------------------------

/** Longest side in pixels of the images made of a logo. */
export const PUBLIC_LOGO_SIZES = [128, 512] as const;
export type PublicLogoSize = (typeof PUBLIC_LOGO_SIZES)[number];
export const publicPictureKey = (pictureId: string, size: number): string =>
  `public/${pictureId}/${size}.webp`;

// --- What everyone may read --------------------------------------------------------

export const PublicSiteParamsSchema = z.object({ slug });
export const PublicGroupParamsSchema = z.object({ slug, groupSlug: slug });
export const PublicMediaParamsSchema = z.object({
  slug,
  pictureId: z.uuid(),
  size: z.enum(
    [...PUBLIC_LOGO_SIZES, ...PUBLIC_POST_PICTURE_SIZES].map(String) as [string, ...string[]],
  ),
});
export const PublicEventsQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PublicEventsQuery = z.infer<typeof PublicEventsQuerySchema>;

/** A person on a public page: the name as it is to be shown, nothing else. */
export const PublicPersonSchema = z.object({ name: z.string() }).strict().openapi("PublicPerson");
export type PublicPerson = z.infer<typeof PublicPersonSchema>;

/** A role's title: a built-in role's key, or the club's own names per language. */
const PublicRoleSchema = z
  .object({
    key: z.string().nullable(),
    names: z.record(z.string(), z.string()).nullable(),
  })
  .strict();

export const PublicColoursSchema = z
  .object({
    primary: colour,
    onPrimary: colour,
    text: colour,
    accent: colour,
    onAccent: colour,
  })
  .strict()
  .openapi("PublicColours");

export const PublicLogoSchema = z
  .object({ id: z.uuid(), width: z.number().int(), height: z.number().int() })
  .strict();

export const PublicGroupSummarySchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    kind: z.enum(GROUP_KINDS),
    section: z.string().nullable(),
    sport: z.string().nullable(),
    birthYearFrom: z.number().int().nullable(),
    birthYearTo: z.number().int().nullable(),
    genderCategory: z.enum(GENDER_CATEGORIES).nullable(),
    level: z.string().nullable(),
    /** Whether there is room or a queue, where the group shows it. */
    places: z.enum(["open", "queue"]).nullable(),
  })
  .strict()
  .openapi("PublicGroupSummary");
export type PublicGroupSummary = z.infer<typeof PublicGroupSummarySchema>;

export const PublicEventSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    on: day,
    /** Null for a children's group that shows names: only the day is told. */
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
    place: z.string().nullable(),
    /** Plain text, with its line breaks. */
    description: z.string().nullable(),
    priceText: z.string().nullable(),
    /** Sign-up is open until then (in the app, after logging in). */
    signUpUntil: z.iso.datetime().nullable(),
  })
  .strict()
  .openapi("PublicEvent");
export type PublicEvent = z.infer<typeof PublicEventSchema>;

export const PublicContactSchema = z
  .object({
    label: z.string().nullable(),
    role: PublicRoleSchema.nullable(),
    people: z.array(PublicPersonSchema),
    email: z.string().nullable(),
    phone: z.string().nullable(),
  })
  .strict()
  .openapi("PublicContact");
export type PublicContact = z.infer<typeof PublicContactSchema>;

export const PublicSiteDocumentSchema = z
  .object({ id: z.uuid(), name: z.string(), publishedAt: z.iso.datetime().nullable() })
  .strict();

export const PublicSiteBlockSchema = z.discriminatedUnion("key", [
  z.object({ key: z.literal("about"), text: z.string() }).strict(),
  z.object({ key: z.literal("groups"), groups: z.array(PublicGroupSummarySchema) }).strict(),
  z.object({ key: z.literal("open_places"), groups: z.array(PublicGroupSummarySchema) }).strict(),
  z.object({ key: z.literal("events"), events: z.array(PublicEventSchema) }).strict(),
  z.object({ key: z.literal("documents"), documents: z.array(PublicSiteDocumentSchema) }).strict(),
  z.object({ key: z.literal("contacts"), contacts: z.array(PublicContactSchema) }).strict(),
  z.object({ key: z.literal("news"), posts: z.array(PublicPostSummarySchema) }).strict(),
]);
export type PublicSiteBlock = z.infer<typeof PublicSiteBlockSchema>;

export const PublicSiteSchema = z
  .object({
    name: z.string(),
    shortName: z.string().nullable(),
    slug: z.string(),
    /** The club's language; the pages' unless the visitor asks for another. */
    locale: z.string(),
    timeZone: z.string(),
    theme: z.enum(PUBLIC_THEMES),
    colours: PublicColoursSchema,
    logo: PublicLogoSchema.nullable(),
    /** Search engines may index the club's own pages. */
    indexed: z.boolean(),
    /** Where one applies to the club, after logging in (a path of the app). */
    joinPath: z.string(),
    /** The pages that have something to show, for the menu. */
    pages: z.array(z.enum(["teams", "news", "events", "documents", "contact"])),
    /** The home page, in the club's order; empty parts are left out. */
    blocks: z.array(PublicSiteBlockSchema),
  })
  .strict()
  .openapi("PublicSite");
export type PublicSite = z.infer<typeof PublicSiteSchema>;

export const PublicGroupListSchema = z
  .object({ items: z.array(PublicGroupSummarySchema) })
  .strict()
  .openapi("PublicGroupList");
export type PublicGroupList = z.infer<typeof PublicGroupListSchema>;

const sides = z.object({ own: z.number().int(), opponent: z.number().int() }).strict();
export const PublicResultSchema = z
  .object({
    on: day,
    opponent: z.string().nullable(),
    homeAway: z.enum(HOME_AWAY).nullable(),
    competition: z.string().nullable(),
    score: sides,
    /** Sets won, where the match is played in sets. */
    sets: sides.nullable(),
  })
  .strict()
  .openapi("PublicResult");
export type PublicResult = z.infer<typeof PublicResultSchema>;

export const PublicUpcomingSchema = z
  .object({
    on: day,
    opponent: z.string().nullable(),
    /** Null for a children's team that shows names: only opponent and day are told. */
    startsAt: z.iso.datetime().nullable(),
    homeAway: z.enum(HOME_AWAY).nullable(),
    competition: z.string().nullable(),
    place: z.string().nullable(),
  })
  .strict()
  .openapi("PublicUpcoming");

export const PublicTrainingTimeSchema = z
  .object({
    /** ISO weekday: 1 is Monday. */
    weekday: z.number().int().min(1).max(7),
    from: z.string(),
    to: z.string(),
    place: z.string().nullable(),
  })
  .strict()
  .openapi("PublicTrainingTime");

export const PublicGroupSchema = PublicGroupSummarySchema.extend({
  introduction: z.string().nullable(),
  /** Search engines may index the page. */
  indexed: z.boolean(),
  hasSquad: z.boolean(),
  /** Null: the team does not show it. */
  leaders: z
    .array(z.object({ role: PublicRoleSchema, people: z.array(PublicPersonSchema) }).strict())
    .nullable(),
  results: z.array(PublicResultSchema).nullable(),
  upcoming: z.array(PublicUpcomingSchema).nullable(),
  trainingTimes: z.array(PublicTrainingTimeSchema).nullable(),
  events: z.array(PublicEventSchema),
  contacts: z.array(PublicContactSchema),
  /** The latest match reports and posts; more on the club's news page. */
  posts: z.array(PublicPostSummarySchema),
})
  .strict()
  .openapi("PublicGroup");
export type PublicGroup = z.infer<typeof PublicGroupSchema>;

export const PublicSquadSchema = z
  .object({
    group: z.object({ slug: z.string(), name: z.string() }).strict(),
    indexed: z.boolean(),
    players: z.array(
      z.object({ jerseyNumber: z.number().int().nullable(), name: z.string() }).strict(),
    ),
  })
  .strict()
  .openapi("PublicSquad");
export type PublicSquad = z.infer<typeof PublicSquadSchema>;

export const PublicEventListSchema = z
  .object({ items: z.array(PublicEventSchema), nextCursor: z.uuid().nullable() })
  .strict()
  .openapi("PublicEventList");
export type PublicEventList = z.infer<typeof PublicEventListSchema>;

export const PublicContactListSchema = z
  .object({ items: z.array(PublicContactSchema) })
  .strict()
  .openapi("PublicContactList");
export type PublicContactList = z.infer<typeof PublicContactListSchema>;

export const PublicPrivacyPolicySchema = z
  .object({
    version: z.number().int(),
    effectiveFrom: day,
    sections: z.array(z.object({ key: z.string(), title: z.string(), body: z.string() }).strict()),
  })
  .strict()
  .openapi("PublicPrivacyPolicy");
export type PublicPrivacyPolicy = z.infer<typeof PublicPrivacyPolicySchema>;

// --- The club's settings -----------------------------------------------------------

const blockSetting = z.object({ key: z.enum(PUBLIC_CLUB_ITEMS), shown: z.boolean() });

export const PublicSiteSettingsSchema = z
  .object({
    clubId: z.uuid(),
    slug: z.string(),
    on: z.boolean(),
    turnedOnAt: z.iso.datetime().nullable(),
    theme: z.enum(PUBLIC_THEMES),
    primaryColour: colour,
    accentColour: colour.nullable(),
    colours: PublicColoursSchema,
    /** Which of the club's colours are shown darker than chosen, to be readable. */
    adjusted: z.array(z.enum(["primary", "accent"])),
    about: z.string().nullable(),
    blocks: z.array(blockSetting),
    /** What teams may show. */
    groupItems: z.array(z.enum(PUBLIC_GROUP_ITEMS)),
    indexed: z.boolean(),
    logo: PublicLogoSchema.nullable(),
    /** A short-lived link to the logo, for the preview (the page itself has its own address). */
    logoUrl: z.url().nullable(),
    /** The latest upload that is not the logo (yet). */
    logoUpload: z.enum(["uploading", "processing", "failed"]).nullable(),
    squads: z.enum(PUBLIC_SQUADS),
    postApproval: z.enum(PUBLIC_POST_APPROVAL),
    childrenMonths: z.number().int(),
    /** Consents that squads and contacts need and the board has not decided to ask for. */
    purposesNotAsked: z.array(z.enum(CONSENT_PURPOSES)),
    /** The groups that can have a page, with whether the club shows them. */
    groups: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        slug: z.string(),
        shown: z.boolean(),
        childrens: z.boolean(),
        items: z.array(z.enum(PUBLIC_GROUP_ITEMS)),
      }),
    ),
  })
  .openapi("PublicSiteSettings");
export type PublicSiteSettings = z.infer<typeof PublicSiteSettingsSchema>;

const unique = <T>(values: readonly T[]) => new Set(values).size === values.length;

export const UpdatePublicSiteSchema = z
  .object({
    theme: z.enum(PUBLIC_THEMES),
    primaryColour: z.string().trim().toLowerCase().regex(HEX_COLOUR),
    accentColour: z.string().trim().toLowerCase().regex(HEX_COLOUR).nullable(),
    about: z.string().trim().min(1).max(PUBLIC_ABOUT_MAX).nullable(),
    blocks: z
      .array(blockSetting)
      .max(PUBLIC_CLUB_ITEMS.length)
      .refine((blocks) => unique(blocks.map((b) => b.key)), "duplicate block")
      .refine((blocks) => blocks.every((b) => PUBLIC_ITEMS[b.key].available), "unknown block"),
    groupItems: z
      .array(z.enum(PUBLIC_GROUP_ITEMS))
      .max(PUBLIC_GROUP_ITEMS.length)
      .refine(unique, "duplicate item")
      .refine((items) => items.every((i) => PUBLIC_ITEMS[i].available), "unknown item"),
    indexed: z.boolean(),
    squads: z.enum(PUBLIC_SQUADS),
    postApproval: z.enum(PUBLIC_POST_APPROVAL),
    childrenMonths: z.number().int().min(1).max(36),
  })
  .partial()
  .strict()
  .openapi("UpdatePublicSite");
export type UpdatePublicSiteInput = z.input<typeof UpdatePublicSiteSchema>;

export const StartPublicLogoUploadSchema = z
  .object({
    contentType: z.enum(PICTURE_CONTENT_TYPES),
    size: z.number().int().min(1).max(PICTURE_MAX_BYTES),
  })
  .strict()
  .openapi("StartPublicLogoUpload");
export type StartPublicLogoUploadInput = z.input<typeof StartPublicLogoUploadSchema>;
export const PublicLogoParamsSchema = z.object({ clubId: z.uuid(), pictureId: z.uuid() });

// --- Contacts ------------------------------------------------------------------------

export const PublicContactParamsSchema = z.object({ clubId: z.uuid(), contactId: z.uuid() });
export const PublicContactSettingSchema = z
  .object({
    id: z.uuid(),
    groupId: z.uuid().nullable(),
    roleId: z.uuid().nullable(),
    role: z
      .object({ key: z.string().nullable(), names: z.record(z.string(), z.string()).nullable() })
      .nullable(),
    label: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    position: z.number().int(),
  })
  .openapi("PublicContactSetting");
export type PublicContactSetting = z.infer<typeof PublicContactSettingSchema>;
export const PublicContactSettingListSchema = z
  .object({ items: z.array(PublicContactSettingSchema) })
  .openapi("PublicContactSettingList");
export type PublicContactSettingList = z.infer<typeof PublicContactSettingListSchema>;

const contactFields = {
  label: z.string().trim().min(1).max(60).nullable(),
  email: z.email().max(254).nullable(),
  phone: z
    .string()
    .trim()
    .regex(/^[+0-9][0-9 ()/-]{2,29}$/)
    .nullable(),
  position: z.number().int().min(0).max(1000),
};
export const CreatePublicContactSchema = z
  .object({
    ...contactFields,
    label: contactFields.label.default(null),
    email: contactFields.email.default(null),
    phone: contactFields.phone.default(null),
    position: contactFields.position.default(0),
    groupId: z.uuid().nullable().default(null),
    roleId: z.uuid().nullable().default(null),
  })
  .strict()
  .refine((c) => (c.roleId === null) !== (c.label === null), "a role or a label")
  .openapi("CreatePublicContact");
export type CreatePublicContactInput = z.input<typeof CreatePublicContactSchema>;
export const UpdatePublicContactSchema = z
  .object(contactFields)
  .partial()
  .strict()
  .openapi("UpdatePublicContact");
export type UpdatePublicContactInput = z.input<typeof UpdatePublicContactSchema>;

// --- A team's page ---------------------------------------------------------------------

export const GroupPublicPageSchema = z
  .object({
    groupId: z.uuid(),
    clubSlug: z.string(),
    slug: z.string(),
    /** The club's page is on. */
    siteOn: z.boolean(),
    /** The club shows this group. */
    shown: z.boolean(),
    childrens: z.boolean(),
    /** Children's groups: names, or when and where they will be. */
    shows: z.enum(PUBLIC_SHOWS),
    introduction: z.string().nullable(),
    /** The team's members may write posts too (somebody who may publish reads them first). */
    memberPosts: z.boolean(),
    /** Someone in the group may be younger than 13: RF's advice about results is shown. */
    resultsHint: z.boolean(),
    items: z.array(
      z.object({
        key: z.enum(PUBLIC_GROUP_ITEMS),
        on: z.boolean(),
        /** What stops it: the club has not allowed it, its rule for squads, names or times. */
        blockedBy: z.enum(PUBLIC_ITEM_BLOCKS).nullable(),
      }),
    ),
    /** "7 of 14": how many of the squad would be shown. Null for those who do not see everyone in it. */
    squad: z.object({ shown: z.number().int(), total: z.number().int() }).nullable(),
  })
  .openapi("GroupPublicPage");
export type GroupPublicPage = z.infer<typeof GroupPublicPageSchema>;

export const UpdateGroupPublicPageSchema = z
  .object({
    items: z
      .array(z.enum(PUBLIC_GROUP_ITEMS))
      .max(PUBLIC_GROUP_ITEMS.length)
      .refine(unique, "duplicate item")
      .refine((items) => items.every((i) => PUBLIC_ITEMS[i].available), "unknown item"),
    shows: z.enum(PUBLIC_SHOWS),
    introduction: z.string().trim().min(1).max(PUBLIC_INTRODUCTION_MAX).nullable(),
    memberPosts: z.boolean(),
  })
  .partial()
  .strict()
  .openapi("UpdateGroupPublicPage");
export type UpdateGroupPublicPageInput = z.input<typeof UpdateGroupPublicPageSchema>;

// --- Marks -------------------------------------------------------------------------------

export const PublicMarkParamsSchema = z.object({
  clubId: z.uuid(),
  item: z.enum(PUBLIC_MARK_ITEMS),
  sourceId: z.uuid(),
});
export type PublicMarkParams = z.infer<typeof PublicMarkParamsSchema>;
export const PutPublicMarkSchema = z
  .object({ shown: z.boolean() })
  .strict()
  .openapi("PutPublicMark");
export type PutPublicMarkInput = z.infer<typeof PutPublicMarkSchema>;
export const PublicMarkSchema = z
  .object({ item: z.enum(PUBLIC_MARK_ITEMS), sourceId: z.uuid(), shown: z.boolean() })
  .openapi("PublicMark");
export type PublicMark = z.infer<typeof PublicMarkSchema>;
