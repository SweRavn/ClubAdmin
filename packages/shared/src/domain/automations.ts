// SPDX-License-Identifier: AGPL-3.0-only
// Automations and applets (P3.18, ADR 0066): "when this happens, do that"
// for clubs. An applet is a versioned JSON manifest, never code (decision
// 1): a trigger from the curated catalogue below, conditions and actions
// from closed lists, message templates with the trigger's variables, and
// the parameters the installer fills in. A manifest that uses anything
// outside these lists is refused. Template syntax (ICU, variables only) is
// checked by the API, which has the ICU parser.

import { PersonSummarySchema } from "../auth/schemas.ts";
import type { RolePermission } from "../authorization/permission-catalogue.ts";
import type { Permission } from "../permissions.ts";
import { z } from "../zod.ts";

// --- Variables ---------------------------------------------------------------

/**
 * What a template may use. Names are resolved when sending, for the
 * recipient, through the presenter; never stored. Health, dietary needs,
 * background-check details, personal identity numbers and contact details
 * are never variables. The list may grow (ADR 0029).
 */
export const AUTOMATION_VARIABLES = [
  "person.givenName",
  "club.name",
  "group.name",
  "role.name",
  "event.title",
  "activity.title",
  "document.title",
  "date",
  "amount",
  "link",
  // A watched source's item (P3.19): public news, never personal data.
  "item.title",
  "item.summary",
  "item.link",
  "source.name",
  // A grant's name from its plugin (P3.10): public, in the reader's language.
  "grant.name",
] as const;
export type AutomationVariable = (typeof AUTOMATION_VARIABLES)[number];

/** Variables that name a person: only in a message body or a task, never in titles. */
export const AUTOMATION_PERSON_VARIABLES: readonly AutomationVariable[] = ["person.givenName"];

/** ICU argument names cannot hold dots: templates write `{person_givenName}`. */
export const automationArgument = (variable: AutomationVariable): string =>
  variable.replace(".", "_");

// --- Triggers ----------------------------------------------------------------

export const AUTOMATION_TRIGGER_CATEGORIES = [
  "members",
  "waitlists",
  "money",
  "activities",
  "safety",
  "documents",
  "time",
  /** News from watched sources (P3.19). */
  "sources",
] as const;
export type AutomationTriggerCategory = (typeof AUTOMATION_TRIGGER_CATEGORIES)[number];

/** What an occurrence is about. */
export const AUTOMATION_SUBJECTS = [
  "person",
  "payment",
  "invoice",
  /** A person's share of a team contribution (P3.8). */
  "cash_desk_contribution",
  "claim",
  "event",
  "activity",
  "document",
  "club",
] as const;
export type AutomationSubject = (typeof AUTOMATION_SUBJECTS)[number];

/**
 * Filters a trigger offers: the group (or any), a club role, an age band,
 * the days before or after a date, a weekday or a day of the month with a
 * time (schedules).
 */
export const AUTOMATION_FILTERS = [
  "group",
  "role",
  "age",
  "offset",
  "weekday",
  "day_of_month",
  /** A watched source (P3.19), by ID. */
  "source",
  /** A word the item's title, summary or categories contain (P3.19). */
  "keyword",
] as const;
export type AutomationFilter = (typeof AUTOMATION_FILTERS)[number];

/** The days a date trigger offers (1 day, 1 week, 2 weeks, 1 month). */
export const AUTOMATION_OFFSET_DAYS = [1, 7, 14, 30] as const;

export interface AutomationTriggerDefinition {
  key: string;
  category: AutomationTriggerCategory;
  /** Raised from a domain event, by the daily date job, or on a schedule. */
  kind: "event" | "date" | "schedule";
  subject: AutomationSubject;
  /** Whether the subject is a person (person conditions, messages to the subject). */
  personSubject: boolean;
  variables: readonly AutomationVariable[];
  filters: readonly AutomationFilter[];
  /** Needed, besides `club.automations.manage`, to install an applet using it. */
  permission: Permission;
  /**
   * What someone needs in a group to install it for that group alone
   * (P3.10, ADR 0066); none: the trigger is the club's only.
   */
  groupPermission?: RolePermission;
  /** Whether the same subject can trigger it again (an event, not a once-only fact). */
  repeats: boolean;
}

const t = (definition: AutomationTriggerDefinition) => definition;

