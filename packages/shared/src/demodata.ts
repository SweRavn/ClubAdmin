// SPDX-License-Identifier: AGPL-3.0-only
// Schemas of the demo data files in docs/demodata/ (ADR 0026), read by the
// seed runner in apps/api/src/seed. People, clubs and groups are referred to
// by a short key ("anna", "svk", "svk-f2017"); IDs are fixed so tests and bug
// reports can refer to them. Times are relative to the day of seeding:
// "now", "-6y", "-14mo", "-10d", "+3d".

import {
  ADMISSION_MODES,
  CLUB_ROLES,
  CONSENT_PURPOSES,
  EMPLOYMENT_TYPES,
  GENDER_CATEGORIES,
  GENDERS,
  GROUP_FUNCTIONS,
  GROUP_KINDS,
  GUARDIANSHIP_KINDS,
  GUARDIANSHIP_RIGHTS,
  JOIN_POLICIES,
  MEMBERSHIP_TYPES,
  SHAREABLE_PERSON_FIELDS,
  WAITLIST_PRIORITY_REASONS,
  WAITLIST_STATUSES,
} from "./domain/core.ts";
import { MEMBER_EXPORT_COLUMNS } from "./domain/members.ts";
import { PostalAddressSchema } from "./domain/schemas.ts";
import { z } from "./zod.ts";

const key = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lower-case key");
/** Relative to the day of seeding: now, or a signed amount of years, months or days. */
export const RelativeTimeSchema = z
  .string()
  .regex(/^(now|[+-]\d+(y|mo|d))$/, 'relative time such as "now", "-6y", "-14mo", "+3d"');
export type RelativeTime = z.infer<typeof RelativeTimeSchema>;

/** Reserved test data only (docs/seed-data.md, "Rules"). */
const testEmail = z
  .string()
  .regex(/^[a-z0-9.+-]+@[a-z0-9.-]+\.test$/, "emails in the reserved .test domain");

export const DemoPersonaSchema = z
  .object({
    key,
    /** Number in the persona table of docs/seed-data.md. */
    number: z.number().int().positive(),
    id: z.uuid(),
    givenName: z.string().min(1),
    familyName: z.string().min(1),
    /** Age on the day of seeding (birth date computed from it); null if unknown. */
    age: z.number().int().min(0).max(110).nullable(),
    /** MM-DD of the birthday. */
    birthday: z
      .string()
      .regex(/^\d{2}-\d{2}$/)
      .default("06-15"),
    gender: z.enum(GENDERS).nullable().default(null),
    /** account: signs in; none: no login and no email (children); invited: only an invitation exists. */
    login: z.enum(["account", "none", "invited"]),
    email: testEmail.nullable().default(null),
    locale: z.string().nullable().default(null),
    phone: z.string().nullable().default(null),
    address: PostalAddressSchema.nullable().default(null),
    protectedIdentity: z.boolean().default(false),
    /** Children: the guardian who created them (`Add child`). */
    createdBy: key.nullable().default(null),
    createdAt: RelativeTimeSchema.default("now"),
    description: z.string().min(1),
    tags: z.array(z.string()).default([]),
  })
  .refine((p) => (p.login === "none" ? p.email === null : p.email !== null), {
    message: "people without login have no email; others need one",
  });
export type DemoPersona = z.infer<typeof DemoPersonaSchema>;

export const DemoPersonasFileSchema = z.object({ personas: z.array(DemoPersonaSchema) });

export const DemoGeneratedSchema = z.object({
  count: z.number().int().min(0),
  /** Ages of the generated members (children are born in the group's birth year). */
  ageFrom: z.number().int().min(0),
  ageTo: z.number().int().min(0),
  gender: z.enum(GENDERS).nullable().default(null),
  /** How many of them get the club-level protected identity flag, set by `protectedBy`. */
  clubProtected: z.number().int().min(0).default(0),
  protectedBy: key.nullable().default(null),
});

