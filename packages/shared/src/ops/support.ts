// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D, ADR 0084, part D): a club writes to the
// support and may give access for some hours. What an operator reads of the
// club then is only the four views at the end of this file.
import { SUSPENSION_REASONS } from "../domain/administrators.ts";
import { MEMBERSHIP_TYPES } from "../domain/core.ts";
import { REGISTER_STATUSES } from "../domain/members.ts";
import { z } from "../zod.ts";
import { operatorNoteFields } from "./note.ts";

/** `open` waits for the support, `waiting` for the club. */
export const SUPPORT_CASE_STATUSES = ["open", "waiting", "closed"] as const;
export type SupportCaseStatus = (typeof SUPPORT_CASE_STATUSES)[number];

/** How long a club can give access. */
export const SUPPORT_ACCESS_HOURS = [1, 24, 72] as const;
export type SupportAccessHours = (typeof SUPPORT_ACCESS_HOURS)[number];

/** What access opens; each opening is in the club's log (`support.access.<view>_read`). */
export const SUPPORT_VIEWS = ["settings", "groups", "roles", "members"] as const;
export type SupportView = (typeof SUPPORT_VIEWS)[number];

export const SUPPORT_SUBJECT_MAX = 120;
export const SUPPORT_BODY_MAX = 5000;
/** A club has at most this many cases that are not closed. */
export const SUPPORT_OPEN_CASES_MAX = 20;
/** A case has at most this many messages (and notes): then a new case. */
export const SUPPORT_CASE_MESSAGES_MAX = 200;
/** A case that has waited for the club this many days is closed. */
export const SUPPORT_CASE_WAITING_DAYS = 30;
/** Cases with everything in them are deleted this many months after they were closed. */
export const SUPPORT_CASE_RETENTION_MONTHS = 24;

/** The parts of the web that a case can be about. */
const PAGE_ROOTS: ReadonlySet<string> = new Set([
  "activities",
  "activity-series",
  "booking-requests",
  "clubs",
  "events",
  "groups",
  "help",
  "me",
  "public-posts",
  "schedule",
]);
const PAGE_SEGMENT = /^[a-z]+(-[a-z]+){0,4}$/;

/**
 * The address of a page for a support case: which kind of page it was, never
 * which person, group or token it was about. Everything that is not a plain
 * word of the app's own addresses becomes `:id`; queries go, and an address
 * outside the known parts gives null.
 */