/**
 * The first catalogue (P3.18 decision 3), P3.19's news from a watched
 * source, and P3.10's leaders without a check and grant deadlines (#33).
 */
export const AUTOMATION_TRIGGERS = [
  t({
    key: "member.joined",
    category: "members",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "link"],
    filters: ["age"],
    permission: "club.members.read",
    repeats: false,
  }),
  t({
    key: "member.left",
    category: "members",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name"],
    filters: ["age"],
    permission: "club.members.read",
    repeats: true,
  }),
  t({
    key: "group.member.added",
    category: "members",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "group.name", "link"],
    filters: ["group", "age"],
    permission: "club.members.read",
    groupPermission: "group.lead",
    repeats: true,
  }),
  t({
    key: "role.assigned",
    category: "members",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "role.name", "link"],
    filters: ["role"],
    permission: "club.roles.read",
    repeats: true,
  }),
  t({
    key: "join_request.approved",
    category: "members",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "link"],
    filters: [],
    permission: "club.join_requests.manage",
    repeats: false,
  }),
  t({
    key: "person.turned_adult",
    category: "members",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "link"],
    filters: [],
    permission: "club.members.read",
    repeats: false,
  }),
  t({
    key: "waitlist.offer_sent",
    category: "waitlists",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "group.name", "link"],
    filters: ["group"],
    permission: "club.waitlists.read",
    repeats: true,
  }),
  t({
    key: "waitlist.admitted",
    category: "waitlists",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "group.name", "link"],
    filters: ["group"],
    permission: "club.waitlists.read",
    repeats: true,
  }),
  t({
    key: "payment.received",
    category: "money",
    kind: "event",
    subject: "payment",
    personSubject: true,
    variables: ["person.givenName", "club.name", "amount", "link"],
    filters: [],
    permission: "club.payments.read",
    repeats: true,
  }),
  t({
    key: "invoice.overdue",
    category: "money",
    kind: "date",
    subject: "invoice",
    personSubject: true,
    variables: ["person.givenName", "club.name", "amount", "date", "link"],
    filters: ["offset"],
    permission: "club.fees.read",
    repeats: true,
  }),
  // Team cash desks (P3.8): a share was paid; N days before or after a
  // contribution's due date, unpaid shares only. The treasurer installs
  // them for the club, a desk's keeper for their own group (P3.10).
  t({
    key: "cash_desk.contribution_paid",
    category: "money",
    kind: "event",
    subject: "cash_desk_contribution",
    personSubject: true,
    variables: ["person.givenName", "club.name", "group.name", "link"],
    filters: ["group"],
    permission: "club.cash_desks.manage",
    groupPermission: "group.cash_desk.manage",
    repeats: true,
  }),
  t({
    key: "cash_desk.contribution_due",
    category: "money",
    kind: "date",
    subject: "cash_desk_contribution",
    personSubject: true,
    variables: ["person.givenName", "club.name", "group.name", "date", "link"],
    filters: ["group", "offset"],
    permission: "club.cash_desks.manage",
    groupPermission: "group.cash_desk.manage",
    repeats: true,
  }),
  // N days before a grant's last day to report, from the club's grant
  // plugins, while the report is not locked (P3.10, #33).
  t({
    key: "grant.deadline",
    category: "money",
    kind: "date",
    subject: "club",
    personSubject: false,
    variables: ["club.name", "grant.name", "date", "link"],
    filters: ["offset"],
    permission: "club.grants.read",
    repeats: true,
  }),
  t({
    key: "expense_claim.submitted",
    category: "money",
    kind: "event",
    subject: "claim",
    personSubject: true,
    variables: ["person.givenName", "club.name", "amount", "link"],
    filters: [],
    permission: "club.expenses.read",
    repeats: true,
  }),
  t({
    key: "event.registration",
    category: "activities",
    kind: "event",
    subject: "event",
    personSubject: true,
    variables: ["person.givenName", "club.name", "event.title", "link"],
    filters: [],
    permission: "club.events.read",
    repeats: true,
  }),
  t({
    key: "activity.cancelled",
    category: "activities",
    kind: "event",
    subject: "activity",
    personSubject: false,
    variables: ["club.name", "group.name", "activity.title", "date", "link"],
    filters: ["group"],
    permission: "club.activities.read",
    groupPermission: "group.lead",
    repeats: true,
  }),
  t({
    key: "background_check.expires",
    category: "safety",
    kind: "date",
    subject: "person",
    personSubject: true,
    // The expiry date and the person only, never a result (decision 8).
    variables: ["person.givenName", "club.name", "date", "link"],
    filters: ["offset"],
    permission: "club.background_checks.read",
    repeats: true,
  }),
  // P3.10 (#33): someone got a group role that needs a check under the
  // club's rules and has no valid one; N days before a season, each leader
  // still without one that lasts to its start. Never what a check said.
  t({
    key: "group.leader.added_without_check",
    category: "safety",
    kind: "event",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "group.name", "link"],
    filters: ["group"],
    permission: "club.background_checks.read",
    groupPermission: "group.lead",
    repeats: true,
  }),
  t({
    key: "background_check.missing_before_season",
    category: "safety",
    kind: "date",
    subject: "person",
    personSubject: true,
    variables: ["person.givenName", "club.name", "group.name", "date", "link"],
    filters: ["group", "offset"],
    permission: "club.background_checks.read",
    groupPermission: "group.lead",
    repeats: true,
  }),
  t({
    key: "document.published",
    category: "documents",
    kind: "event",
    subject: "document",
    personSubject: false,
    variables: ["club.name", "document.title", "link"],
    filters: [],
    permission: "club.documents.read",
    repeats: true,
  }),
  t({
    key: "document.signature_requested",
    category: "documents",
    kind: "event",
    subject: "document",
    personSubject: true,
    variables: ["person.givenName", "club.name", "document.title", "link"],
    filters: [],
    permission: "club.documents.read",
    repeats: true,
  }),
  t({
    key: "schedule.weekly",
    category: "time",
    kind: "schedule",
    subject: "club",
    personSubject: false,
    variables: ["club.name", "date", "link"],
    filters: ["weekday"],
    permission: "club.automations.manage",
    repeats: true,
  }),
  t({
    key: "schedule.monthly",
    category: "time",
    kind: "schedule",
    subject: "club",
    personSubject: false,
    variables: ["club.name", "date", "link"],
    filters: ["day_of_month"],
    permission: "club.automations.manage",
    repeats: true,
  }),
  // P3.19: a new item of a source the club follows that matches the
  // watch's keywords ("Ny nyhet från en bevakad källa").
  t({
    key: "watch.item",
    category: "sources",
    kind: "event",
    subject: "club",
    personSubject: false,
    variables: ["club.name", "item.title", "item.summary", "item.link", "source.name", "link"],
    filters: ["source", "keyword"],
    permission: "club.watches.read",
    repeats: true,
  }),
] as const satisfies readonly AutomationTriggerDefinition[];