export const DemoGroupSchema = z.object({
  key,
  id: z.uuid(),
  club: key,
  /** "{year}" is replaced by the birth year (birthYearAgo years before the year of seeding). */
  name: z.string().min(1),
  kind: z.enum(GROUP_KINDS),
  parent: key.nullable().default(null),
  birthYearAgo: z.number().int().min(0).nullable().default(null),
  genderCategory: z.enum(GENDER_CATEGORIES).nullable().default(null),
  sport: z.string().nullable().default(null),
  capacity: z.number().int().min(0).nullable().default(null),
  admissionMode: z.enum(ADMISSION_MODES).default("direct"),
  /** Waiting-list settings (P1.10b). */
  waitlistVisiblePublicly: z.boolean().default(false),
  waitlistAutoOffer: z.boolean().default(false),
  owners: z.array(key).default([]),
  generated: DemoGeneratedSchema.nullable().default(null),
});
export type DemoGroup = z.infer<typeof DemoGroupSchema>;

export const DemoClubSchema = z.object({
  key,
  id: z.uuid(),
  name: z.string().min(2),
  shortName: z.string().min(1),
  slug: z.string(),
  country: z.string().regex(/^[A-Z]{2}$/),
  joinPolicy: z.enum(JOIN_POLICIES),
  foundedBy: key,
  foundedAt: RelativeTimeSchema,
  /** Who acts for the club when the data does not say (a current manager). */
  actor: key,
  /** Contact details (P1.6b), set by the actor after the club is created. */
  contact: z
    .object({
      email: z.email().optional(),
      organizationNumber: z.string().optional(),
      address: z
        .object({
          street: z.string(),
          postalCode: z.string(),
          city: z.string(),
          country: z.string().regex(/^[A-Z]{2}$/),
        })
        .optional(),
      phoneNumbers: z.array(z.object({ label: z.string(), number: z.string() })).default([]),
    })
    .optional(),
  /**
   * A club with one administrator within its grace period (P1.15 A3): days
   * left. Without it the club ends the seed with no grace period.
   */
  administratorsGraceDays: z.number().int().positive().optional(),
  /** The club type (its key, P1.15 B); without it the built-in type. */
  clubType: z
    .string()
    .regex(/^[a-z][a-z0-9_]+$/)
    .optional(),
});
export type DemoClub = z.infer<typeof DemoClubSchema>;

const demoTexts = z.object({ sv: z.string(), en: z.string(), nb: z.string() });
/** Type and template role keys use `_` (`chess_club`, `head_coach`). */
const typeKey = z.string().regex(/^[a-z][a-z0-9_]+$/);

/**
 * A club type the operator adds (P1.15 B). It starts with the required
 * roles; listed roles rename or extend those, or are added.
 */
export const DemoClubTypeSchema = z.object({
  key: typeKey,
  names: demoTexts,
  descriptions: demoTexts.optional(),
  roles: z.array(
    z.object({
      key: typeKey,
      scope: z.enum(["club", "group"]),
      names: demoTexts.optional(),
      descriptions: demoTexts.optional(),
      permissions: z.array(z.string()).optional(),
    }),
  ),
});
export type DemoClubType = z.infer<typeof DemoClubTypeSchema>;

export const DemoClubsFileSchema = z.object({
  clubTypes: z.array(DemoClubTypeSchema).default([]),
  clubs: z.array(DemoClubSchema),
  groups: z.array(DemoGroupSchema),
});

const since = RelativeTimeSchema.nullable().default(null);