export function supportPagePath(address: string | null | undefined): string | null {
  const path = address?.split(/[?#]/)[0] ?? "";
  if (path === "/") return "/";
  if (!path.startsWith("/")) return null;
  const [root = "", ...rest] = path.slice(1).split("/").filter(Boolean);
  if (!PAGE_ROOTS.has(root)) return null;
  const safe = rest.slice(0, 8).map((s) => (s.length <= 40 && PAGE_SEGMENT.test(s) ? s : ":id"));
  return `/${[root, ...safe].join("/")}`.slice(0, 200).replace(/\/$/, "");
}

const body = z.string().trim().min(1).max(SUPPORT_BODY_MAX);
const hours = z
  .number()
  .int()
  .refine((h): h is SupportAccessHours => (SUPPORT_ACCESS_HOURS as readonly number[]).includes(h))
  .openapi({ enum: [...SUPPORT_ACCESS_HOURS] });

// --- The club ---------------------------------------------------------------------------

export const CreateSupportCaseSchema = z
  .object({
    subject: z.string().trim().min(3).max(SUPPORT_SUBJECT_MAX),
    body,
    /** The page it is about; kept without IDs (supportPagePath). */
    page: z.string().max(2000).optional(),
  })
  .strict()
  .openapi("CreateSupportCase");
export type CreateSupportCaseInput = z.infer<typeof CreateSupportCaseSchema>;

export const SupportMessageInputSchema = z.object({ body }).strict().openapi("SupportMessageInput");
export type SupportMessageInput = z.infer<typeof SupportMessageInputSchema>;

export const SupportAccessInputSchema = z.object({ hours }).strict().openapi("SupportAccessInput");
export type SupportAccessInput = z.infer<typeof SupportAccessInputSchema>;

export const SupportCaseParamsSchema = z.object({ clubId: z.uuid(), caseId: z.uuid() });

const caseSummary = {
  id: z.uuid(),
  /** Null once its writer's account is deleted. */
  subject: z.string().nullable(),
  status: z.enum(SUPPORT_CASE_STATUSES),
  createdAt: z.iso.datetime(),
  /** Since when it waits for whoever it waits for, or is closed. */
  statusSince: z.iso.datetime(),
};
/** Access is open until then; null without. */
const accessUntil = z.iso.datetime().nullable();

export const SupportCasePageSchema = z
  .object({
    items: z.array(z.object({ ...caseSummary, accessUntil })),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("SupportCasePage");
export type SupportCasePage = z.infer<typeof SupportCasePageSchema>;

const message = z.object({
  id: z.uuid(),
  fromSupport: z.boolean(),
  /** Null once its writer's account is deleted. */
  body: z.string().nullable(),
  at: z.iso.datetime(),
});

const caseDetails = {
  ...caseSummary,
  accessUntil,
  /** The kind of page it is about, without IDs. */
  page: z.string().nullable(),
  version: z.string(),
  /** What the support calls the one who handles it; null before somebody does. */
  handler: z.string().nullable(),
  messages: z.array(message),
};

export const SupportCaseSchema = z
  .object({
    ...caseDetails,
    /** What the support has opened with the club's access, newest first (at most 50). */
    reads: z.array(
      z.object({ view: z.enum(SUPPORT_VIEWS), at: z.iso.datetime(), by: z.string().nullable() }),
    ),
  })
  .openapi("SupportCase");
export type SupportCase = z.infer<typeof SupportCaseSchema>;

// --- The operators ------------------------------------------------------------------------

export const OpsSupportCasesQuerySchema = z.object({
  closed: z.enum(["1"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type OpsSupportCasesQuery = z.infer<typeof OpsSupportCasesQuerySchema>;

export const OpsSupportCaseParamsSchema = z.object({ caseId: z.uuid() });

const opsSummary = {
  ...caseSummary,
  clubId: z.uuid(),
  clubName: z.string(),
  handler: z.string().nullable(),
  /** The caller handles it. */
  mine: z.boolean(),
};

export const OpsSupportCasePageSchema = z
  .object({ items: z.array(z.object(opsSummary)), nextCursor: z.uuid().nullable() })
  .openapi("OpsSupportCasePage");
export type OpsSupportCasePage = z.infer<typeof OpsSupportCasePageSchema>;

export const OpsSupportCaseSchema = z
  .object({
    ...caseDetails,
    ...opsSummary,
    /** Only operators see these. */
    notes: z.array(
      z.object({
        id: z.uuid(),
        by: z.string().nullable(),
        body: z.string().nullable(),
        at: z.iso.datetime(),
      }),
    ),
  })
  .openapi("OpsSupportCase");
export type OpsSupportCase = z.infer<typeof OpsSupportCaseSchema>;

export const OpsSupportReplySchema = z
  .object({ body, ...operatorNoteFields })
  .strict()
  .openapi("OpsSupportReply");
export type OpsSupportReplyInput = z.infer<typeof OpsSupportReplySchema>;

// --- What access opens --------------------------------------------------------------------

/** The club's settings: no address, telephone, organisation number or bank details. */
export const SupportSettingsViewSchema = z
  .object({
    name: z.string(),
    country: z.string(),
    locale: z.string(),
    timeZone: z.string(),
    status: z.string(),
    accessState: z.string(),
    joinPolicy: z.string(),
  })
  .openapi("SupportSettingsView");
export type SupportSettingsView = z.infer<typeof SupportSettingsViewSchema>;

export const SupportGroupsViewSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        kind: z.string(),
        parentId: z.uuid().nullable(),
        archived: z.boolean(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("SupportGroupsView");
export type SupportGroupsView = z.infer<typeof SupportGroupsViewSchema>;

export const SupportRolesViewSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        /** The club's own names of it, or null: a built-in role (`key`). */
        names: z.record(z.string(), z.string()).nullable(),
        key: z.string().nullable(),
        holders: z.number().int(),
        scope: z.string(),
        permissions: z.array(z.string()),
      }),
    ),
  })
  .openapi("SupportRolesView");
export type SupportRolesView = z.infer<typeof SupportRolesViewSchema>;

/**
 * The register as the support sees it: no address, telephone, email, birth
 * date or picture. People with a protected identity are not in it, and
 * nothing says how many they are.
 */
export const SupportMembersViewSchema = z
  .object({
    items: z.array(
      z.object({
        name: z.string(),
        memberNumber: z.number().int(),
        status: z.enum(REGISTER_STATUSES),
        membershipType: z.enum(MEMBERSHIP_TYPES),
        groups: z.array(z.string()),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("SupportMembersView");
export type SupportMembersView = z.infer<typeof SupportMembersViewSchema>;

export const SupportViewQuerySchema = z.object({ cursor: z.uuid().optional() });

// --- Suspensions of an administrator ------------------------------------------------------

/** Waits for a second person, in a club with two administrators or fewer. Never who it is about. */
export const OpsSuspensionListSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        clubId: z.uuid(),
        clubName: z.string(),
        reason: z.enum(SUSPENSION_REASONS),
        /** Every role in the club ends, not only the administrator's. */
        demote: z.boolean(),
        requestedAt: z.iso.datetime(),
        expiresAt: z.iso.datetime(),
      }),
    ),
  })
  .openapi("OpsSuspensionList");
export type OpsSuspensionList = z.infer<typeof OpsSuspensionListSchema>;

export const OpsSuspensionParamsSchema = z.object({ clubId: z.uuid(), suspensionId: z.uuid() });
