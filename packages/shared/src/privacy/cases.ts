// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data (P3.31, ADR 0091): what a member, a guardian
// or somebody without an account asks the club, the conversation, and the
// data protection contact's list with its deadlines. The texts and an
// outsider's address are sealed (ADR 0032); lists never carry them.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";

/** What a case is about. Later parts add kinds (breaches); clients show unknown ones as a question. */
export const PRIVACY_CASE_KINDS = [
  "question",
  "access",
  "correction",
  "erasure",
  "objection",
  "video_removal",
] as const;
export type PrivacyCaseKind = (typeof PRIVACY_CASE_KINDS)[number];

/** `waiting` for the club's answer (the deadline runs), `answered`, `closed`. */
export const PRIVACY_CASE_STATES = ["waiting", "answered", "closed"] as const;
export type PrivacyCaseState = (typeof PRIVACY_CASE_STATES)[number];

/** How a case ended; the reasons are in the conversation. */
export const PRIVACY_CASE_OUTCOMES = ["done", "partly", "refused", "withdrawn"] as const;
export type PrivacyCaseOutcome = (typeof PRIVACY_CASE_OUTCOMES)[number];

/** Who gets it: the data protection contact, or the club managers (it is about the contact). */
export const PRIVACY_CASE_ROUTES = ["contact", "managers"] as const;
export type PrivacyCaseRoute = (typeof PRIVACY_CASE_ROUTES)[number];

export const PRIVACY_CASE_TEXT_MAX = 4000;
/** Cases kept after they are closed. */
export const PRIVACY_CASE_RETENTION_MONTHS = 24;
/** A reminder this long before the last day, and again this often after it. */
export const PRIVACY_CASE_REMINDER_DAYS = 7;
/** An answered case nobody writes in closes by itself. */
export const PRIVACY_CASE_AUTO_CLOSE_DAYS = 90;
/** New questions from one person in a club in a day; and from outsiders to a club. */
export const PRIVACY_CASES_PER_PERSON_DAY = 5;
export const PRIVACY_CASES_FROM_OUTSIDE_DAY = 30;
/** Messages in one conversation. */
export const PRIVACY_CASE_MESSAGES_MAX = 200;

/** What the asker can quote: from the random end of the ID, so it counts nothing. */
export const privacyCaseReference = (id: string): string =>
  id.replaceAll("-", "").slice(-8).toUpperCase();

const text = z.string().trim().min(1).max(PRIVACY_CASE_TEXT_MAX);
const time = z.iso.datetime({ offset: true });

export const PrivacyCaseParamsSchema = z.object({ clubId: z.uuid(), caseId: z.uuid() });
export type PrivacyCaseParams = z.infer<typeof PrivacyCaseParamsSchema>;
export const PrivacyContactParamsSchema = z.object({ clubId: z.uuid(), personId: z.uuid() });

/** The authority of the club's country and how long the club has (the country pack's). */
export const PrivacyAuthoritySchema = z
  .object({
    name: z.string(),
    url: z.string(),
    address: z.string(),
    answerMonths: z.number().int(),
  })
  .openapi("PrivacyAuthority");
export type PrivacyAuthority = z.infer<typeof PrivacyAuthoritySchema>;

// --- Asking ---------------------------------------------------------------------------

export const AskPrivacyQuestionSchema = z
  .object({
    kind: z.enum(PRIVACY_CASE_KINDS),
    /** Oneself (default) or a child one may act for. */
    subjectPersonId: z.uuid().optional(),
    /** It is about the data protection contact: the club managers get it. */
    aboutContact: z.boolean().default(false),
    text,
  })
  .strict()
  .openapi("AskPrivacyQuestion");
export type AskPrivacyQuestionInput = z.input<typeof AskPrivacyQuestionSchema>;

/** The public form: no account, answers by email to the address. */
export const AskPrivacyQuestionPubliclySchema = z
  .object({
    kind: z.enum(PRIVACY_CASE_KINDS),
    email: z.email().max(254),
    aboutContact: z.boolean().default(false),
    text,
  })
  .strict()
  .openapi("AskPrivacyQuestionPublicly");
