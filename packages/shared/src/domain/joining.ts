// SPDX-License-Identifier: AGPL-3.0-only
// Sign-up, club creation, joining, invitations and club managers (P1.1,
// ADR 0018): request and response schemas. People appear only as
// PersonSummary (PersonPresenter, ADR 0022).

import { PersonSummarySchema } from "../auth/schemas.ts";
import { OperatorExplanationSchema } from "../ops/note.ts";
import { z } from "../zod.ts";
import {
  CLUB_CREATION_REQUEST_STATUSES,
  CLUB_ROLES,
  GROUP_KINDS,
  HANDOVER_STATUSES,
  INVITATION_KINDS,
  JOIN_POLICIES,
  JOIN_REQUEST_STATUSES,
  MEMBERSHIP_TYPES,
  WAITLIST_CLOSED_REASONS,
  WAITLIST_STATUSES,
} from "./core.ts";
import { ClubSchema } from "./responses.ts";
import {
  CreateClubSchema,
  EmailSchema,
  MAIL_DELIVERIES,
  PhoneSchema,
  PostalAddressSchema,
  UndeliveredEmailSchema,
} from "./schemas.ts";

const name = z.string().trim().min(1).max(100);

/** Body of actions that return nothing else. */
export const OkSchema = z.object({ ok: z.literal(true) }).openapi("Ok");
const message = z.string().trim().min(1).max(1000);

// --- Profile ------------------------------------------------------------

/**
 * Completing the profile after sign-up: the birth date is needed for age
 * rules; the name comes from sign-up and can be corrected here.
 */
export const CompleteProfileSchema = z
  .object({ givenName: name.optional(), familyName: name.optional(), birthDate: z.iso.date() })
  .strict()
  .openapi("CompleteProfileRequest");
export type CompleteProfileInput = z.infer<typeof CompleteProfileSchema>;

export const MyProfileSchema = z
  .object({
    person: PersonSummarySchema,
    birthDate: z.iso.date().nullable(),
    /** Name and birth date are known: the person may create clubs and join. */
    complete: z.boolean(),
    /** What POST /clubs does for this person (CLUB_CREATION, ADR 0018). */
    clubCreation: z.enum(["create", "request", "not_allowed"]),
    /** P2.7d: the contact details the person changes themselves. */
    phone: z.string().nullable().optional(),
    address: PostalAddressSchema.nullable().optional(),
    /** The login email (null for a person without a login). */
    email: z.string().nullable().optional(),
    /** A new email waiting for its code (ADR 0057), and until when the code works. */
    pendingEmail: z
      .object({
        email: z.string(),
        expiresAt: z.iso.datetime({ offset: true }),
        /** Whether the code's email is sent (ADR 0075); absent: it is. */
        delivery: z.enum(MAIL_DELIVERIES).optional(),
      })
      .nullable()
      .optional(),
    /** A protected person stores no address (ADR 0022). */
    protectedIdentity: z.boolean().optional(),
  })
  .openapi("MyProfile");
export type MyProfile = z.infer<typeof MyProfileSchema>;

/**
 * Changing a person's phone and address (P2.7d, ADR 0057): the person or a
 * guardian acting on their behalf, or the club's registrars. A field left
 * out stays; null removes it.
 */
export const UpdateContactSchema = z
  .object({
    phone: PhoneSchema.nullable().optional(),
    address: PostalAddressSchema.nullable().optional(),
  })
  .strict()
  .openapi("UpdateContactRequest");
export type UpdateContactInput = z.infer<typeof UpdateContactSchema>;

/** Changing a person's name: the person, or a guardian acting on their behalf. */
export const UpdateNameSchema = z
  .object({ givenName: name, familyName: name })
  .strict()
  .openapi("UpdateNameRequest");
export type UpdateNameInput = z.infer<typeof UpdateNameSchema>;

/** The registrar's change names the club (P2.7d). */
export const ClubContactQuerySchema = z.object({ clubId: z.uuid() });

/** Asking to change one's login email: a code goes to the new address (ADR 0057). */
export const RequestEmailChangeSchema = z
  .object({ email: EmailSchema })
  .strict()
  .openapi("RequestEmailChangeRequest");
export type RequestEmailChangeInput = z.infer<typeof RequestEmailChangeSchema>;

