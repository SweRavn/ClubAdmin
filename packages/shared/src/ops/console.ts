// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26 part B, ADR 0084): what each kind of operator
// may do, and the shapes of the console's pages. Nothing here holds a
// member's name, address or birth date.
import { AppletSummarySchema } from "../domain/automations.ts";
import { CLUB_ACCESS_STATES } from "../entitlements.ts";
import type { Permission } from "../permissions.ts";
import { z } from "../zod.ts";
import { operatorNoteFields, OperatorReasonSchema } from "./note.ts";

/** What an operator may do (`platform_operator_capabilities`). A volunteer holds `support` only. */
export const OPERATOR_CAPABILITIES = [
  "support",
  "clubs",
  "billing",
  "messages",
  "maintenance",
  "operators",
] as const;
export type OperatorCapability = (typeof OPERATOR_CAPABILITIES)[number];

/**
 * The capability behind each permission an operator has. The policies are made
 * from this list, and the matrix test walks it. Permissions that clubs also
 * hold (a club's own subscription and invoices) are here for the operator's part.
 */
export const OPERATOR_PERMISSIONS = {
  "club.access_state.update": "clubs",
  "club.creation.decide": "clubs",
  "club.managers.reassign": "clubs",
  "club.administrators.extend_grace": "clubs",
  "club_types.read": "clubs",
  "club_types.manage": "clubs",
  "ops.clubs.read": "clubs",
  "ops.clubs.manage": "clubs",
  "ops.sessions.end": "clubs",
  "billing.plans.read": "billing",
  "billing.plans.manage": "billing",
  "billing.subscription.read": "billing",
  "billing.subscription.manage": "billing",
  "billing.subscriptions.list": "billing",
  "billing.invoices.read": "billing",
  "billing.invoices.list": "billing",
  "billing.invoices.manage": "billing",
  "ops.backup.read": "maintenance",
  "ops.jobs.read": "maintenance",
  "ops.jobs.manage": "maintenance",
  "ops.database.read": "maintenance",
  "ops.plugins.manage": "maintenance",
  "ops.applets.review": "maintenance",
  "ops.shared_content.review": "maintenance",
  "ops.sources.manage": "maintenance",
  "ops.anti_abuse.manage": "maintenance",
  "ops.hosting.manage": "maintenance",
  "ops.operators.read": "operators",
  "ops.operators.manage": "operators",
  "ops.messages.read": "messages",
  "ops.messages.send": "messages",
  "ops.test_users.manage": "operators",
  "ops.support.read": "support",
  "ops.support.handle": "support",
  "ops.suspensions.confirm": "clubs",
} as const satisfies Partial<Record<Permission, OperatorCapability>>;
export type OperatorPermission = keyof typeof OPERATOR_PERMISSIONS;

export const isOperatorPermission = (permission: Permission): permission is OperatorPermission =>
  permission in OPERATOR_PERMISSIONS;

const capability = z.enum(OPERATOR_CAPABILITIES);

/**
 * An operator's invitation to become manager of a club that still has one
 * opens only after this many whole days, so that the club can say no.
 */
export const OPERATOR_INVITATION_WAIT_DAYS = 7;

// --- The first page ---------------------------------------------------------------------

/** What is wrong or waits for someone; each leads to a page that does something about it. */
export const OPS_ISSUES = [
  "creation_requests",
  "applet_reviews",
  "shared_content_reports",
  "clubs_without_manager",
  "operator_invitations",
  "jobs_failed",
  "emails_failed",
  "jobs_late",
  "backup",
  "vacuum",
  "statements",
  "disk",
  "status_old",
  "invoices_overdue",
  "payments_failed",
  "messages_to_approve",
  "messages_unconfirmed",
  "support_cases",
  "suspensions_to_confirm",
] as const;
export type OpsIssue = (typeof OPS_ISSUES)[number];

export const OpsOverviewSchema = z
  .object({
    capabilities: z.array(capability),
    billingEnabled: z.boolean(),
    /** Waits for a decision, or is wrong; empty when all is well. */
    issues: z.array(
      z.object({
        issue: z.enum(OPS_ISSUES),
        kind: z.enum(["decision", "problem"]),
        count: z.number().int().nullable(),
      }),
    ),
    /** What was looked at and is fine, for one line together. */
    fine: z.array(z.enum(OPS_ISSUES)),
    system: z.object({ version: z.string(), updatedAt: z.iso.datetime().nullable() }),
  })
  .openapi("OpsOverview");
export type OpsOverview = z.infer<typeof OpsOverviewSchema>;

// --- Clubs ------------------------------------------------------------------------------

