// SPDX-License-Identifier: AGPL-3.0-only
// Posts and pictures of the public pages (P3.11 part B, ADR 0077): what
// writers, those who approve and visitors send, and what they get back.
// What visitors read is closed (`strict`) like the rest of the public pages.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { HOME_AWAY } from "../domain/activities.ts";
import { PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "../domain/pictures.ts";
import { z } from "../zod.ts";
import {
  PUBLIC_HELD_SHOWN,
  PUBLIC_MASKS_MAX,
  PUBLIC_PICTURE_ALT_MAX,
  PUBLIC_POST_BODY_MAX,
  PUBLIC_POST_KINDS,
  PUBLIC_POST_PICTURES_MAX,
  PUBLIC_POST_STATUSES,
  PUBLIC_POST_TITLE_MAX,
  PUBLIC_RECOGNISABLE,
  PUBLIC_WAITING_REASONS,
} from "./posts.ts";

const slug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

// --- What everyone may read --------------------------------------------------------

export const PublicPostParamsSchema = z.object({ slug, postSlug: slug });
export const PublicPostsQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type PublicPostsQuery = z.infer<typeof PublicPostsQuerySchema>;

export const PublicPictureSchema = z
  .object({
    id: z.uuid(),
    /** What the picture shows, in words. */
    alt: z.string(),
    width: z.number().int(),
    height: z.number().int(),
    /** Goes up when the picture was changed (a face hidden): part of its address. */
    version: z.number().int(),
  })
  .strict()
  .openapi("PublicPicture");
export type PublicPicture = z.infer<typeof PublicPictureSchema>;

const PublicPostGroupSchema = z.object({ slug: z.string(), name: z.string() }).strict();

export const PublicPostSummarySchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    kind: z.enum(PUBLIC_POST_KINDS),
    title: z.string(),
    publishedAt: z.iso.datetime(),
    /** The team it is about; null: the club. */
    group: PublicPostGroupSchema.nullable(),
    picture: PublicPictureSchema.nullable(),
  })
  .strict()
  .openapi("PublicPostSummary");
export type PublicPostSummary = z.infer<typeof PublicPostSummarySchema>;

export const PublicPostListSchema = z
  .object({ items: z.array(PublicPostSummarySchema), nextCursor: z.uuid().nullable() })
  .strict()
  .openapi("PublicPostList");
export type PublicPostList = z.infer<typeof PublicPostListSchema>;

const sides = z.object({ own: z.number().int(), opponent: z.number().int() }).strict();
export const PublicPostSchema = z
  .object({
    slug: z.string(),
    kind: z.enum(PUBLIC_POST_KINDS),
    title: z.string(),
    /** The shared Markdown subset, with the names of those who may be named. */
    body: z.string(),
    publishedAt: z.iso.datetime(),
    group: PublicPostGroupSchema.nullable(),
    /** Null when the writer is not named: nothing says why. */
    author: z.string().nullable(),
    pictures: z.array(PublicPictureSchema),
    match: z
      .object({
        on: z.iso.date(),
        opponent: z.string().nullable(),
        homeAway: z.enum(HOME_AWAY).nullable(),
        competition: z.string().nullable(),
        /** Where the team shows its results. */
        score: sides.nullable(),
        sets: sides.nullable(),
      })
      .strict()
      .nullable(),
    /** Search engines may index it (never a children's team's, or one with a child in it). */
    indexed: z.boolean(),
  })
  .strict()
  .openapi("PublicPost");
export type PublicPost = z.infer<typeof PublicPostSchema>;

export const PUBLIC_REPORT_REASONS = ["me_or_my_child", "offensive", "wrong", "other"] as const;
export type PublicReportReason = (typeof PUBLIC_REPORT_REASONS)[number];
export const PUBLIC_REPORT_MESSAGE_MAX = 500;
export const CreatePublicReportSchema = z
  .object({
    postSlug: slug,
    /** The picture of the post it is about; null: the post. */
    pictureId: z.uuid().nullable().default(null),
    reason: z.enum(PUBLIC_REPORT_REASONS),
    message: z.string().trim().min(1).max(PUBLIC_REPORT_MESSAGE_MAX).nullable().default(null),
  })
  .strict()
  .openapi("CreatePublicReport");
export type CreatePublicReportInput = z.input<typeof CreatePublicReportSchema>;
export const PublicReportReceiptSchema = z
  .object({
    /** The picture is hidden until somebody has looked at it. */
    hidden: z.boolean(),
  })
  .strict()
  .openapi("PublicReportReceipt");
export type PublicReportReceipt = z.infer<typeof PublicReportReceiptSchema>;

// --- Writing ----------------------------------------------------------------------------