/** The code from the email to the new address. */
export const ConfirmEmailChangeSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/, "six digits"),
  })
  .strict()
  .openapi("ConfirmEmailChangeRequest");
export type ConfirmEmailChangeInput = z.infer<typeof ConfirmEmailChangeSchema>;

// --- Club search ---------------------------------------------------------

export const ClubSearchQuerySchema = z.object({
  /** Part of the name, the short name or the city. */
  q: z.string().trim().min(2).max(100).optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ClubSearchQuery = z.infer<typeof ClubSearchQuerySchema>;

export const ClubListingSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    shortName: z.string().nullable(),
    city: z.string().nullable(),
    country: z.string(),
    joinPolicy: z.enum(JOIN_POLICIES),
  })
  .openapi("ClubListing");
export type ClubListing = z.infer<typeof ClubListingSchema>;

export const ClubSearchResultSchema = z
  .object({ items: z.array(ClubListingSchema), nextCursor: z.uuid().nullable() })
  .openapi("ClubSearchResult");
export type ClubSearchResult = z.infer<typeof ClubSearchResultSchema>;

// --- Club creation -------------------------------------------------------

export const CreateClubRequestSchema = CreateClubSchema.openapi("CreateClubRequest");

export const ClubCreationRequestSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(CLUB_CREATION_REQUEST_STATUSES),
    name: z.string(),
    slug: z.string(),
    country: z.string(),
    createdAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
    decisionMessage: z.string().nullable(),
    /** The club, once approved. */
    clubId: z.uuid().nullable(),
    /** The club type asked for (P1.15 B); null: the default. */
    clubTypeId: z.uuid().nullable().default(null),
  })
  .openapi("ClubCreationRequest");
export type ClubCreationRequestResponse = z.infer<typeof ClubCreationRequestSchema>;

/** POST /clubs: the club (CLUB_CREATION=open, operators) or a request for an operator to decide. */
export const CreateClubResultSchema = z
  .discriminatedUnion("outcome", [
    z.object({
      outcome: z.literal("created"),
      club: ClubSchema,
      /** How many administrators were invited. */
      invitationsSent: z.number().int().optional(),
      /** Those whose email this installation does not send (ADR 0075), with their links. */
      undelivered: z.array(UndeliveredEmailSchema).optional(),
    }),
    z.object({ outcome: z.literal("requested"), request: ClubCreationRequestSchema }),
  ])
  .openapi("CreateClubResult");
export type CreateClubResult = z.infer<typeof CreateClubResultSchema>;

