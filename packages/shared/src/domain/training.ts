// SPDX-License-Identifier: AGPL-3.0-only
// The training library (P3.13, ADR 0078): exercises and session plans. An
// item is saved as versions that never change; a session plan's blocks, an
// activity's plan and a snapshot for other clubs (part C) point at
// or copy a version. Leaders read it, members do not. Texts are the shared
// Markdown subset; there are no people's names in an item.
//
// Version IDs in blocks and plans are the club's own versions or versions
// other clubs have shared: an app needs no difference between them.

import { PersonSummarySchema, UI_LOCALES } from "../auth/schemas.ts";
import { pictureReferences, remapPictures } from "../markdown.ts";
import { SHIPPED_PROFILES } from "../profiles/profile.ts";
import { z } from "../zod.ts";
import { PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "./pictures.ts";
import { PageQuerySchema } from "./responses.ts";

export const TRAINING_ITEM_KINDS = ["exercise", "session"] as const;
export type TrainingItemKind = (typeof TRAINING_ITEM_KINDS)[number];
/** `draft`: only the author; `club`: the club's leaders; `archived`: no longer offered. */
export const TRAINING_ITEM_STATUSES = ["draft", "club", "archived"] as const;
export type TrainingItemStatus = (typeof TRAINING_ITEM_STATUSES)[number];
/** A closed list, so that a filter finds what others wrote. */
export const TRAINING_TAGS = ["warm_up", "technique", "game", "strength", "cool_down"] as const;
export type TrainingTag = (typeof TRAINING_TAGS)[number];
/** The languages an item can be written in (ISO 639-1; nothing is translated). */
export const TRAINING_LANGUAGES = [
  "sv",
  "en",
  "nb",
  "nn",
  "da",
  "fi",
  "is",
  "de",
  "fr",
  "es",
] as const;
/** What a club may let others do with an item (ADR 0078 decision 4). */
export const TRAINING_LICENCES = ["cc-by-4.0", "cc-by-sa-4.0", "view-only"] as const;
export type TrainingLicence = (typeof TRAINING_LICENCES)[number];
/** The licence as the last part of a message key, which has no dots. */
export const trainingLicenceKey = (licence: string): string =>
  licence.replace(/-4\.0$/, "").replaceAll("-", "_");
/** The Creative Commons terms, in the readers' own words on their page. */
export const trainingLicenceUrl = (licence: TrainingLicence): string | null =>
  licence === "view-only"
    ? null
    : `https://creativecommons.org/licenses/${licence.slice(3, -4)}/4.0/`;
/** May others copy and change it, and share what they made of it. */
export const allowsCopies = (licence: TrainingLicence): boolean => licence !== "view-only";
/**
 * The licences that something built on these sources may be shared under:
 * share-alike demands its own (ADR 0078 decision 5).
 */
export const licencesFor = (
  credits: readonly { licence: TrainingLicence }[],
): readonly TrainingLicence[] =>
  credits.some((c) => c.licence === "cc-by-sa-4.0") ? ["cc-by-sa-4.0"] : TRAINING_LICENCES;
/** Who sees a shared item: `clubs` is everyone signed in here; `public` also the internet. */
export const TRAINING_REACHES = ["clubs", "public"] as const;
export type TrainingReach = (typeof TRAINING_REACHES)[number];
export const SHARED_TRAINING_STATUSES = ["listed", "withdrawn", "hidden"] as const;
export type SharedTrainingStatus = (typeof SHARED_TRAINING_STATUSES)[number];

/** What a report says is wrong, and on what ground an operator hides something (ADR 0078 decision 10). */
export const SHARED_CONTENT_REASONS = [
  "people",
  "copyright",
  "offensive",
  "dangerous",
  "other",
] as const;
export type SharedContentReason = (typeof SHARED_CONTENT_REASONS)[number];
/** `restore`: what was hidden is shown again, after an objection. */
export const SHARED_CONTENT_DECISIONS = ["hide", "keep", "restore"] as const;
export type SharedContentDecision = (typeof SHARED_CONTENT_DECISIONS)[number];
export const SHARED_CONTENT_TEXT_MAX = 1000;

export const TRAINING_PICTURES_MAX = 8;
export const TRAINING_VIDEOS_MAX = 5;
export const TRAINING_BLOCKS_MAX = 30;
export const TRAINING_CREDITS_MAX = 50;
/** An activity's plan is one or a few items in order. */
export const TRAINING_PLANS_MAX = 5;
/** How many coming changes of plan a series can have. */
export const TRAINING_PLAN_PERIODS_MAX = 60;
/** An item's or a block's longest time. */
export const TRAINING_MINUTES_MAX = 600;

// --- Pictures -----------------------------------------------------------------

/** The longest side of each image the worker makes (never enlarged, never cropped). */
export const TRAINING_PICTURE_SIZES = { small: 480, large: 1600 } as const;
export type TrainingPictureSize = keyof typeof TRAINING_PICTURE_SIZES;
export const trainingPictureObjectKey = (pictureId: string, size: TrainingPictureSize): string =>
  `training-pictures/${pictureId}/${TRAINING_PICTURE_SIZES[size]}.webp`;
export const trainingPictureUploadKey = (pictureId: string): string =>
  `uploads/training-pictures/${pictureId}`;
/** A shared snapshot's own copy of a picture. */
export const sharedTrainingPictureObjectKey = (
  pictureId: string,
  size: TrainingPictureSize,
): string => `shared-training-pictures/${pictureId}/${TRAINING_PICTURE_SIZES[size]}.webp`;

// --- Content: what a version says -----------------------------------------------

const line = (max: number) => z.string().trim().min(1).max(max);
const whole = (min: number, max: number) => z.int().min(min).max(max);
const optional = <T extends z.ZodType>(schema: T) => schema.nullable().default(null);
const shippedKeys = new Set(SHIPPED_PROFILES.map((p) => p.key));

/**
 * A video elsewhere: https, with a plain host name (punycode for others, so
 * that no address looks like another) and no user name before it. Read with
 * an expression: the app's JavaScript engine has no whole URL parser.
 */
const VIDEO_ADDRESS = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?(?:[/?#]|$)/i;
const videoUrl = z
  .url()
  .max(500)
  .refine((value) => VIDEO_ADDRESS.test(value), "an https address");
/** "youtube.com": where a link leads, shown before it is opened. */
export const videoHost = (url: string): string =>
  (VIDEO_ADDRESS.exec(url)?.[1] ?? "").toLowerCase().replace(/^www\./, "");

export const TrainingVideoSchema = z
  .object({ url: videoUrl, caption: optional(line(200)) })
  .strict()
  .openapi("TrainingVideo");

const contentShape = {
  title: line(120),
  language: z.enum(TRAINING_LANGUAGES),
  /** The activity it is for: a shipped profile's key; null: any. */
  profileKey: optional(z.string().refine((key) => shippedKeys.has(key), "a shipped profile")),
  purpose: optional(line(2000)),
  /** How it is done, variations and what to look for: exercises only. */
  instructions: optional(line(5000)),
  variations: optional(line(3000)),
  coachingPoints: optional(line(3000)),
  ageFrom: optional(whole(0, 120)),
  ageTo: optional(whole(0, 120)),
  playersFrom: optional(whole(1, 200)),
  playersTo: optional(whole(1, 200)),
  /** How long it takes; for a session, how long the training is. */
  minutes: optional(whole(1, TRAINING_MINUTES_MAX)),
  equipment: optional(line(300)),
  area: optional(line(300)),
  tags: z
    .array(z.enum(TRAINING_TAGS))
    .max(TRAINING_TAGS.length)
    .refine((tags) => new Set(tags).size === tags.length, "a tag once")
    .default([]),
  /** Links to videos (exercises only); never fetched by us, not even to check them. */
  videos: z.array(TrainingVideoSchema).max(TRAINING_VIDEOS_MAX).default([]),
};

/**
 * A version's text, as it is stored and as a snapshot for other clubs holds
 * it. Pictures, blocks and credits are beside it. Fields are only added.
 */
export const TrainingContentSchema = z.object(contentShape).openapi("TrainingContent");
export type TrainingContent = z.infer<typeof TrainingContentSchema>;

// Pictures inside the texts (P3.28, ADR 0088): `![what it shows](picture:<id>)`
// alone on its line, always one of the version's own pictures.

/** The formatted texts of an item, in the order they are read. */
export const TRAINING_TEXTS = [
  "purpose",
  "instructions",
  "variations",
  "coachingPoints",
] as const satisfies readonly (keyof TrainingContent)[];
type TrainingTexts = Partial<Record<(typeof TRAINING_TEXTS)[number], string | null>>;

/** The pictures in an item's texts, each once, with the first description there is. */
export function trainingTextPictures(texts: TrainingTexts): { id: string; alt: string }[] {
  const found = new Map<string, string>();
  for (const name of TRAINING_TEXTS) {
    for (const { id, alt } of pictureReferences(texts[name] ?? ""))
      found.set(id, found.get(id) || alt);
  }
  return [...found].map(([id, alt]) => ({ id, alt }));
}
/** The pictures that are in none of the texts: those are shown by themselves. */
export function trainingPicturesBeside<P extends { id: string }>(
  texts: TrainingTexts,
  pictures: readonly P[],
): P[] {
  const inTexts = new Set(trainingTextPictures(texts).map((p) => p.id));
  return pictures.filter((p) => !inTexts.has(p.id));
}

/** The same texts with other pictures: a copy in another club has pictures of its own. */
export function remapTrainingPictures<C extends TrainingTexts>(
  content: C,
  ids: ReadonlyMap<string, string>,
): C {
  const copy = { ...content };
  for (const name of TRAINING_TEXTS) {
    const source = copy[name];
    if (source) copy[name] = remapPictures(source, ids);
  }
  return copy;
}

/**
 * What a version was made from (ADR 0078 decision 6), the first source
 * first. Written by the server when an item is copied from another club, and
 * carried along by every later version and copy; nobody edits it.
 */
export const TrainingCreditSchema = z
  .object({
    /** The snapshot it was copied from. */
    sharedVersionId: z.uuid(),
    title: z.string(),
    /** Who is credited: the sharing club's name, never a person's. */
    credit: z.string(),
    licence: z.enum(TRAINING_LICENCES),
    url: z.url().nullable(),
    /** It has been changed since. */
    changed: z.boolean(),
  })
  .openapi("TrainingCredit");
export type TrainingCredit = z.infer<typeof TrainingCreditSchema>;
export const TrainingCreditsSchema = z.array(TrainingCreditSchema).max(TRAINING_CREDITS_MAX);

/** The snapshot a version is, when another club has shared it (or the club itself). */
export const SharedTrainingSourceSchema = z
  .object({
    itemId: z.uuid(),
    /** The sharing club's name. */
    publisher: z.string(),
    licence: z.enum(TRAINING_LICENCES),
  })
  .openapi("SharedTrainingSource");
export type SharedTrainingSource = z.infer<typeof SharedTrainingSourceSchema>;

// --- Reading ------------------------------------------------------------------

export const TrainingPictureSchema = z
  .object({
    id: z.uuid(),
    /** What it shows, for those who do not see it; required when shared outside the club. */
    alt: z.string().nullable(),
    status: z.enum(["uploading", "processing", "ready", "failed"]),
    width: z.int().nullable(),
    height: z.int().nullable(),
    /** Links to the images, the same all day; null until it is ready. */
    images: z.object({ small: z.url(), large: z.url() }).nullable(),
  })
  .openapi("TrainingPicture");
export type TrainingPicture = z.infer<typeof TrainingPictureSchema>;

/** The exercise of a block, whole, as it was when it was put there. */
export const TrainingBlockExerciseSchema = z
  .object({
    /** The club's own item; null: a shared snapshot, see `shared`. */
    itemId: z.uuid().nullable(),
    versionId: z.uuid(),
    content: TrainingContentSchema,
    pictures: z.array(TrainingPictureSchema),
    credits: TrainingCreditsSchema,
    /** The item has been changed since: this version can replace it. */
    newerVersionId: z.uuid().nullable(),
    /** Present for a snapshot; its own credit is last in `credits`. */
    shared: SharedTrainingSourceSchema.optional(),
  })
  .openapi("TrainingBlockExercise");
export type TrainingBlockExercise = z.infer<typeof TrainingBlockExerciseSchema>;
export const TrainingBlockSchema = z
  .object({
    minutes: z.int(),
    /** A free block's text, or what to think of with the exercise this time. */
    text: z.string().nullable(),
    exercise: TrainingBlockExerciseSchema.nullable(),
    /** The shared exercise that was here is no longer shared; saved again, the part keeps it. */
    goneVersionId: z.uuid().optional(),
  })
  .openapi("TrainingBlock");
export type TrainingBlock = z.infer<typeof TrainingBlockSchema>;

/** One saved version with everything needed to read it, also without a network. */
export const TrainingVersionSchema = z
  .object({
    id: z.uuid(),
    itemId: z.uuid(),
    kind: z.enum(TRAINING_ITEM_KINDS),
    number: z.int(),
    createdAt: z.iso.datetime(),
    content: TrainingContentSchema,
    pictures: z.array(TrainingPictureSchema),
    blocks: z.array(TrainingBlockSchema),
    credits: TrainingCreditsSchema,
    /** Present for a snapshot (`itemId` is then the shared item's). */
    shared: SharedTrainingSourceSchema.optional(),
  })
  .openapi("TrainingVersion");
export type TrainingVersion = z.infer<typeof TrainingVersionSchema>;
/** How long a version is planned to be: a session's parts, an exercise's own time. */
export const trainingVersionMinutes = (version: {
  kind: TrainingItemKind;
  content: { minutes: number | null };
  blocks: readonly { minutes: number }[];
}): number =>
  version.kind === "session"
    ? version.blocks.reduce((sum, b) => sum + b.minutes, 0)
    : (version.content.minutes ?? 0);

export const TrainingItemSummarySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(TRAINING_ITEM_KINDS),
    status: z.enum(TRAINING_ITEM_STATUSES),
    /** Its latest version. */
    versionId: z.uuid(),
    title: z.string(),
    language: z.string(),
    profileKey: z.string().nullable(),
    ageFrom: z.int().nullable(),
    ageTo: z.int().nullable(),
    playersFrom: z.int().nullable(),
    playersTo: z.int().nullable(),
    minutes: z.int().nullable(),
    tags: z.array(z.string()),
    /** The caller wrote it. */
    own: z.boolean(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("TrainingItemSummary");
export type TrainingItemSummary = z.infer<typeof TrainingItemSummarySchema>;
export const TrainingItemListSchema = z
  .object({ items: z.array(TrainingItemSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("TrainingItemList");
export type TrainingItemList = z.infer<typeof TrainingItemListSchema>;

/** That an item is shared outside the club, and which of its versions was shared last. */
export const TrainingPublicationSchema = z
  .object({
    sharedItemId: z.uuid(),
    /** `withdrawn`: the club took it back; `hidden`: an operator did. */
    status: z.enum(SHARED_TRAINING_STATUSES),
    reach: z.enum(TRAINING_REACHES),
    licence: z.enum(TRAINING_LICENCES),
    /** The item's own version: another than the latest means that others see an earlier text. */
    versionId: z.uuid(),
    sharedAt: z.iso.datetime(),
    /** The public page's address (`/training/<slug>`), while everyone can see it. */
    slug: z.string().nullable().optional(),
    /** Why an operator has hidden it. */
    hidden: z
      .object({
        ground: z.enum(SHARED_CONTENT_REASONS),
        reason: z.string(),
        at: z.iso.datetime(),
      })
      .nullable()
      .optional(),
  })
  .openapi("TrainingPublication");
export type TrainingPublication = z.infer<typeof TrainingPublicationSchema>;

export const TrainingItemSchema = TrainingItemSummarySchema.extend({
  version: TrainingVersionSchema,
  /** Who wrote it; null when the caller may not see them, or when they are erased. */
  author: PersonSummarySchema.nullable(),
  /** The caller may change, show and archive it. */
  canEdit: z.boolean(),
  /** The session plans that have it now, those the caller may read. */
  usedIn: z.array(z.object({ id: z.uuid(), title: z.string() })),
  /** The caller may share it outside the club and take it back. */
  canShare: z.boolean().optional(),
  /** Absent: never shared outside the club. */
  publication: TrainingPublicationSchema.optional(),
}).openapi("TrainingItem");
export type TrainingItem = z.infer<typeof TrainingItemSchema>;

export const TrainingItemsQuerySchema = PageQuerySchema.extend({
  /** Absent: the club's and the caller's own drafts. */
  status: z.enum(TRAINING_ITEM_STATUSES).optional(),
  kind: z.enum(TRAINING_ITEM_KINDS).optional(),
  /** Part of the title or the purpose. */
  q: z.string().trim().min(2).max(100).optional(),
  language: z.string().max(10).optional(),
  profileKey: z.string().max(40).optional(),
  tag: z.enum(TRAINING_TAGS).optional(),
  /** Those that suit somebody in this range; an item without ages suits everyone. */
  ageFrom: z.coerce.number().int().min(0).max(120).optional(),
  ageTo: z.coerce.number().int().min(0).max(120).optional(),
  players: z.coerce.number().int().min(1).max(200).optional(),
  maxMinutes: z.coerce.number().int().min(1).max(TRAINING_MINUTES_MAX).optional(),
});
export type TrainingItemsQuery = z.infer<typeof TrainingItemsQuerySchema>;
export const TrainingItemParamsSchema = z.object({ clubId: z.uuid(), itemId: z.uuid() });
export const TrainingPictureParamsSchema = z.object({ clubId: z.uuid(), pictureId: z.uuid() });

// --- Writing ------------------------------------------------------------------

export const TrainingBlockInputSchema = z
  .object({
    minutes: whole(1, TRAINING_MINUTES_MAX),
    text: optional(line(2000)),
    /** The club's own exercise or a shared one. */
    exerciseVersionId: optional(z.uuid()),
  })
  .strict()
  .refine((b) => b.text !== null || b.exerciseVersionId !== null, "an exercise or a text");
export type TrainingBlockInput = z.input<typeof TrainingBlockInputSchema>;

const saveShape = {
  ...contentShape,
  pictures: z
    .array(z.object({ id: z.uuid(), alt: optional(line(300)) }).strict())
    .max(TRAINING_PICTURES_MAX)
    .refine((list) => new Set(list.map((p) => p.id)).size === list.length, "a picture once")
    .default([]),
  blocks: z.array(TrainingBlockInputSchema).max(TRAINING_BLOCKS_MAX).default([]),
};
const inOrder = (from: number | null, to: number | null) =>
  from === null || to === null || from <= to;
const agesInOrder = (v: { ageFrom: number | null; ageTo: number | null }) =>
  inOrder(v.ageFrom, v.ageTo);
const playersInOrder = (v: { playersFrom: number | null; playersTo: number | null }) =>
  inOrder(v.playersFrom, v.playersTo);

/** A text shows only the item's own pictures: never another item's or club's (ADR 0088). */
const ownTextPictures = (
  input: TrainingTexts & { pictures: readonly { id: string }[] },
  issues: { addIssue(issue: { code: "custom"; path: string[]; message: string }): void },
) => {
  const own = new Set(input.pictures.map((p) => p.id.toLowerCase()));
  for (const name of TRAINING_TEXTS) {
    if (pictureReferences(input[name] ?? "").some((p) => !own.has(p.id)))
      issues.addIssue({ code: "custom", path: [name], message: "a picture of this item" });
  }
};

/** Whether the parts belong to the kind: a session has blocks, an exercise the rest. */
export const fitsTrainingKind = (
  kind: TrainingItemKind,
  input: Pick<TrainingContent, "instructions" | "variations" | "coachingPoints" | "videos"> & {
    pictures: readonly unknown[];
    blocks: readonly unknown[];
  },
): boolean =>
  kind === "exercise"
    ? input.blocks.length === 0
    : !input.instructions &&
      !input.variations &&
      !input.coachingPoints &&
      input.videos.length === 0 &&
      input.pictures.length === 0;

export const CreateTrainingItemSchema = z
  .object({ kind: z.enum(TRAINING_ITEM_KINDS), ...saveShape })
  .strict()
  .refine(agesInOrder, { path: ["ageTo"], message: "at least the lowest age" })
  .refine(playersInOrder, { path: ["playersTo"], message: "at least the fewest players" })
  .refine((v) => fitsTrainingKind(v.kind, v), "parts of the other kind")
  .superRefine(ownTextPictures)
  .openapi("CreateTrainingItem");
export type CreateTrainingItemInput = z.input<typeof CreateTrainingItemSchema>;
/** The whole item as it should be; what is left out is emptied. */
export const PutTrainingItemSchema = z
  .object({
    /** The version that was changed: another one now gives 409 `item_changed`. */
    ifVersion: z.uuid(),
    ...saveShape,
  })
  .strict()
  .refine(agesInOrder, { path: ["ageTo"], message: "at least the lowest age" })
  .refine(playersInOrder, { path: ["playersTo"], message: "at least the fewest players" })
  .superRefine(ownTextPictures)
  .openapi("PutTrainingItem");
export type PutTrainingItemInput = z.input<typeof PutTrainingItemSchema>;
/** Shows a draft to the club's leaders, or takes an archived item back into use. */
export const PatchTrainingItemSchema = z
  .object({ status: z.literal("club") })
  .strict()
  .openapi("PatchTrainingItem");
export type PatchTrainingItemInput = z.input<typeof PatchTrainingItemSchema>;
export const CopyTrainingItemSchema = z
  .object({ title: line(120).optional() })
  .strict()
  .openapi("CopyTrainingItem");
export type CopyTrainingItemInput = z.input<typeof CopyTrainingItemSchema>;

export const StartTrainingPictureSchema = z
  .object({
    contentType: z.enum(PICTURE_CONTENT_TYPES),
    size: z.int().min(1).max(PICTURE_MAX_BYTES),
  })
  .strict()
  .openapi("StartTrainingPicture");
export type StartTrainingPictureInput = z.input<typeof StartTrainingPictureSchema>;

// --- Sharing between clubs (part C) ----------------------------------------------

/** In the list of what clubs have shared; no person is ever in it. */
export const SharedTrainingItemSummarySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(TRAINING_ITEM_KINDS),
    /** The latest shared version: what a plan, a session or a copy is made from. */
    versionId: z.uuid(),
    /** The sharing club's name when it was shared. */
    publisher: z.string(),
    licence: z.enum(TRAINING_LICENCES),
    title: z.string(),
    language: z.string(),
    profileKey: z.string().nullable(),
    ageFrom: z.int().nullable(),
    ageTo: z.int().nullable(),
    playersFrom: z.int().nullable(),
    playersTo: z.int().nullable(),
    minutes: z.int().nullable(),
    tags: z.array(z.string()),
    updatedAt: z.iso.datetime(),
  })
  .openapi("SharedTrainingItemSummary");
export type SharedTrainingItemSummary = z.infer<typeof SharedTrainingItemSummarySchema>;
export const SharedTrainingItemListSchema = z
  .object({
    items: z.array(SharedTrainingItemSummarySchema),
    /** Older items; a page can be short, or empty, although there are more to look through. */
    nextCursor: z.uuid().nullable(),
  })
  .openapi("SharedTrainingItemList");
export type SharedTrainingItemList = z.infer<typeof SharedTrainingItemListSchema>;
export const SharedTrainingItemSchema = SharedTrainingItemSummarySchema.extend({
  version: TrainingVersionSchema,
}).openapi("SharedTrainingItem");
export type SharedTrainingItem = z.infer<typeof SharedTrainingItemSchema>;
export const SharedTrainingItemsQuerySchema = TrainingItemsQuerySchema.omit({ status: true });
export type SharedTrainingItemsQuery = z.infer<typeof SharedTrainingItemsQuerySchema>;
export const SharedTrainingItemParamsSchema = z.object({ sharedItemId: z.uuid() });

/** Shares the item as it is now, for as long as the club wants; the licence lasts. */
export const ShareTrainingItemSchema = z
  .object({
    /** The version the sharer has read: another one now gives 409 `item_changed`. */
    ifVersion: z.uuid(),
    /** `public`: everyone, without an account. */
    reach: z.enum(TRAINING_REACHES),
    licence: z.enum(TRAINING_LICENCES),
    /** The text and the pictures are the club's to share. */
    confirmRights: z.literal(true),
    /** No child is named in the text. */
    confirmNoNames: z.literal(true),
    /**
     * Nobody can be recognised in the pictures. Needed when the item or the
     * club's own exercises in it have any: without it 422
     * `training_share_pictures_unconfirmed`.
     */
    confirmPicturesShowNobody: z.literal(true).optional(),
  })
  .strict()
  .openapi("ShareTrainingItem");
export type ShareTrainingItemInput = z.input<typeof ShareTrainingItemSchema>;
export const CopySharedTrainingItemSchema = z
  .object({ sharedVersionId: z.uuid(), title: line(120).optional() })
  .strict()
  .openapi("CopySharedTrainingItem");
export type CopySharedTrainingItemInput = z.input<typeof CopySharedTrainingItemSchema>;

// --- For everyone (part D) -------------------------------------------------------

/** On the public pages, without an account; no person is ever in it. */
export const PublicTrainingItemSummarySchema = SharedTrainingItemSummarySchema.extend({
  slug: z.string(),
}).openapi("PublicTrainingItemSummary");
export type PublicTrainingItemSummary = z.infer<typeof PublicTrainingItemSummarySchema>;
export const PublicTrainingItemListSchema = z
  .object({
    items: z.array(PublicTrainingItemSummarySchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("PublicTrainingItemList");
export type PublicTrainingItemList = z.infer<typeof PublicTrainingItemListSchema>;
/** The pictures' links lead to this site, which asks at every request whether they are still shown. */
export const PublicTrainingItemSchema = PublicTrainingItemSummarySchema.extend({
  version: TrainingVersionSchema,
}).openapi("PublicTrainingItem");
export type PublicTrainingItem = z.infer<typeof PublicTrainingItemSchema>;
export const PublicTrainingItemParamsSchema = z.object({
  slug: z
    .string()
    .max(100)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
});
export const PublicTrainingPictureParamsSchema = PublicTrainingItemParamsSchema.extend({
  pictureId: z.uuid(),
  size: z.enum(["small", "large"]),
});

const words = z.string().trim().min(1).max(SHARED_CONTENT_TEXT_MAX);
/** What is wrong with a shared item. Whoever writes is not stored, unless they want an answer. */
export const ReportSharedContentSchema = z
  .object({
    reason: z.enum(SHARED_CONTENT_REASONS),
    /** Needed with `other`. */
    text: words.optional(),
    /** Where the decision is sent; deleted when it is. */
    email: z.email().max(254).optional(),
    /** The language of that answer. */
    locale: z.enum(UI_LOCALES).optional(),
  })
  .strict()
  .refine((v) => v.reason !== "other" || v.text !== undefined, {
    path: ["text"],
    message: "say what is wrong",
  })
  .openapi("ReportSharedContent");
export type ReportSharedContentInput = z.input<typeof ReportSharedContentSchema>;

/** An item as operators see it, also one that is hidden. */
export const ReportedItemSchema = SharedTrainingItemSummarySchema.extend({
  status: z.enum(SHARED_TRAINING_STATUSES),
  reach: z.enum(TRAINING_REACHES),
  slug: z.string().nullable(),
  hidden: TrainingPublicationSchema.shape.hidden,
}).openapi("ReportedItem");
export type ReportedItem = z.infer<typeof ReportedItemSchema>;
export const SharedContentReportSummarySchema = z
  .object({
    id: z.uuid(),
    reason: z.enum(SHARED_CONTENT_REASONS),
    text: z.string().nullable(),
    /** An answer is sent when it is decided; the address itself is never shown. */
    wantsAnswer: z.boolean(),
    status: z.enum(["open", "decided"]),
    decision: z.enum(SHARED_CONTENT_DECISIONS).nullable(),
    decisionReason: z.string().nullable(),
    decidedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    item: ReportedItemSchema,
  })
  .openapi("SharedContentReportSummary");
export type SharedContentReportSummary = z.infer<typeof SharedContentReportSummarySchema>;
export const SharedContentReportListSchema = z
  .object({ items: z.array(SharedContentReportSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("SharedContentReportList");
export type SharedContentReportList = z.infer<typeof SharedContentReportListSchema>;
export const SharedContentReportSchema = SharedContentReportSummarySchema.extend({
  /** Of the reported item, this one included: a decision answers them all. */
  openReports: z.int(),
  version: TrainingVersionSchema,
  /** A session's exercises, which can be hidden each for itself. */
  parts: z.array(ReportedItemSchema),
}).openapi("SharedContentReport");
export type SharedContentReport = z.infer<typeof SharedContentReportSchema>;
export const SharedContentReportsQuerySchema = PageQuerySchema.extend({
  /** Open ones the oldest first; decided ones the newest first. */
  status: z.enum(["open", "decided"]).default("open"),
});
export type SharedContentReportsQuery = z.infer<typeof SharedContentReportsQuerySchema>;
export const SharedContentReportParamsSchema = z.object({ reportId: z.uuid() });
export const DecideSharedContentReportSchema = z
  .object({
    decision: z.enum(SHARED_CONTENT_DECISIONS),
    /** Needed with `hide`. */
    ground: z.enum(SHARED_CONTENT_REASONS).optional(),
    /** Read by the club that shared it and by whoever reported it. */
    reason: words,
    /** What to hide or show again: the reported item (the default) and exercises in it. */
    itemIds: z
      .array(z.uuid())
      .min(1)
      .max(TRAINING_BLOCKS_MAX + 1)
      .optional(),
  })
  .strict()
  .refine((v) => (v.decision === "hide") === (v.ground !== undefined), {
    path: ["ground"],
    message: "a ground when something is hidden, and only then",
  })
  .openapi("DecideSharedContentReport");
export type DecideSharedContentReportInput = z.input<typeof DecideSharedContentReportSchema>;

// --- Plans on activities and series (part B) ------------------------------------

const planNote = optional(line(500));
/** One plan of an activity, whole: it is read in the hall, also without a network. */
export const ActivityTrainingPlanSchema = z
  .object({
    version: TrainingVersionSchema,
    /** What to think of this time. */
    note: z.string().nullable(),
    /** The item has been changed since: a leader may choose this version instead. */
    newerVersionId: z.uuid().nullable(),
  })
  .openapi("ActivityTrainingPlan");
export type ActivityTrainingPlan = z.infer<typeof ActivityTrainingPlanSchema>;
export const ActivityTrainingPlansSchema = z
  .object({
    /**
     * Whose plan this is: the activity's own (empty: none this time) or its
     * series'; null when neither has one.
     */
    source: z.enum(["activity", "series"]).nullable(),
    /** The series has a plan for the day, which the activity's own replaces. */
    seriesHasPlan: z.boolean(),
    items: z.array(ActivityTrainingPlanSchema),
    /** So many parts are not here, because the club that shared them took them back. */
    gone: z.int().optional(),
  })
  .openapi("ActivityTrainingPlans");
export type ActivityTrainingPlans = z.infer<typeof ActivityTrainingPlansSchema>;

const planItems = z
  .array(z.object({ versionId: z.uuid(), note: planNote }).strict())
  .max(TRAINING_PLANS_MAX);
export const PutActivityTrainingPlansSchema = z
  .object({
    /** The whole list in order. Empty: none this time; null: as the series says. */
    items: planItems.nullable(),
  })
  .strict()
  .openapi("PutActivityTrainingPlans");
export type PutActivityTrainingPlansInput = z.input<typeof PutActivityTrainingPlansSchema>;

/** What a series' page shows of a plan. */
export const SeriesTrainingPlanSchema = z
  .object({
    /** The club's item, or the shared one when the version is another club's. */
    itemId: z.uuid(),
    versionId: z.uuid(),
    kind: z.enum(TRAINING_ITEM_KINDS),
    title: z.string(),
    minutes: z.int().nullable(),
    note: z.string().nullable(),
    newerVersionId: z.uuid().nullable(),
  })
  .openapi("SeriesTrainingPlan");
export type SeriesTrainingPlan = z.infer<typeof SeriesTrainingPlanSchema>;
export const SeriesTrainingPlansSchema = z
  .object({
    /** The tool is on for one of the series' groups. */
    offered: z.boolean(),
    /** The plan now and the coming ones, each from its date until the next. Empty items: none. */
    periods: z.array(
      z.object({
        fromDate: z.iso.date(),
        items: z.array(SeriesTrainingPlanSchema),
        /** As for an activity: parts that are no longer shared. */
        gone: z.int().optional(),
      }),
    ),
  })
  .openapi("SeriesTrainingPlans");
export type SeriesTrainingPlans = z.infer<typeof SeriesTrainingPlansSchema>;
export const PutSeriesTrainingPlansSchema = z
  .object({
    /** From this day until the series' next plan; not in the past. */
    fromDate: z.iso.date(),
    /** The whole list in order. Empty: none from then on; null: no change at this date. */
    items: planItems.nullable(),
  })
  .strict()
  .openapi("PutSeriesTrainingPlans");
export type PutSeriesTrainingPlansInput = z.input<typeof PutSeriesTrainingPlansSchema>;