export type AutomationTriggerKey = (typeof AUTOMATION_TRIGGERS)[number]["key"];
export const AUTOMATION_TRIGGER_KEYS = AUTOMATION_TRIGGERS.map(
  (trigger) => trigger.key,
) as unknown as readonly [AutomationTriggerKey, ...AutomationTriggerKey[]];

const TRIGGERS_BY_KEY = new Map<string, AutomationTriggerDefinition>(
  AUTOMATION_TRIGGERS.map((trigger) => [trigger.key, trigger]),
);
export const automationTrigger = (key: string): AutomationTriggerDefinition | undefined =>
  TRIGGERS_BY_KEY.get(key);

// --- Actions and conditions --------------------------------------------------

/** The closed list of actions (decision 4). The enum may grow (ADR 0029). */
export const AUTOMATION_ACTIONS = [
  "message",
  "notify",
  "announcement",
  "chat_post",
  "task",
  "wait",
] as const;
export type AutomationActionKind = (typeof AUTOMATION_ACTIONS)[number];

/** The closed list of conditions on the subject person. */
export const AUTOMATION_CONDITIONS = ["in_group", "not_in_group", "age", "has_role"] as const;
export type AutomationConditionKind = (typeof AUTOMATION_CONDITIONS)[number];

/** Parameter kinds the installer fills in. */
export const AUTOMATION_PARAMETER_KINDS = [
  "text",
  "markdown",
  "boolean",
  "group",
  "role",
  "documents",
  "offset",
  "weekday",
  "day_of_month",
  "time",
  /** A source the club follows (P3.19). */
  "watch_source",
] as const;
export type AutomationParameterKind = (typeof AUTOMATION_PARAMETER_KINDS)[number];