export const ClubCreationRequestListSchema = z
  .object({
    items: z.array(
      ClubCreationRequestSchema.extend({ requestedBy: PersonSummarySchema.nullable() }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ClubCreationRequestList");
export type ClubCreationRequestList = z.infer<typeof ClubCreationRequestListSchema>;

export const MyClubCreationRequestsSchema = z
  .object({ items: z.array(ClubCreationRequestSchema) })
  .openapi("MyClubCreationRequests");

export const ClubCreationRequestQuerySchema = z.object({
  status: z.enum(CLUB_CREATION_REQUEST_STATUSES).default("pending"),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const DecisionSchema = z
  .object({ decision: z.enum(["approve", "reject"]), message: message.optional() })
  .strict()
  .openapi("Decision");
export type DecisionInput = z.infer<typeof DecisionSchema>;

/** An operator's decision on a new club: the message goes to the applicant, the reason stays. */
export const CreationDecisionSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    message: message.optional(),
    reason: z.string().trim().min(5).max(1000).optional(),
  })
  .strict()
  .openapi("CreationDecision");
export type CreationDecisionInput = z.infer<typeof CreationDecisionSchema>;

export const RequestParamsSchema = z.object({ requestId: z.uuid() });

// --- Join requests -------------------------------------------------------

export const CreateJoinRequestSchema = z
  .object({
    /** The caller and/or their wards (guardian with act_on_behalf). */
    personIds: z.array(z.uuid()).min(1).max(10),
    message: message.optional(),
    /** Groups the applicants would like to join: a hint for the club. */
    preferredGroupIds: z.array(z.uuid()).max(5).default([]),
  })
  .strict()
  .openapi("CreateJoinRequest");
export type CreateJoinRequestInput = z.input<typeof CreateJoinRequestSchema>;

export const JoinOutcomeSchema = z
  .object({
    items: z.array(
      z.object({
        personId: z.uuid(),
        /** member: joined at once (open club); pending: the club decides. */
        result: z.enum(["member", "pending"]),
        joinRequestId: z.uuid().nullable(),
      }),
    ),
  })
  .openapi("JoinOutcome");
export type JoinOutcome = z.infer<typeof JoinOutcomeSchema>;

const joinRequestFields = {
  id: z.uuid(),
  status: z.enum(JOIN_REQUEST_STATUSES),
  message: z.string().nullable(),
  preferredGroupIds: z.array(z.uuid()),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  decisionMessage: z.string().nullable(),
};

export const MyJoinRequestsSchema = z
  .object({
    items: z.array(
      z.object({
        ...joinRequestFields,
        club: z.object({ id: z.uuid(), name: z.string() }),
        person: PersonSummarySchema,
      }),
    ),
  })
  .openapi("MyJoinRequests");
export type MyJoinRequests = z.infer<typeof MyJoinRequestsSchema>;

/**
 * Where the caller and their wards stand in queues (P1.6b; read-only, P1.10
 * adds accepting and withdrawing): open waiting-list entries with their place,
 * and pending join requests with the groups they ask for.
 */
export const MyWaitlistsSchema = z
  .object({
    entries: z.array(
      z.object({
        id: z.uuid(),
        person: PersonSummarySchema,
        club: z.object({ id: z.uuid(), name: z.string() }),
        group: z.object({ id: z.uuid(), name: z.string() }),
        status: z.enum(WAITLIST_STATUSES),
        /** 1 = next; null while an offer is out. */
        position: z.number().int().nullable(),
        waiting: z.number().int(),
        queuedAt: z.iso.datetime(),
        offerExpiresAt: z.iso.datetime().nullable(),
        /** Why a closed entry closed (P1.10b; closed entries of the last 12 months). */
        closedReason: z.enum(WAITLIST_CLOSED_REASONS).nullable().optional(),
        decidedAt: z.iso.datetime().nullable().optional(),
        /** The club's time zone, for the offer's deadline (P1.10b). */
        clubTimeZone: z.string().optional(),
        /** The caller may accept, decline or withdraw (themselves, or a ward they act for). */
        canAct: z.boolean().optional(),
      }),
    ),
    joinRequests: z.array(
      z.object({
        id: z.uuid(),
        person: PersonSummarySchema,
        club: z.object({ id: z.uuid(), name: z.string() }),
        preferredGroups: z.array(z.object({ id: z.uuid(), name: z.string() })),
        createdAt: z.iso.datetime(),
      }),
    ),
  })
  .openapi("MyWaitlists");
export type MyWaitlists = z.infer<typeof MyWaitlistsSchema>;

export const JoinRequestListSchema = z
  .object({
    items: z.array(
      z.object({
        ...joinRequestFields,
        person: PersonSummarySchema,
        /** Null when the applicant applied themselves, or the requester is hidden. */
        requestedBy: PersonSummarySchema.nullable(),
        preferredGroups: z.array(z.object({ id: z.uuid(), name: z.string() })),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("JoinRequestList");
export type JoinRequestList = z.infer<typeof JoinRequestListSchema>;

export const JoinRequestQuerySchema = z.object({
  status: z.enum(JOIN_REQUEST_STATUSES).default("pending"),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const JoinRequestParamsSchema = z.object({ clubId: z.uuid(), joinRequestId: z.uuid() });
export const MyJoinRequestParamsSchema = z.object({ joinRequestId: z.uuid() });

export const JoinRequestDecisionSchema = DecisionSchema.extend({
  membershipType: z.enum(MEMBERSHIP_TYPES).optional(),
})
  .strict()
  .openapi("JoinRequestDecision");
export type JoinRequestDecisionInput = z.infer<typeof JoinRequestDecisionSchema>;

// --- Invitations ---------------------------------------------------------

/** 8 characters without look-alikes (no 0/O, 1/I/L). */
export const INVITATION_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const InvitationCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .transform((v) => v.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/));

/** At most this many groups in one invitation (P1.15 A4). */
export const INVITATION_GROUPS_MAX = 50;

/** A group the invitation adds to; without a role, the club's participant role. */
export const InvitationGroupInputSchema = z
  .object({ groupId: z.uuid(), roleId: z.uuid().optional() })
  .strict()
  .openapi("InvitationGroupInput");

const invitationPresets = {
  /** One group (older clients); `groups` is the newer form (P1.15 A4). */
  groupId: z.uuid().optional(),
  /** Only club managers may preset a role. */
  rolePreset: z.enum(CLUB_ROLES).optional(),
  /** Several groups, each with a group role (P1.15 A4); one row per group. */
  groups: z
    .array(InvitationGroupInputSchema)
    .max(INVITATION_GROUPS_MAX)
    .refine((rows) => new Set(rows.map((r) => r.groupId)).size === rows.length, {
      message: "one row per group",
    })
    .optional(),
  /** A club role to give (club managers with a second factor), by ID (P1.15 A4). */
  clubRoleId: z.uuid().optional(),
  expiresInDays: z.number().int().min(1).max(90).default(14),
};

export const CreateInvitationSchema = z
  .discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("email"),
        email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
        ...invitationPresets,
      })
      .strict(),
    z
      .object({
        kind: z.literal("link"),
        maxUses: z.number().int().min(1).max(1000).optional(),
        ...invitationPresets,
      })
      .strict(),
    z
      .object({
        kind: z.literal("code"),
        maxUses: z.number().int().min(1).max(1000).optional(),
        ...invitationPresets,
      })
      .strict(),
  ])
  .openapi("CreateInvitation");
export type CreateInvitationInput = z.input<typeof CreateInvitationSchema>;

export const INVITATION_STATES = ["active", "expired", "revoked", "used_up"] as const;

export const InvitationSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(INVITATION_KINDS),
    state: z.enum(INVITATION_STATES),
    /** Email invitations: the address it was sent to. */
    email: z.string().nullable(),
    groupId: z.uuid().nullable(),
    rolePreset: z.enum(CLUB_ROLES).nullable(),
    /** The groups it adds to, each with its group role (P1.15 A4; `groupId` included). */
    groups: z.array(z.object({ groupId: z.uuid(), roleId: z.uuid() })),
    /** The club role it gives (P1.15 A4; also set for a `rolePreset`). */
    clubRoleId: z.uuid().nullable(),
    expiresAt: z.iso.datetime(),
    maxUses: z.number().int().nullable(),
    uses: z.number().int(),
    createdAt: z.iso.datetime(),
    createdBy: PersonSummarySchema.nullable(),
    /** Email invitations: whether the email is sent (ADR 0075). */
    delivery: z.enum(MAIL_DELIVERIES).nullable().optional(),
    /**
     * The link of an active email invitation whose email is not sent, to pass
     * on by hand; it works only with the invited address. Else null.
     */
    url: z.string().nullable().optional(),
    /** Sent by the installation's operators, never which one (P3.26). */
    byOperator: z.boolean().default(false),
  })
  .openapi("Invitation");
export type InvitationResponse = z.infer<typeof InvitationSchema>;

export const InvitationListSchema = z
  .object({ items: z.array(InvitationSchema), nextCursor: z.uuid().nullable() })
  .openapi("InvitationList");
export type InvitationList = z.infer<typeof InvitationListSchema>;

/**
 * The secret is returned once, at creation (links and codes; email
 * invitations are mailed, and have a link here only when they are not:
 * `invitation.delivery`).
 */
export const InvitationCreatedSchema = z
  .object({
    invitation: InvitationSchema,
    url: z.string().nullable(),
    code: z.string().nullable(),
  })
  .openapi("InvitationCreated");
export type InvitationCreated = z.infer<typeof InvitationCreatedSchema>;

export const InvitationParamsSchema = z.object({ clubId: z.uuid(), invitationId: z.uuid() });

const invitationSecret = {
  token: z.string().trim().min(20).max(100).optional(),
  code: InvitationCodeSchema.optional(),
};
const exactlyOne = (v: { token?: string | undefined; code?: string | undefined }) =>
  (v.token === undefined) !== (v.code === undefined);

export const InvitationLookupQuerySchema = z
  .object(invitationSecret)
  .refine(exactlyOne, { message: "token or code" });

/** A role as the invitation shows it: names per language, or the template's (P1.15 A4). */
export const InvitationRoleSchema = z
  .object({
    id: z.uuid(),
    templateKey: z.string().nullable(),
    names: z.record(z.string(), z.string()).nullable(),
  })
  .openapi("InvitationRole");

export const InvitationLookupSchema = z
  .object({
    clubId: z.uuid(),
    clubName: z.string(),
    /** The club's language: the invitation is shown in it, with English below. */
    clubLocale: z.string().optional(),
    kind: z.enum(INVITATION_KINDS),
    /** The groups accepting adds to, with their roles (P1.15 A4). */
    groups: z
      .array(z.object({ groupId: z.uuid(), groupName: z.string(), role: InvitationRoleSchema }))
      .default([]),
    /** The club role accepting gives, if any. */
    clubRole: InvitationRoleSchema.nullable().default(null),
    /** The first day it can be accepted, when it must wait (P3.26, ADR 0084). */
    acceptableFrom: z.iso.date().nullable().default(null),
  })
  .openapi("InvitationLookup");
export type InvitationLookup = z.infer<typeof InvitationLookupSchema>;

/**
 * What the caller may put in an invitation (P1.15 A4): the club's active
 * groups they may invite to, each with the group roles they may give there
 * (the participant role first), their own groups marked; the club's group
 * roles; and the club roles they may give (club managers).
 */
export const InvitationOptionsSchema = z
  .object({
    groups: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        kind: z.enum(GROUP_KINDS),
        /** The caller owns it or belongs to it (listed first). */
        own: z.boolean(),
        roleIds: z.array(z.uuid()),
      }),
    ),
    groupRoles: z.array(InvitationRoleSchema),
    participantRoleId: z.uuid().nullable(),
    clubRoles: z.array(InvitationRoleSchema),
    /** May invite to the club without a group (not group owners). */
    clubWide: z.boolean(),
  })
  .openapi("InvitationOptions");
export type InvitationOptions = z.infer<typeof InvitationOptionsSchema>;

export const AcceptInvitationSchema = z
  .object(invitationSecret)
  .strict()
  .refine(exactlyOne, { message: "token or code" })
  .openapi("AcceptInvitation");
export type AcceptInvitationInput = z.infer<typeof AcceptInvitationSchema>;

export const InvitationAcceptedSchema = z
  .object({ clubId: z.uuid(), clubName: z.string(), alreadyMember: z.boolean() })
  .openapi("InvitationAccepted");
export type InvitationAccepted = z.infer<typeof InvitationAcceptedSchema>;

// --- Club managers -------------------------------------------------------

export const ManagerListSchema = z
  .object({
    items: z.array(z.object({ person: PersonSummarySchema, since: z.iso.datetime() })),
  })
  .openapi("ManagerList");
export type ManagerList = z.infer<typeof ManagerListSchema>;

export const AppointManagerSchema = z
  .object({ personId: z.uuid() })
  .strict()
  .openapi("AppointManager");

export const ReassignManagerSchema = z
  .object({
    personId: z.uuid(),
    /** The club's documented request (e.g. board minutes), recorded in the audit event. */
    reason: z.string().trim().min(10).max(1000),
    explanation: OperatorExplanationSchema,
  })
  .strict()
  .openapi("ReassignManager");
export type ReassignManagerInput = z.infer<typeof ReassignManagerSchema>;

export const ManagerParamsSchema = z.object({ clubId: z.uuid(), personId: z.uuid() });

export const ProposeHandoverSchema = z
  .object({ toPersonId: z.uuid() })
  .strict()
  .openapi("ProposeHandover");

export const HandoverSchema = z
  .object({
    id: z.uuid(),
    club: z.object({ id: z.uuid(), name: z.string() }),
    from: PersonSummarySchema.nullable(),
    to: PersonSummarySchema.nullable(),
    status: z.enum(HANDOVER_STATUSES),
    expiresAt: z.iso.datetime(),
  })
  .openapi("Handover");
export type HandoverResponse = z.infer<typeof HandoverSchema>;

export const MyHandoversSchema = z
  .object({ incoming: z.array(HandoverSchema), outgoing: z.array(HandoverSchema) })
  .openapi("MyHandovers");
export type MyHandovers = z.infer<typeof MyHandoversSchema>;

export const HandoverParamsSchema = z.object({ handoverId: z.uuid() });