export type AskPrivacyQuestionPubliclyInput = z.input<typeof AskPrivacyQuestionPubliclySchema>;

export const PrivacyQuestionReceiptSchema = z
  .object({ reference: z.string(), dueAt: time })
  .strict()
  .openapi("PrivacyQuestionReceipt");
export type PrivacyQuestionReceipt = z.infer<typeof PrivacyQuestionReceiptSchema>;

export const PublicPrivacyFormSchema = z
  .object({ club: z.string(), authority: PrivacyAuthoritySchema })
  .strict()
  .openapi("PublicPrivacyForm");
export type PublicPrivacyForm = z.infer<typeof PublicPrivacyFormSchema>;

export const WritePrivacyMessageSchema = z.object({ text }).strict().openapi("WritePrivacyMessage");
export type WritePrivacyMessageInput = z.input<typeof WritePrivacyMessageSchema>;

/** The asker's own view. */
export const MyPrivacyCaseSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    club: z.object({ id: z.uuid(), name: z.string() }),
    kind: z.enum(PRIVACY_CASE_KINDS),
    state: z.enum(PRIVACY_CASE_STATES),
    outcome: z.enum(PRIVACY_CASE_OUTCOMES).nullable(),
    handledBy: z.enum(PRIVACY_CASE_ROUTES),
    /** The child it is about; null: oneself. */
    subject: PersonSummarySchema.nullable(),
    askedAt: time,
    dueAt: time,
    /** When somebody at the club first opened it. */
    openedAt: time.nullable(),
    closedAt: time.nullable(),
  })
  .openapi("MyPrivacyCase");
export type MyPrivacyCase = z.infer<typeof MyPrivacyCaseSchema>;
export const MyPrivacyCasePageSchema = z
  .object({ items: z.array(MyPrivacyCaseSchema), nextCursor: z.uuid().nullable() })
  .openapi("MyPrivacyCasePage");
export type MyPrivacyCasePage = z.infer<typeof MyPrivacyCasePageSchema>;

export const PrivacyMessageSchema = z
  .object({
    id: z.uuid(),
    from: z.enum(["asker", "club"]),
    text: z.string(),
    /** Who wrote it, where the reader may know: an answer can show the role only. */
    author: PersonSummarySchema.nullable(),
    createdAt: time,
    /** An answer to an address without an account: whether the email has gone; null otherwise. */
    emailed: z.boolean().nullable(),
  })
  .openapi("PrivacyMessage");
export type PrivacyMessage = z.infer<typeof PrivacyMessageSchema>;
/** Newest first; `nextCursor` leads to earlier messages. */
export const PrivacyMessagePageSchema = z
  .object({ items: z.array(PrivacyMessageSchema), nextCursor: z.uuid().nullable() })
  .openapi("PrivacyMessagePage");
export type PrivacyMessagePage = z.infer<typeof PrivacyMessagePageSchema>;

// --- The contact's list ---------------------------------------------------------------

/**
 * Who asked, or whom it is about: a member by name, somebody without an
 * account, or `hidden` ("a member"): a protected person until the reader has
 * opened the case (ADR 0022), or somebody whose data is erased.
 */
export const PrivacyCasePersonSchema = z
  .object({
    kind: z.enum(["person", "outsider", "hidden"]),
    person: PersonSummarySchema.nullable(),
  })
  .openapi("PrivacyCasePerson");
export type PrivacyCasePerson = z.infer<typeof PrivacyCasePersonSchema>;

export const PrivacyCaseSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    kind: z.enum(PRIVACY_CASE_KINDS),
    state: z.enum(PRIVACY_CASE_STATES),
    outcome: z.enum(PRIVACY_CASE_OUTCOMES).nullable(),
    handledBy: z.enum(PRIVACY_CASE_ROUTES),
    asker: PrivacyCasePersonSchema,
    /** Whom it is about when somebody else asked (a child); null: the asker. */
    subject: PrivacyCasePersonSchema.nullable(),
    askedAt: time,
    dueAt: time,
    late: z.boolean(),
    /** The reader has opened it; its conversation is closed to them before that. */
    opened: z.boolean(),
    closedAt: time.nullable(),
  })
  .openapi("PrivacyCase");