// --- The manifest ------------------------------------------------------------

export const AUTOMATION_LOCALES = ["sv", "en", "nb"] as const;
export type AutomationLocale = (typeof AUTOMATION_LOCALES)[number];

export const AUTOMATION_LIMITS = {
  parameters: 20,
  steps: 10,
  conditions: 10,
  documents: 10,
  title: 150,
  body: 4000,
  name: 80,
  description: 500,
} as const;

/** A run that would reach more people than this waits for a manager (decision 7). */
export const AUTOMATION_CONFIRM_ABOVE = 50;
/** Runs per club and day, beyond which occurrences are skipped (`daily_limit`). */
export const AUTOMATION_DAILY_RUNS = 500;
/** Installations of the club, and of one of its groups (P3.10). */
export const AUTOMATION_INSTALLATIONS_MAX = 50;
export const AUTOMATION_GROUP_INSTALLATIONS_MAX = 10;
/** The largest manifest taken from a file (P3.10), as JSON. */
export const APPLET_FILE_BYTES = 128 * 1024;
/** An installation is paused after this many failures in a row. */
export const AUTOMATION_FAILURES_TO_PAUSE = 3;
/** Days the run log is kept (maintainer decision 5). */
export const AUTOMATION_RUN_RETENTION_DAYS = 90;

/** Text in one or more of the club's languages (at least one). */
const localized = (max: number) =>
  z
    .object({
      sv: z.string().trim().min(1).max(max).optional(),
      en: z.string().trim().min(1).max(max).optional(),
      nb: z.string().trim().min(1).max(max).optional(),
    })
    .strict()
    .refine((text) => Boolean(text.sv ?? text.en ?? text.nb), { message: "one language at least" });

export const AutomationTextSchema = localized(AUTOMATION_LIMITS.body);
export type AutomationText = z.infer<typeof AutomationTextSchema>;

const parameterKey = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);
/** A value written in the manifest, or the value of one of its parameters. */
const ParamRef = z.object({ param: parameterKey }).strict();
const orParam = <T extends z.ZodType>(schema: T) => z.union([schema, ParamRef]);

const TitleTemplate = orParam(localized(AUTOMATION_LIMITS.title));
const BodyTemplate = orParam(localized(AUTOMATION_LIMITS.body));

const WhenParam = parameterKey.optional();

const MessageStep = z
  .object({
    action: z.literal("message"),
    /** The subject person, or their guardians for a child (ADR 0039/0047). */
    to: z.literal("subject"),
    /** A welcome (one per membership): its email cannot be turned off (decision 3). */
    welcome: z.boolean().optional(),
    title: TitleTemplate,
    body: BodyTemplate,
    documents: orParam(z.array(z.uuid()).max(AUTOMATION_LIMITS.documents)).optional(),
    when: WhenParam,
  })
  .strict();

const NotifyStep = z
  .object({
    action: z.literal("notify"),
    /** The holders of a club role, or the owners of the trigger's (or a chosen) group. */
    to: z.union([
      z.object({ role: orParam(z.uuid()) }).strict(),
      z.object({ groupOwners: orParam(z.union([z.uuid(), z.literal("trigger")])) }).strict(),
    ]),
    title: TitleTemplate,
    body: BodyTemplate,
    when: WhenParam,
  })
  .strict();

const AnnouncementStep = z
  .object({
    action: z.literal("announcement"),
    /** The whole club, or a group (its members and guardians). */
    audience: z.union([
      z.literal("club"),
      z.object({ group: orParam(z.union([z.uuid(), z.literal("trigger")])) }).strict(),
    ]),
    title: TitleTemplate,
    body: BodyTemplate,
    /** A draft for someone to send (the default), or sent at once. */
    send: orParam(z.boolean()).optional(),
    when: WhenParam,
  })
  .strict();

const ChatPostStep = z
  .object({
    action: z.literal("chat_post"),
    /** The group's own channel. */
    group: orParam(z.union([z.uuid(), z.literal("trigger")])),
    body: BodyTemplate,
    when: WhenParam,
  })
  .strict();