export const GroupPostParamsSchema = z.object({ groupId: z.uuid(), postId: z.uuid() });
export const ClubPostParamsSchema = z.object({ clubId: z.uuid(), postId: z.uuid() });
export const PostParamsSchema = z.object({ postId: z.uuid() });
export const PostPictureParamsSchema = z.object({ postId: z.uuid(), pictureId: z.uuid() });
export const PublicPostQueueQuerySchema = z.object({
  /** `waiting`: what somebody who may publish has to look at, the oldest first. */
  status: z.enum(["waiting"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PublicPostQueueQuery = z.infer<typeof PublicPostQueueQuerySchema>;

const postText = {
  title: z.string().trim().min(1).max(PUBLIC_POST_TITLE_MAX),
  /** People are `@{person ID}`, never their names. */
  body: z.string().trim().min(1).max(PUBLIC_POST_BODY_MAX),
};
export const PutGroupPostSchema = z
  .object({
    ...postText,
    kind: z.enum(["match_report", "blog"]),
    /** The match a report is about. */
    activityId: z.uuid().nullable().default(null),
    announcementId: z.uuid().nullable().default(null),
  })
  .strict()
  .refine((p) => (p.kind === "match_report") === (p.activityId !== null), {
    path: ["activityId"],
    message: "a match report has its match",
  })
  .openapi("PutGroupPost");
export type PutGroupPostInput = z.input<typeof PutGroupPostSchema>;
export const PutClubPostSchema = z
  .object({ ...postText, announcementId: z.uuid().nullable().default(null) })
  .strict()
  .openapi("PutClubPost");
export type PutClubPostInput = z.input<typeof PutClubPostSchema>;

const share = z.number().min(0).max(1);
/** A part of the picture to make unreadable, as shares of its width and height. */
export const PublicMaskSchema = z
  .object({ x: share, y: share, width: share, height: share })
  .strict()
  .openapi("PublicMask");
export type PublicMask = z.infer<typeof PublicMaskSchema>;

export const PutPostPictureSchema = z
  .object({
    /** Left out when the picture is there already and only its answers change. */
    contentType: z.enum(PICTURE_CONTENT_TYPES).optional(),
    size: z.number().int().min(1).max(PICTURE_MAX_BYTES).optional(),
    alt: z.string().trim().max(PUBLIC_PICTURE_ALT_MAX).default(""),
    /** "Vem går att känna igen?": needed (picture_answer_required). */
    recognisable: z.enum(PUBLIC_RECOGNISABLE).nullable().default(null),
    /** Those who can be recognised, when the answer is `picked`. */
    personIds: z.array(z.uuid()).max(60).default([]),
    masks: z.array(PublicMaskSchema).max(PUBLIC_MASKS_MAX).default([]),
    position: z
      .number()
      .int()
      .min(0)
      .max(PUBLIC_POST_PICTURES_MAX - 1)
      .default(0),
  })
  .strict()
  .openapi("PutPostPicture");
export type PutPostPictureInput = z.input<typeof PutPostPictureSchema>;

export const PostPictureSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(["uploading", "processing", "ready", "failed"]),
    visibility: z.enum(["held", "shown", "hidden"]),
    /** Why it is held back. Never whether somebody is protected or has not said yes. */
    heldReason: z.enum(PUBLIC_HELD_SHOWN).nullable(),
    recognisable: z.enum(PUBLIC_RECOGNISABLE),
    /** Those picked whom the caller may see. */
    people: z.array(PersonSummarySchema),
    alt: z.string(),
    masks: z.array(PublicMaskSchema),
    /** Which picture and answers these are; null until there is a picture to look at. */
    revision: z.number().int().nullable(),
    position: z.number().int(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    /** A short-lived link to it, for its writer and those who publish. */
    url: z.url().nullable(),
  })
  .openapi("PostPicture");
export type PostPicture = z.infer<typeof PostPictureSchema>;

export const PostReportSchema = z
  .object({
    id: z.uuid(),
    pictureId: z.uuid().nullable(),
    reason: z.enum(PUBLIC_REPORT_REASONS),
    message: z.string().nullable(),
    /** The report hid the picture. */
    hid: z.boolean(),
    createdAt: z.iso.datetime(),
  })
  .openapi("PostReport");
export type PostReport = z.infer<typeof PostReportSchema>;

export const PostSchema = z
  .object({
    id: z.uuid(),
    clubId: z.uuid(),
    group: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    kind: z.enum(PUBLIC_POST_KINDS),
    activityId: z.uuid().nullable(),
    /** Which text this is, the change that waits included: sent back when it is approved. */
    revision: z.number().int(),
    title: z.string(),
    /** As written: people are `@{person ID}`; those in it the caller may see are in `mentions`. */
    body: z.string(),
    /** A change to a published post that waits: the title and text shown are the ones above. */
    pending: z
      .object({
        title: z.string(),
        body: z.string(),
        status: z.enum(["draft", "submitted", "waiting", "returned"]),
      })
      .nullable(),
    mentions: z.array(PersonSummarySchema),
    /** Null: not visible to the caller, or erased. */
    author: PersonSummarySchema.nullable(),
    status: z.enum(PUBLIC_POST_STATUSES),
    waitingReason: z.enum(PUBLIC_WAITING_REASONS).nullable(),
    returnedMessage: z.string().nullable(),
    submittedAt: z.iso.datetime().nullable(),
    publishAfter: z.iso.datetime().nullable(),
    publishedAt: z.iso.datetime().nullable(),
    /** Where everyone reads it; null: not published, or its part of the page is off. */
    path: z.string().nullable(),
    pictures: z.array(PostPictureSchema),
    /** Reports nobody has dealt with; only for those who publish. */
    reports: z.array(PostReportSchema),
    can: z.object({
      edit: z.boolean(),
      /** What sending it in means: published at once, or read by somebody first. */
      submit: z.enum(["publish", "approval"]).nullable(),
      approve: z.boolean(),
      withdraw: z.boolean(),
    }),
  })
  .openapi("Post");
export type Post = z.infer<typeof PostSchema>;

export const PostListSchema = z
  .object({
    items: z.array(PostSchema),
    nextCursor: z.uuid().nullable(),
    /** What the caller may write here; empty: nothing (the group's page says what is on). */
    kinds: z.array(z.enum(PUBLIC_POST_KINDS)),
    /** What sending in means for the caller. */
    submit: z.enum(["publish", "approval"]),
  })
  .openapi("PostList");
export type PostList = z.infer<typeof PostListSchema>;

/** What somebody had in front of them: the text's revision, and each picture's. */
const seen = {
  revision: z.number().int().positive(),
  pictures: z
    .array(z.object({ id: z.uuid(), revision: z.number().int().positive() }).strict())
    .max(PUBLIC_POST_PICTURES_MAX)
    .default([]),
};
/** Needed for somebody else's post: sending it in is approving it (public_post_changed). */
export const SubmitPostSchema = z
  .object({ ...seen, revision: seen.revision.optional() })
  .strict()
  .openapi("SubmitPost");
export type SubmitPostInput = z.input<typeof SubmitPostSchema>;

export const ApprovePostSchema = z
  .object({
    ...seen,
    /**
     * Pictures with opponents or spectators in them, whom the approver knows
     * have agreed or cannot be recognised. Others of that kind stay held.
     */
    confirmedPictureIds: z.array(z.uuid()).max(PUBLIC_POST_PICTURES_MAX).default([]),
  })
  .strict()
  .openapi("ApprovePost");
export type ApprovePostInput = z.input<typeof ApprovePostSchema>;
export const ReturnPostSchema = z
  .object({ message: z.string().trim().min(1).max(500) })
  .strict()
  .openapi("ReturnPost");
export type ReturnPostInput = z.input<typeof ReturnPostSchema>;
/** What was decided about a held or reported picture, or about the reports of a post. */
export const ReviewPictureSchema = z
  .object({
    show: z.boolean(),
    /** The picture's, as it was when somebody chose to show it; needed for that. */
    revision: z.number().int().positive().optional(),
  })
  .strict()
  .refine((r) => !r.show || r.revision !== undefined, {
    path: ["revision"],
    message: "say which picture you have looked at",
  })
  .openapi("ReviewPicture");
export type ReviewPictureInput = z.input<typeof ReviewPictureSchema>;

export const PostPictureUploadSchema = z
  .object({
    post: PostSchema,
    /** Null when the file is there already. */
    upload: z
      .object({
        url: z.url(),
        headers: z.record(z.string(), z.string()),
        expiresAt: z.iso.datetime(),
      })
      .nullable(),
  })
  .openapi("PostPictureUpload");
export type PostPictureUpload = z.infer<typeof PostPictureUploadSchema>;

// --- "Här syns du" -----------------------------------------------------------------------

export const PublicAppearanceSchema = z
  .object({
    id: z.uuid(),
    /** Written about, in a picture, or the writer. */
    kind: z.enum(["mention", "picture", "author"]),
    person: PersonSummarySchema,
    club: z.object({ id: z.uuid(), name: z.string() }),
    group: z.string().nullable(),
    title: z.string(),
    publishedAt: z.iso.datetime().nullable(),
    /** Where it is shown; null: not shown to anyone now. */
    path: z.string().nullable(),
  })
  .openapi("PublicAppearance");
export type PublicAppearance = z.infer<typeof PublicAppearanceSchema>;
export const PublicAppearanceListSchema = z
  .object({
    items: z.array(PublicAppearanceSchema),
    nextCursor: z.uuid().nullable(),
    /** Teams whose public squad the person is in (removed with the consent). */
    squads: z.array(
      z.object({
        person: PersonSummarySchema,
        club: z.object({ id: z.uuid(), name: z.string() }),
        group: z.string(),
        path: z.string(),
      }),
    ),
  })
  .openapi("PublicAppearanceList");
export type PublicAppearanceList = z.infer<typeof PublicAppearanceListSchema>;
export const AppearanceParamsSchema = z.object({ appearanceId: z.uuid() });