export type PrivacyCase = z.infer<typeof PrivacyCaseSchema>;

export const PrivacyCasesQuerySchema = z.object({
  state: z.enum(PRIVACY_CASE_STATES).default("waiting"),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PrivacyCasesQuery = z.infer<typeof PrivacyCasesQuerySchema>;
export const PrivacyCasePageSchema = z
  .object({ items: z.array(PrivacyCaseSchema), nextCursor: z.uuid().nullable() })
  .openapi("PrivacyCasePage");
export type PrivacyCasePage = z.infer<typeof PrivacyCasePageSchema>;

export const PrivacyCaseDetailSchema = PrivacyCaseSchema.extend({
  /** Where answers to somebody without an account go; null before it is opened. */
  email: z.string().nullable(),
  /** A child with a login of their own asks (their guardians do not see it). */
  askedByChild: z.boolean(),
  /** A guardian asked about a child: whether they still may act for them. */
  guardianMayAct: z.boolean().nullable(),
  /** It can be passed to the club managers (it turned out to be about the contact). */
  canSendToManagers: z.boolean(),
}).openapi("PrivacyCaseDetail");
export type PrivacyCaseDetail = z.infer<typeof PrivacyCaseDetailSchema>;

export const AnswerPrivacyCaseSchema = z
  .object({
    text,
    /** Show one's name to a member; the role is shown otherwise, and always to outsiders. */
    showName: z.boolean().default(false),
    /** Close it with the answer. */
    outcome: z.enum(PRIVACY_CASE_OUTCOMES).optional(),
  })
  .strict()
  .openapi("AnswerPrivacyCase");
export type AnswerPrivacyCaseInput = z.input<typeof AnswerPrivacyCaseSchema>;

export const ClosePrivacyCaseSchema = z
  .object({ outcome: z.enum(PRIVACY_CASE_OUTCOMES) })
  .strict()
  .openapi("ClosePrivacyCase");
export type ClosePrivacyCaseInput = z.input<typeof ClosePrivacyCaseSchema>;

export const OFFICER_CONFLICT_KEYS = ["manager", "chair", "treasurer"] as const;
export type OfficerConflict = (typeof OFFICER_CONFLICT_KEYS)[number];

/** Who has the role in the club; at most this many are listed. */
export const PRIVACY_CONTACTS_MAX = 20;
export const PrivacyContactSchema = z
  .object({
    /** Null: somebody the reader may not see (protected identity). */
    person: PersonSummarySchema.nullable(),
    /** Appointed data protection officer, with the duties that follow. */
    officer: z.boolean(),
    /** Other tasks in the club whose decisions they would review themselves. */
    conflicts: z.array(z.enum(OFFICER_CONFLICT_KEYS)),
  })
  .openapi("PrivacyContact");
export type PrivacyContact = z.infer<typeof PrivacyContactSchema>;
export const SetPrivacyOfficerSchema = z
  .object({ officer: z.boolean() })
  .strict()
  .openapi("SetPrivacyOfficer");
export type SetPrivacyOfficerInput = z.input<typeof SetPrivacyOfficerSchema>;

export const PrivacyOverviewSchema = z
  .object({
    contacts: z.array(PrivacyContactSchema),
    /** The reader may choose who has the role and whether they are the officer. */
    canChoose: z.boolean(),
    /** Cases of the reader's that wait for an answer, and those past their last day. */
    waiting: z.number().int(),
    late: z.number().int(),
    /** For the club managers: how many in the whole club are late; null for others. */
    clubLate: z.number().int().nullable(),
    authority: PrivacyAuthoritySchema,
    /** The public form's path while the club's page is open to everyone; null otherwise. */
    publicForm: z.string().nullable(),
  })
  .openapi("PrivacyOverview");
export type PrivacyOverview = z.infer<typeof PrivacyOverviewSchema>;