const TaskStep = z
  .object({
    action: z.literal("task"),
    /** The holders of a club role. */
    to: z.object({ role: orParam(z.uuid()) }).strict(),
    title: TitleTemplate,
    description: BodyTemplate.optional(),
    /** Due this many days after the trigger (0 to 365). */
    dueInDays: z.number().int().min(0).max(365).optional(),
    when: WhenParam,
  })
  .strict();

const WaitStep = z
  .object({
    action: z.literal("wait"),
    days: z.number().int().min(0).max(60).optional(),
    hours: z.number().int().min(0).max(23).optional(),
    /** Then at this local time (the club's time zone). */
    at: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    when: WhenParam,
  })
  .strict();

export const AutomationStepSchema = z.discriminatedUnion("action", [
  MessageStep,
  NotifyStep,
  AnnouncementStep,
  ChatPostStep,
  TaskStep,
  WaitStep,
]);
export type AutomationStep = z.infer<typeof AutomationStepSchema>;

export const AutomationConditionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("in_group"), group: orParam(z.uuid()) }).strict(),
  z.object({ kind: z.literal("not_in_group"), group: orParam(z.uuid()) }).strict(),
  z
    .object({
      kind: z.literal("age"),
      min: z.number().int().min(0).max(120).optional(),
      max: z.number().int().min(0).max(120).optional(),
    })
    .strict(),
  z.object({ kind: z.literal("has_role"), role: orParam(z.uuid()) }).strict(),
]);
export type AutomationCondition = z.infer<typeof AutomationConditionSchema>;

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const AutomationTriggerConfigSchema = z
  .object({
    key: z.enum(AUTOMATION_TRIGGER_KEYS),
    group: orParam(z.uuid()).optional(),
    role: orParam(z.uuid()).optional(),
    ageMin: z.number().int().min(0).max(120).optional(),
    ageMax: z.number().int().min(0).max(120).optional(),
    offsetDays: orParam(z.number().int().min(0).max(365)).optional(),
    /** The days are before the date, not after it (cash_desk.contribution_due). */
    offsetBefore: orParam(z.boolean()).optional(),
    weekday: orParam(z.number().int().min(1).max(7)).optional(),
    dayOfMonth: orParam(z.number().int().min(1).max(28)).optional(),
    time: orParam(TimeOfDay).optional(),
    /** Only this watched source's items (P3.19). */
    source: orParam(z.uuid()).optional(),
    /** Only items whose title, summary or categories contain the word (P3.19). */
    keyword: orParam(z.string().trim().min(1).max(40)).optional(),
    /** Imports and bulk changes trigger per-person actions only when on. */
    includeBulk: z.boolean().optional(),
  })
  .strict();
export type AutomationTriggerConfig = z.infer<typeof AutomationTriggerConfigSchema>;

export const AutomationParameterSchema = z
  .object({
    key: parameterKey,
    kind: z.enum(AUTOMATION_PARAMETER_KINDS),
    label: localized(AUTOMATION_LIMITS.title),
    help: localized(AUTOMATION_LIMITS.description).optional(),
    /** Text defaults are per language; others a plain value. */
    default: z.unknown().optional(),
    optional: z.boolean().optional(),
  })
  .strict();
export type AutomationParameter = z.infer<typeof AutomationParameterSchema>;

export const APPLET_KEY_PATTERN = /^[a-z0-9]+(\.[a-z0-9-]+){1,4}$/;
export const SEMVER_PATTERN = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

export const AppletManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    key: z.string().regex(APPLET_KEY_PATTERN).max(100),
    version: z.string().regex(SEMVER_PATTERN),
    name: localized(AUTOMATION_LIMITS.name),
    description: localized(AUTOMATION_LIMITS.description),
    trigger: AutomationTriggerConfigSchema,
    parameters: z.array(AutomationParameterSchema).max(AUTOMATION_LIMITS.parameters).default([]),
    conditions: z.array(AutomationConditionSchema).max(AUTOMATION_LIMITS.conditions).default([]),
    steps: z.array(AutomationStepSchema).min(1).max(AUTOMATION_LIMITS.steps),
  })
  .strict()
  .openapi("AppletManifest");
export type AppletManifest = z.infer<typeof AppletManifestSchema>;

