// SPDX-License-Identifier: AGPL-3.0-only
// Messages from the operators to the clubs (P3.26 part C, ADR 0084 decision
// 7). An operator sees how many people and clubs, and the clubs' names; never
// a member's or a manager's name or address.
import { z } from "../zod.ts";
import { OperatorReasonSchema } from "./note.ts";

/** `security` reaches every manager whatever their settings, and asks for a confirmation. */
export const PLATFORM_MESSAGE_KINDS = ["security", "operations", "news"] as const;
export type PlatformMessageKind = (typeof PLATFORM_MESSAGE_KINDS)[number];

export const PLATFORM_MESSAGE_AUDIENCES = ["managers", "members"] as const;
export type PlatformMessageAudience = (typeof PLATFORM_MESSAGE_AUDIENCES)[number];

export const PLATFORM_MESSAGE_STATUSES = ["draft", "awaiting_approval", "sending", "sent"] as const;
export type PlatformMessageStatus = (typeof PLATFORM_MESSAGE_STATUSES)[number];

export const PLATFORM_MESSAGE_LOCALES = ["sv", "en", "nb"] as const;
export type PlatformMessageLocale = (typeof PLATFORM_MESSAGE_LOCALES)[number];

export const PLATFORM_MESSAGE_TITLE_MAX = 120;
export const PLATFORM_MESSAGE_BODY_MAX = 10_000;
/** Chosen clubs at most; more than this is every club. */
export const PLATFORM_MESSAGE_CLUBS_MAX = 200;
/** A security message is reminded of once, after this many hours without a confirmation. */
export const PLATFORM_MESSAGE_REMIND_HOURS = 24;
/** Clubs that have not confirmed are on the console's first page for this many days. */
export const PLATFORM_MESSAGE_FOLLOW_UP_DAYS = 30;
/** Messages with their receipts are deleted this many months after they were sent. */
export const PLATFORM_MESSAGE_RETENTION_MONTHS = 24;

const TextSchema = z
  .object({
    title: z.string().trim().min(1).max(PLATFORM_MESSAGE_TITLE_MAX),
    /** Markdown, as announcements. */
    body: z.string().trim().min(1).max(PLATFORM_MESSAGE_BODY_MAX),
  })
  .strict();
export type PlatformMessageText = z.infer<typeof TextSchema>;

export const PlatformMessageTextsSchema = z
  .object({ sv: TextSchema.optional(), en: TextSchema.optional(), nb: TextSchema.optional() })
  .strict()
  .refine((t) => t.sv ?? t.en ?? t.nb, { message: "text_required" });
export type PlatformMessageTexts = z.infer<typeof PlatformMessageTextsSchema>;

/** The text for a reader of `wanted` (a list, the best first), else the first that is written. */
export function platformMessageText(
  texts: PlatformMessageTexts,
  ...wanted: (string | null | undefined)[]
): PlatformMessageText & { locale: PlatformMessageLocale } {
  for (const tag of [...wanted, "en", "sv", "nb"]) {
    const locale = PLATFORM_MESSAGE_LOCALES.find((l) => l === tag?.split("-")[0]?.toLowerCase());
    const text = locale && texts[locale];
    if (text) return { ...text, locale };
  }
  throw new Error("a platform message has no text");
}

export const PlatformMessageInputSchema = z
  .object({
    kind: z.enum(PLATFORM_MESSAGE_KINDS),
    audience: z.enum(PLATFORM_MESSAGE_AUDIENCES),
    allClubs: z.boolean(),
    texts: PlatformMessageTextsSchema,
  })
  .strict()
  .refine((m) => m.audience !== "members" || m.kind === "news", {
    path: ["audience"],
    message: "members_news_only",
  })
  .openapi("PlatformMessageInput");
export type PlatformMessageInput = z.infer<typeof PlatformMessageInputSchema>;

export const PlatformMessageClubsSchema = z
  .object({ clubIds: z.array(z.uuid()).max(PLATFORM_MESSAGE_CLUBS_MAX) })
  .strict()
  .openapi("PlatformMessageClubs");
export type PlatformMessageClubsInput = z.infer<typeof PlatformMessageClubsSchema>;