export const DemoRelationshipsFileSchema = z.object({
  /** In order: the first guardian of a child is its createdBy (Add child). */
  guardianships: z.array(
    z.object({
      guardian: key,
      ward: key,
      kind: z.enum(GUARDIANSHIP_KINDS),
      /**
       * addGuardian (by a full guardian), an e-mail invitation (accepted,
       * pending or revoked), a person without login linked by a full
       * guardian or the adult ward (`linked`, P1.3), or recorded by a club
       * from a paper form (`club`, by its registrar or manager).
       */
      via: z.enum(["addChild", "addGuardian", "invitation", "linked", "club"]),
      by: key.nullable().default(null),
      status: z.enum(["active", "pending", "revoked"]).default("active"),
      rights: z.array(z.enum(GUARDIANSHIP_RIGHTS)).nullable().default(null),
      /** `club`: the club that records it, and the consent note for relatives and contact persons. */
      club: key.nullable().default(null),
      consentNote: z.string().nullable().default(null),
      /** Ended by a club manager of `club` with a reason (history). */
      ended: z.object({ by: key, reason: z.string() }).nullable().default(null),
      /** The worker has flagged it at the ward's adult age (the decision page). */
      adultFlagged: z.boolean().default(false),
    }),
  ),
  memberships: z.array(
    z.object({
      person: key,
      club: key,
      membershipType: z.enum(MEMBERSHIP_TYPES).default("active"),
      /** active (added by `by`, default the club's actor), paused (by the club's actor), left. */
      /** Applications are join requests (joinRequests below), not memberships (P1.1). */
      status: z.enum(["active", "paused", "left"]).default("active"),
      by: key.nullable().default(null),
      since,
      until: since,
    }),
  ),
  roles: z.array(
    z.object({
      person: key,
      club: key,
      role: z.enum(CLUB_ROLES),
      by: key.nullable().default(null),
      since,
      until: since,
    }),
  ),
  groupMemberships: z.array(
    z.object({
      person: key,
      group: key,
      function: z.enum(GROUP_FUNCTIONS).default("member"),
      by: key.nullable().default(null),
      since,
    }),
  ),
  /**
   * Club-defined roles (P1.15 A2): a template role renamed or with
   * permissions removed, or a club's own role with its holders in groups.
   */
  clubRoles: z
    .array(
      z.object({
        club: key,
        scope: z.enum(["club", "group"]),
        /** A template role to change; without it, a new role of the club. */
        template: z.string().optional(),
        names: z.record(z.string(), z.string()).optional(),
        permissions: z.array(z.string()).default([]),
        remove: z.array(z.string()).default([]),
        holders: z.array(z.object({ person: key, group: key })).default([]),
      }),
    )
    .default([]),
  handovers: z.array(
    z.object({
      club: key,
      from: key,
      to: key,
      status: z.enum(["proposed", "accepted"]),
      at: RelativeTimeSchema,
    }),
  ),
  /** Administrators suspended by two others (P1.15 A3): requested `by`, confirmed at `at`. */
  administratorSuspensions: z
    .array(
      z.object({
        club: key,
        target: key,
        by: key,
        confirmedBy: key,
        reason: z.enum(["compromised", "left_task", "other"]),
        demote: z.boolean().default(false),
        at: RelativeTimeSchema,
      }),
    )
    .default([]),
  /** "Give own login": the guardian invites the child's address, the child accepts. */
  ownLogins: z.array(z.object({ person: key, by: key, at: RelativeTimeSchema })),
  employments: z.array(
    z.object({
      person: key,
      club: key,
      title: z.string(),
      employmentType: z.enum(EMPLOYMENT_TYPES),
      hoursPerWeek: z.number().nullable().default(null),
      startsOn: RelativeTimeSchema,
    }),
  ),
  consents: z.array(
    z.object({
      person: key,
      club: key,
      purpose: z.enum(CONSENT_PURPOSES),
      givenBy: key,
    }),
  ),
  sharedFields: z.array(
    z.object({ person: key, club: key, fields: z.array(z.enum(SHAREABLE_PERSON_FIELDS)) }),
  ),
  clubProtection: z.array(z.object({ person: key, club: key, by: key })),
  joinRequests: z.array(
    z.object({
      person: key,
      club: key,
      requestedBy: key,
      preferredGroups: z.array(key).default([]),
      message: z.string().nullable().default(null),
      /** A decided request (history): who decided, when, and the message to the applicant. */
      status: z.enum(["pending", "rejected"]).default("pending"),
      decidedBy: key.nullable().default(null),
      decidedAt: RelativeTimeSchema.nullable().default(null),
      decisionMessage: z.string().nullable().default(null),
    }),
  ),
  /**
   * Club invitations (P1.1). Link and code invitations carry fixed demo
   * secrets so they can be tried at once (development data only).
   */
  invitations: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("email"),
        club: key,
        email: testEmail,
        createdBy: key,
        group: key.nullable().default(null),
        expiresIn: RelativeTimeSchema,
      }),
      z.object({
        kind: z.literal("link"),
        club: key,
        token: z.string().min(20),
        createdBy: key,
        group: key.nullable().default(null),
        maxUses: z.number().int().positive().nullable().default(null),
        expiresIn: RelativeTimeSchema,
      }),
      z.object({
        kind: z.literal("code"),
        club: key,
        code: z.string().regex(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/),
        createdBy: key,
        group: key.nullable().default(null),
        maxUses: z.number().int().positive().nullable().default(null),
        expiresIn: RelativeTimeSchema,
      }),
    ]),
  ),
  /** Who runs the platform (P3.26): with the date of the agreement a volunteer, `support` only. */
  operators: z.array(
    z.object({
      person: key,
      label: z.string(),
      agreementSignedOn: RelativeTimeSchema.nullable(),
    }),
  ),
  supportGrants: z.array(
    z.object({
      operator: key,
      club: key,
      grantedBy: key,
      reason: z.string(),
      expiresIn: RelativeTimeSchema,
    }),
  ),
  /** Past exports of the member register (P1.2): records only, their files are gone. */
  memberExports: z
    .array(
      z.object({
        club: key,
        requestedBy: key,
        columns: z.array(z.enum(MEMBER_EXPORT_COLUMNS)).min(1),
        rowCount: z.number().int().min(0),
        at: RelativeTimeSchema,
      }),
    )
    .default([]),
});
export type DemoRelationships = z.infer<typeof DemoRelationshipsFileSchema>;