/** Values of an installation's parameters: texts per language, IDs, numbers, booleans. */
export const AutomationParameterValuesSchema = z
  .record(
    parameterKey,
    z.union([
      z.string().max(AUTOMATION_LIMITS.body),
      z.number(),
      z.boolean(),
      z.array(z.uuid()).max(AUTOMATION_LIMITS.documents),
      localized(AUTOMATION_LIMITS.body),
    ]),
  )
  .refine((values) => Object.keys(values).length <= AUTOMATION_LIMITS.parameters);
export type AutomationParameterValues = z.infer<typeof AutomationParameterValuesSchema>;

// --- API ---------------------------------------------------------------------

const time = z.iso.datetime({ offset: true });

export const APPLET_STATUSES = [
  "private",
  "submitted",
  "approved",
  "rejected",
  "withdrawn",
  "blocked",
] as const;
export type AppletStatus = (typeof APPLET_STATUSES)[number];

export const AUTOMATION_RUN_STATUSES = [
  "scheduled",
  "waiting_confirmation",
  "done",
  "skipped",
  "failed",
] as const;
export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number];

/** Why a run was skipped, failed or an installation paused. The enum may grow. */
export const AUTOMATION_REASONS = [
  "condition_not_met",
  "filter_not_met",
  "skipped_protected",
  "skipped_child_channel",
  "no_recipients",
  "bulk",
  "daily_limit",
  "permission_lapsed",
  "failures",
  "blocked",
  "not_entitled",
  "declined",
  "error",
  /** A test send to the editor ("Testa"). */
  "test",
  /** The group has no open channel of its own. */
  "no_channel",
] as const;
export type AutomationReason = (typeof AUTOMATION_REASONS)[number];

const LocalizedOut = z.object({
  sv: z.string().optional(),
  en: z.string().optional(),
  nb: z.string().optional(),
});

export const AutomationTriggerInfoSchema = z
  .object({
    key: z.string(),
    category: z.enum(AUTOMATION_TRIGGER_CATEGORIES),
    kind: z.enum(["event", "date", "schedule"]),
    subject: z.enum(AUTOMATION_SUBJECTS),
    personSubject: z.boolean(),
    variables: z.array(z.enum(AUTOMATION_VARIABLES)),
    filters: z.array(z.enum(AUTOMATION_FILTERS)),
    repeats: z.boolean(),
    /** Can be installed for one group, by those who lead it or keep its cash desk (P3.10). */
    groupScope: z.boolean(),
  })
  .openapi("AutomationTrigger");

export const AppletSummarySchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    /** Null for official applets; the publishing club's name otherwise. */
    publisher: z.object({ clubId: z.uuid(), name: z.string() }).nullable(),
    status: z.enum(APPLET_STATUSES),
    latestVersion: z.string(),
    name: LocalizedOut,
    description: LocalizedOut,
    trigger: z.string(),
    /** It came from a file and nobody has reviewed it yet: it cannot be installed (P3.10). */
    needsReview: z.boolean(),
  })
  .openapi("AppletSummary");
export type AppletSummary = z.infer<typeof AppletSummarySchema>;

export const AppletSchema = AppletSummarySchema.extend({
  versions: z.array(z.object({ id: z.uuid(), version: z.string(), createdAt: time })),
  manifest: AppletManifestSchema,
  /** The version before the latest (the reviewers' diff), if any. */
  previousManifest: AppletManifestSchema.nullable(),
  reviewNote: z.string().nullable(),
}).openapi("Applet");

export const CreateAppletSchema = z
  .object({ manifest: AppletManifestSchema })
  .openapi("CreateApplet");

export const AutomationInstallationSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    enabled: z.boolean(),
    pausedReason: z.enum(AUTOMATION_REASONS).nullable(),
    applet: z.object({
      id: z.uuid(),
      key: z.string(),
      versionId: z.uuid(),
      version: z.string(),
      status: z.enum(APPLET_STATUSES),
      official: z.boolean(),
    }),
    trigger: z.string(),
    /** The group it is for (P3.10); null: the whole club. */
    group: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    /** A newer version is available to update to. */
    updateAvailable: z.string().nullable(),
    parameters: AutomationParameterValuesSchema,
    runAs: PersonSummarySchema.nullable(),
    lastRunAt: time.nullable(),
    updatedAt: time,
  })
  .openapi("AutomationInstallation");
export type AutomationInstallation = z.infer<typeof AutomationInstallationSchema>;