export const OpsClubsQuerySchema = z.object({
  /** Part of the club's name. */
  q: z.string().trim().max(80).optional(),
  accessState: z.enum(CLUB_ACCESS_STATES).optional(),
  /** Only clubs without a manager, as counted last night. */
  noManager: z.enum(["1"]).optional(),
  /** Only clubs with an open invitation from an operator. */
  invited: z.enum(["1"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type OpsClubsQuery = z.infer<typeof OpsClubsQuerySchema>;

const clubNumbers = z
  .object({
    measuredAt: z.iso.datetime(),
    members: z.number().int(),
    managers: z.number().int(),
    storageBytes: z.number(),
  })
  .nullable();

export const OpsClubListItemSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    country: z.string(),
    accessState: z.string(),
    createdAt: z.iso.datetime(),
    /** Counted last night; null for a club made since. */
    numbers: clubNumbers,
  })
  .openapi("OpsClubListItem");
export type OpsClubListItem = z.infer<typeof OpsClubListItemSchema>;

export const OpsClubPageSchema = z
  .object({ items: z.array(OpsClubListItemSchema), nextCursor: z.uuid().nullable() })
  .openapi("OpsClubPage");
export type OpsClubPage = z.infer<typeof OpsClubPageSchema>;

export const OperatorActionSchema = z
  .object({
    id: z.uuid(),
    action: z.string(),
    at: z.iso.datetime(),
    /** What the operators call the one who did it; null without a label. */
    operator: z.string().nullable(),
    reason: z.string().nullable(),
    /** What the club's managers read about it. */
    explanation: z.string().nullable(),
  })
  .openapi("OperatorAction");
export type OperatorAction = z.infer<typeof OperatorActionSchema>;

export const OperatorActionPageSchema = z
  .object({
    items: z.array(
      OperatorActionSchema.extend({
        /** The club's name is on its page, for those who may open it. */
        clubId: z.uuid().nullable(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("OperatorActionPage");
export type OperatorActionPage = z.infer<typeof OperatorActionPageSchema>;

export const OpsClubSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    country: z.string(),
    createdAt: z.iso.datetime(),
    accessState: z.string(),
    accessStateSource: z.string().nullable(),
    /** Now, not last night: the actions depend on it. */
    managers: z.number().int(),
    numbers: clubNumbers,
    /** The time a club with fewer than two administrators has left. */
    grace: z.object({ until: z.iso.datetime(), extended: z.boolean() }).nullable(),
    /** Invitations to become manager that nobody has answered; never to whom. */
    managerInvitations: z.array(
      z.object({
        id: z.uuid(),
        createdAt: z.iso.datetime(),
        expiresAt: z.iso.datetime(),
        byOperator: z.boolean(),
        /** An operator's: the first day it can be accepted, while the club has a manager. */
        acceptableFrom: z.iso.date().nullable(),
        /** Somebody who manages the club has opened the app since; never who or when. */
        managerActive: z.boolean(),
      }),
    ),
    failedJobs: z.number().int(),
    /** Security messages that no manager of the club has confirmed. */
    unconfirmedMessages: z.number().int(),
    /** Support cases that are not closed; what they say is for operators with `support`. */
    supportCases: z.number().int(),
    /** Suspensions of an administrator that wait for an operator. */
    suspensionsToConfirm: z.number().int(),
    actions: z.array(OperatorActionSchema),
  })
  .openapi("OpsClub");
export type OpsClub = z.infer<typeof OpsClubSchema>;

export const InviteManagerSchema = z
  .object({
    /** From the board's written request. */
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    ...operatorNoteFields,
  })
  .strict()
  .openapi("OpsInviteManager");
export type InviteManagerInput = z.infer<typeof InviteManagerSchema>;

export const OperatorReasonBodySchema = z
  .object({ reason: OperatorReasonSchema })
  .strict()
  .openapi("OperatorReason");
export type OperatorReasonBody = z.infer<typeof OperatorReasonBodySchema>;

/** An action on a club that needs nothing but the two texts. */
export const OperatorNoteBodySchema = z.object(operatorNoteFields).strict().openapi("OperatorNote");

export const OpsClubInvitationParamsSchema = z.object({
  clubId: z.uuid(),
  invitationId: z.uuid(),
});

export const EndSessionsSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    reason: OperatorReasonSchema,
  })
  .strict()
  .openapi("OpsEndSessions");
export type EndSessionsInput = z.infer<typeof EndSessionsSchema>;

// --- Jobs -------------------------------------------------------------------------------

/** Why something failed, in a word: the error's own text may hold an address or a value. */
export const FAILURE_CAUSES = [
  "mail",
  "virus_scan",
  "storage",
  "connection",
  "input",
  "database",
  "settings",
  "other",
  "unknown",
] as const;
export type FailureCause = (typeof FAILURE_CAUSES)[number];

const failedGroupKey = {
  task: z.string().min(1).max(128),
  /** The domain event an `outbox:dispatch` job was to deliver. */
  event: z.string().max(100).nullable(),
  cause: z.enum(FAILURE_CAUSES),
};

export const OpsJobsSchema = z
  .object({
    scheduled: z.array(
      z.object({
        task: z.string(),
        schedule: z.string(),
        lastRunAt: z.iso.datetime().nullable(),
        ok: z.boolean().nullable(),
        durationMs: z.number().int().nullable(),
        failures: z.number().int(),
        late: z.boolean(),
      }),
    ),
    failed: z.array(
      z.object({
        ...failedGroupKey,
        count: z.number().int(),
        clubs: z.number().int(),
        firstAt: z.iso.datetime(),
        lastAt: z.iso.datetime(),
      }),
    ),
    /** Emails and pushes given up on in the last week, by the provider's code. */
    messages: z.array(
      z.object({
        channel: z.enum(["email", "push"]),
        code: z.string(),
        count: z.number().int(),
        lastAt: z.iso.datetime(),
      }),
    ),
  })
  .openapi("OpsJobs");
export type OpsJobs = z.infer<typeof OpsJobsSchema>;

export const FailedJobsActionSchema = z
  .object({ ...failedGroupKey, reason: OperatorReasonSchema })
  .strict()
  .openapi("OpsFailedJobsAction");
export type FailedJobsAction = z.infer<typeof FailedJobsActionSchema>;

export const RetryMessagesSchema = z
  .object({
    channel: z.enum(["email", "push"]),
    code: z.string().max(200),
    reason: OperatorReasonSchema,
  })
  .strict()
  .openapi("OpsRetryMessages");
export type RetryMessagesInput = z.infer<typeof RetryMessagesSchema>;

export const OpsCountSchema = z.object({ count: z.number().int() }).openapi("OpsCount");

// --- Applets ----------------------------------------------------------------------------

export const OpsAppletsSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        key: z.string(),
        name: AppletSummarySchema.shape.name,
        /** Null for an official applet. */
        publisherName: z.string().nullable(),
        blocked: z.boolean(),
        /** Counted last night; null for an applet nobody had then. */
        numbers: z
          .object({
            clubs: z.number().int(),
            paused: z.number().int(),
            /** The last seven days. */
            runs: z.number().int(),
            failed: z.number().int(),
          })
          .nullable(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("OpsApplets");
export type OpsApplets = z.infer<typeof OpsAppletsSchema>;

// --- The database report ----------------------------------------------------------------

export const OpsDatabaseReportQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
});

export const OpsDatabaseReportSchema = z
  .object({
    status: z
      .object({
        measuredAt: z.iso.datetime(),
        databaseBytes: z.number(),
        vacuumBacklog: z.number(),
        transactionIdAge: z.number(),
        diskFreeBytes: z.number().nullable(),
        diskTotalBytes: z.number().nullable(),
      })
      .nullable(),
    period: z.object({ from: z.string(), to: z.string(), days: z.number().int() }).nullable(),
    statements: z.array(
      z.object({
        queryId: z.string(),
        role: z.string().nullable(),
        /** Without values (`$1`); null when PostgreSQL no longer had it. */
        text: z.string().nullable(),
        calls: z.number(),
        totalMs: z.number(),
        pages: z.number(),
        share: z.number(),
        slowerDays: z.number().int(),
        morePagesDays: z.number().int(),
      }),
    ),
    unusedSince: z.string().nullable(),
    unusedIndexes: z.array(
      z.object({ name: z.string(), table: z.string(), sizeBytes: z.number() }),
    ),
    tables: z.array(
      z.object({
        name: z.string(),
        scans: z.number(),
        rowsRead: z.number(),
        liveRows: z.number(),
        sizeBytes: z.number(),
      }),
    ),
  })
  .openapi("OpsDatabaseReport");
export type OpsDatabaseReport = z.infer<typeof OpsDatabaseReportSchema>;

// --- Operators --------------------------------------------------------------------------

export const OperatorSchema = z
  .object({
    id: z.uuid(),
    label: z.string().nullable(),
    /** The caller themselves. */
    me: z.boolean(),
    volunteer: z.boolean(),
    agreementSignedOn: z.iso.date().nullable(),
    since: z.iso.datetime(),
    capabilities: z.array(capability),
  })
  .openapi("Operator");
export type Operator = z.infer<typeof OperatorSchema>;

export const OperatorListSchema = z
  .object({ items: z.array(OperatorSchema) })
  .openapi("OperatorList");
export type OperatorList = z.infer<typeof OperatorListSchema>;

export const AppointOperatorSchema = z
  .object({
    /** The address they log in with; they must have logged in once. */
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    label: z.string().trim().min(1).max(80),
    volunteer: z.boolean(),
    agreementSignedOn: z.iso.date().nullable().default(null),
    capabilities: z.array(capability).min(1).max(OPERATOR_CAPABILITIES.length),
    reason: OperatorReasonSchema,
  })
  .strict()
  .refine((o) => !o.volunteer || o.capabilities.every((c) => c === "support"), {
    path: ["capabilities"],
    message: "a volunteer holds support only",
  })
  .refine((o) => !o.volunteer || o.agreementSignedOn !== null, {
    path: ["agreementSignedOn"],
    message: "a volunteer signs the confidentiality agreement first",
  })
  .openapi("AppointOperator");
export type AppointOperatorInput = z.infer<typeof AppointOperatorSchema>;

export const SetOperatorCapabilitiesSchema = z
  .object({
    capabilities: z.array(capability).min(1).max(OPERATOR_CAPABILITIES.length),
    reason: OperatorReasonSchema,
  })
  .strict()
  .openapi("SetOperatorCapabilities");
export type SetOperatorCapabilitiesInput = z.infer<typeof SetOperatorCapabilitiesSchema>;

export const OperatorParamsSchema = z.object({ operatorId: z.uuid() });