/** What was on the screen when the operator pressed the button; refused if it has changed. */
const confirmation = {
  version: z.number().int().positive(),
  clubs: z.number().int().nonnegative(),
  people: z.number().int().nonnegative(),
};
export const SendPlatformMessageSchema = z
  .object({
    ...confirmation,
    /** Required for a message to every member: it is about something that concerns them. */
    concernsMembers: z.boolean().default(false),
    reason: OperatorReasonSchema,
  })
  .strict()
  .openapi("SendPlatformMessage");
export type SendPlatformMessageInput = z.infer<typeof SendPlatformMessageSchema>;

export const PlatformMessageParamsSchema = z.object({ messageId: z.uuid() });

export const OpsMessageClubSchema = z.object({ id: z.uuid(), name: z.string() });

const summary = {
  id: z.uuid(),
  kind: z.enum(PLATFORM_MESSAGE_KINDS),
  audience: z.enum(PLATFORM_MESSAGE_AUDIENCES),
  allClubs: z.boolean(),
  status: z.enum(PLATFORM_MESSAGE_STATUSES),
  createdAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
  /** How far it has come. People are counted once per club. */
  results: z.object({
    clubs: z.number().int(),
    people: z.number().int(),
    read: z.number().int(),
    confirmedClubs: z.number().int(),
  }),
};

export const PlatformMessagePageSchema = z
  .object({
    items: z.array(
      z.object({
        ...summary,
        titles: z.object({
          sv: z.string().optional(),
          en: z.string().optional(),
          nb: z.string().optional(),
        }),
      }),
    ),
    nextCursor: z.uuid().nullable(),
    /** When the clubs' contact list was last written to the vault; null: never. */
    contactListAt: z.iso.datetime().nullable(),
  })
  .openapi("PlatformMessagePage");
export type PlatformMessagePage = z.infer<typeof PlatformMessagePageSchema>;

export const PlatformMessageSchema = z
  .object({
    ...summary,
    version: z.number().int(),
    texts: PlatformMessageTextsSchema,
    /** Who gets it, counted after the last change; null while it is being counted. */
    counted: z
      .object({
        clubs: z.number().int(),
        /** Each person once, also when they manage several clubs. */
        people: z.number().int(),
        /** The languages these people read. */
        locales: z.array(z.enum(PLATFORM_MESSAGE_LOCALES)),
      })
      .nullable(),
    /** Languages someone in the audience reads and that have no text. */
    missingLocales: z.array(z.enum(PLATFORM_MESSAGE_LOCALES)),
    /** The chosen clubs before it is sent; empty for every club. */
    chosenClubs: z.array(OpsMessageClubSchema),
    /** Another operator must approve it first. */
    needsApproval: z.boolean(),
    /** Waits for an approval that the caller may give. */
    mayApprove: z.boolean(),
    /** What the operators call who did what. */
    createdBy: z.string().nullable(),
    sentBy: z.string().nullable(),
    approvedBy: z.string().nullable(),
  })
  .openapi("PlatformMessage");
export type PlatformMessage = z.infer<typeof PlatformMessageSchema>;

export const OpsMessageClubsQuerySchema = z.object({ q: z.string().trim().min(2).max(80) });
export const OpsMessageClubListSchema = z
  .object({ items: z.array(OpsMessageClubSchema) })
  .openapi("OpsMessageClubList");
export type OpsMessageClubList = z.infer<typeof OpsMessageClubListSchema>;

/** The clubs to call: no manager has confirmed. */
export const UnconfirmedClubsSchema = z
  .object({
    items: z.array(
      OpsMessageClubSchema.extend({
        sentAt: z.iso.datetime(),
        /** Managers it went to; 0: the club has nobody. */
        recipients: z.number().int(),
        read: z.number().int(),
        remindedAt: z.iso.datetime().nullable(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("UnconfirmedClubs");
export type UnconfirmedClubs = z.infer<typeof UnconfirmedClubsSchema>;

// --- The reader -------------------------------------------------------------------------

export const MyPlatformMessageQuerySchema = z.object({ locale: z.string().max(35).optional() });

export const MyPlatformMessageSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(PLATFORM_MESSAGE_KINDS),
    title: z.string(),
    body: z.string(),
    /** The language of the text. */
    locale: z.enum(PLATFORM_MESSAGE_LOCALES),
    sentAt: z.iso.datetime(),
    /** The reader is asked to confirm that they have read it. */
    needsConfirmation: z.boolean(),
    confirmedAt: z.iso.datetime().nullable(),
  })
  .openapi("MyPlatformMessage");
export type MyPlatformMessage = z.infer<typeof MyPlatformMessageSchema>;