export const InstallAutomationSchema = z
  .object({
    appletVersionId: z.uuid(),
    name: z.string().trim().min(1).max(AUTOMATION_LIMITS.name).optional(),
    parameters: AutomationParameterValuesSchema.default({}),
    enabled: z.boolean().default(true),
    /** Only for this group of the club, and what is below it (P3.10). */
    groupId: z.uuid().optional(),
  })
  .openapi("InstallAutomation");

/** Installing for a group (the group is the path's). */
export const InstallGroupAutomationSchema = InstallAutomationSchema.omit({
  groupId: true,
}).openapi("InstallGroupAutomation");
export type InstallGroupAutomationInput = z.infer<typeof InstallGroupAutomationSchema>;

/** A manifest from a file (P3.10): the club's own applet, to review before it is used. */
export const ImportAppletSchema = z
  .object({ manifest: AppletManifestSchema })
  .openapi("ImportApplet");
export type ImportAppletInput = z.infer<typeof ImportAppletSchema>;

/** The version that was read: a newer one has to be read too. */
export const ApproveAppletSchema = z.object({ versionId: z.uuid() }).openapi("ApproveApplet");
export type ApproveAppletInput = z.infer<typeof ApproveAppletSchema>;

/** The applets that can be installed for a group, with what its leaders need to read them. */
export const GroupAppletListSchema = z
  .object({
    items: z.array(
      AppletSummarySchema.extend({ versionId: z.uuid(), manifest: AppletManifestSchema }),
    ),
  })
  .openapi("GroupAppletList");
export type GroupAppletList = z.infer<typeof GroupAppletListSchema>;

export const UpdateAutomationSchema = z
  .object({
    name: z.string().trim().min(1).max(AUTOMATION_LIMITS.name).optional(),
    parameters: AutomationParameterValuesSchema.optional(),
    enabled: z.boolean().optional(),
    /** Move to another version of the same applet. */
    appletVersionId: z.uuid().optional(),
  })
  .openapi("UpdateAutomation");

export const AutomationPreviewRequestSchema = z
  .object({
    /** The person the message is rendered for (as the subject). */
    personId: z.uuid().optional(),
    locale: z.enum(AUTOMATION_LOCALES).optional(),
    /** Unsaved parameter values to preview with. */
    parameters: AutomationParameterValuesSchema.optional(),
  })
  .openapi("AutomationPreviewRequest");

export const AutomationPreviewSchema = z
  .object({
    steps: z.array(
      z.object({
        index: z.number().int(),
        action: z.enum(AUTOMATION_ACTIONS),
        enabled: z.boolean(),
        title: z.string().nullable(),
        /** Markdown with the variables filled in for the chosen person. */
        body: z.string().nullable(),
        recipients: z.number().int().nullable(),
        skipped: z.enum(AUTOMATION_REASONS).nullable(),
      }),
    ),
  })
  .openapi("AutomationPreview");

export const AutomationRunSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(AUTOMATION_RUN_STATUSES),
    reason: z.enum(AUTOMATION_REASONS).nullable(),
    /** The subject, if a person the caller may see. */
    subject: PersonSummarySchema.nullable(),
    step: z.number().int(),
    recipients: z.number().int().nullable(),
    nextStepAt: time.nullable(),
    createdAt: time,
    updatedAt: time,
  })
  .openapi("AutomationRun");

export const AppletReviewDecisionSchema = z
  .object({
    decision: z.enum(["approve", "reject", "request_changes", "block", "unblock"]),
    note: z.string().trim().min(1).max(AUTOMATION_LIMITS.description).optional(),
  })
  .openapi("AppletReviewDecision");

/** A message an automation sent, as its recipient reads it. */
export const AutomationMessageSchema = z
  .object({
    id: z.uuid(),
    club: z.object({ id: z.uuid(), name: z.string() }),
    title: z.string(),
    /** Markdown, variables filled in for the reader. */
    body: z.string(),
    /** The person it is about (the reader's ward, for guardians), if visible. */
    about: PersonSummarySchema.nullable(),
    documents: z.array(z.object({ id: z.uuid(), name: z.string() })),
    createdAt: time,
  })
  .openapi("AutomationMessage");

/** The start of the keys of a club's own applets (built in the editor or imported). */
export const clubAppletPrefix = (clubId: string): string =>
  `club${clubId.replaceAll("-", "").slice(-8)}`;