/** A waiting-list applicant: a named persona, or a generated child (with a generated guardian). */
export const DemoWaitlistsFileSchema = z.object({
  entries: z.array(
    z.object({
      group: key,
      person: key.nullable().default(null),
      requestedBy: key.nullable().default(null),
      status: z.enum(WAITLIST_STATUSES),
      queuedAt: RelativeTimeSchema,
      priority: z.number().int().default(0),
      offerExpiresIn: RelativeTimeSchema.nullable().default(null),
      outOfOrderReason: z.string().nullable().default(null),
      priorityReason: z.enum(WAITLIST_PRIORITY_REASONS).nullable().default(null),
      decidedBy: key.nullable().default(null),
      /** Admitted: the generated member of the group (by index) this entry admitted. */
      admittedMember: z.number().int().min(0).nullable().default(null),
    }),
  ),
});

/** Changes replayed with past times, so the History panel has content. */
export const DemoHistoryFileSchema = z.object({
  changes: z.array(
    z.discriminatedUnion("action", [
      z.object({
        action: z.literal("group.move"),
        at: RelativeTimeSchema,
        actor: key,
        person: key,
        from: key,
        to: key,
      }),
      z.object({
        action: z.literal("person.update"),
        at: RelativeTimeSchema,
        actor: key,
        person: key,
        phone: z.string(),
      }),
      z.object({
        action: z.literal("membership.approve"),
        at: RelativeTimeSchema,
        actor: key,
        person: key,
        club: key,
        appliedAt: RelativeTimeSchema,
      }),
      z.object({
        action: z.literal("membership.type"),
        at: RelativeTimeSchema,
        actor: key,
        person: key,
        club: key,
        membershipType: z.enum(MEMBERSHIP_TYPES),
      }),
      z.object({
        action: z.literal("group.update"),
        at: RelativeTimeSchema,
        actor: key,
        group: key,
        capacity: z.number().int().positive(),
      }),
      z.object({
        action: z.literal("waitlist.offer.expire"),
        at: RelativeTimeSchema,
        job: z.string(),
        group: key,
      }),
    ]),
  ),
});
export type DemoHistory = z.infer<typeof DemoHistoryFileSchema>;