// --- Parameter values --------------------------------------------------------

type ParamRefValue = { param: string };
const isParamRef = (value: unknown): value is ParamRefValue =>
  typeof value === "object" &&
  value !== null &&
  "param" in value &&
  Object.keys(value).length === 1;

/**
 * A value written in the manifest, or the installation's value of the
 * parameter it names (the parameter's default when the installer left it).
 */
export function automationValue<T>(
  value: T | ParamRefValue | undefined,
  manifest: Pick<AppletManifest, "parameters">,
  params: AutomationParameterValues,
): T | undefined {
  if (!isParamRef(value)) return value;
  if (value.param in params) return params[value.param] as T;
  return manifest.parameters.find((p) => p.key === value.param)?.default as T | undefined;
}

/** Whether a step runs: its `when` names a boolean parameter that must be on. */
export function automationStepOn(
  step: { when?: string | undefined },
  manifest: Pick<AppletManifest, "parameters">,
  params: AutomationParameterValues,
): boolean {
  if (!step.when) return true;
  return automationValue<unknown>({ param: step.when }, manifest, params) === true;
}

/** The trigger keys raised by the timed job (dates and schedules). */
export const AUTOMATION_TIMED_TRIGGERS: readonly string[] = AUTOMATION_TRIGGERS.filter(
  (t) => t.kind !== "event",
).map((t) => t.key);

// --- Routes ------------------------------------------------------------------

export const AppletParamsSchema = z.object({ appletId: z.uuid() });
export const ClubAppletParamsSchema = z.object({ clubId: z.uuid(), appletId: z.uuid() });
export const AppletVersionParamsSchema = ClubAppletParamsSchema.extend({ versionId: z.uuid() });
export const GroupAutomationParamsSchema = z.object({
  groupId: z.uuid(),
  automationId: z.uuid(),
});
export const GroupAutomationRunParamsSchema = GroupAutomationParamsSchema.extend({
  runId: z.uuid(),
});
export const AutomationParamsSchema = z.object({ clubId: z.uuid(), automationId: z.uuid() });
export const AutomationRunParamsSchema = z.object({
  clubId: z.uuid(),
  automationId: z.uuid(),
  runId: z.uuid(),
});
export const AutomationMessageParamsSchema = z.object({ clubId: z.uuid(), messageId: z.uuid() });

export const AutomationTriggerListSchema = z
  .object({ items: z.array(AutomationTriggerInfoSchema) })
  .openapi("AutomationTriggerList");
export type AutomationTriggerList = z.infer<typeof AutomationTriggerListSchema>;

export const AppletPageSchema = z
  .object({ items: z.array(AppletSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("AppletPage");
export type AppletPage = z.infer<typeof AppletPageSchema>;

export const AppletListSchema = z
  .object({ items: z.array(AppletSummarySchema) })
  .openapi("AppletList");
export type AppletList = z.infer<typeof AppletListSchema>;
export type Applet = z.infer<typeof AppletSchema>;
export type CreateAppletInput = z.infer<typeof CreateAppletSchema>;

export const AutomationInstallationListSchema = z
  .object({ items: z.array(AutomationInstallationSchema) })
  .openapi("AutomationInstallationList");
export type AutomationInstallationList = z.infer<typeof AutomationInstallationListSchema>;
export type InstallAutomationInput = z.infer<typeof InstallAutomationSchema>;
export type UpdateAutomationInput = z.infer<typeof UpdateAutomationSchema>;
export type AutomationPreviewRequest = z.infer<typeof AutomationPreviewRequestSchema>;
export type AutomationPreview = z.infer<typeof AutomationPreviewSchema>;

export const AutomationRunPageSchema = z
  .object({ items: z.array(AutomationRunSchema), nextCursor: z.uuid().nullable() })
  .openapi("AutomationRunPage");
export type AutomationRun = z.infer<typeof AutomationRunSchema>;
export type AutomationRunPage = z.infer<typeof AutomationRunPageSchema>;
export type AppletReviewDecision = z.infer<typeof AppletReviewDecisionSchema>;
export type AutomationMessage = z.infer<typeof AutomationMessageSchema>;

export const AutomationTestResultSchema = z
  .object({ sent: z.number().int() })
  .openapi("AutomationTestResult");
export type AutomationTestResult = z.infer<typeof AutomationTestResultSchema>;
