// SPDX-License-Identifier: AGPL-3.0-only
// Request parameters and responses of the read endpoints (P0.7). People
// appear only as PersonSummary (or an ActorReference), produced by the
// PersonPresenter (ADR 0022).

import { PersonSummarySchema } from "../auth/schemas.ts";
import { ClubLookSchema } from "../look/schemas.ts";
import { PERMISSIONS } from "../permissions.ts";
import { FieldValuesSchema } from "../profiles/fields.ts";
import { GroupProfileSchema } from "../profiles/schemas.ts";
import { z } from "../zod.ts";
import {
  ADMISSION_MODES,
  CLUB_ROLES,
  CLUB_STATUSES,
  GENDER_CATEGORIES,
  GENDERS,
  GROUP_FUNCTIONS,
  GROUP_KINDS,
  GUARDIANSHIP_KINDS,
  GUARDIANSHIP_RIGHTS,
  JOIN_POLICIES,
  MEMBERSHIP_STATUSES,
  MEMBERSHIP_TYPES,
} from "./core.ts";
import { ProtectionStateSchema } from "./protection.ts";
import { PostalAddressSchema } from "./schemas.ts";

export const ClubParamsSchema = z.object({ clubId: z.uuid() });
export const GroupParamsSchema = z.object({ groupId: z.uuid() });
export const PersonParamsSchema = z.object({ personId: z.uuid() });
export const PersonQuerySchema = z.object({
  /** The club whose view of the person is read; without it only the person and their guardians see the profile. */
  clubId: z.uuid().optional(),
});

/** Keyset pagination: `cursor` is the `nextCursor` of the previous page (an ID, never data). */
export const PageQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

/**
 * Who did something, in history and audit views: a hidden protected person
 * is only "protected". Clients treat unknown kinds as "system" (ADR 0029).
 */
export const ActorReferenceSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("person"), person: PersonSummarySchema }),
    z.object({ kind: z.literal("protected") }),
    /** A background job (P1.9: the job's name, e.g. attendance:retention), migration or the database. */
    z.object({ kind: z.literal("system"), job: z.string().optional() }),
    /** A person whose data was erased (P1.9: "Deleted user"). */
    z.object({ kind: z.literal("erased") }),
    /** A platform operator (support access), never named (P1.9). */
    z.object({ kind: z.literal("operator") }),
  ])
  .openapi("ActorReference");
export type ActorReference = z.infer<typeof ActorReferenceSchema>;

export const ClubSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    shortName: z.string().nullable(),
    slug: z.string(),
    country: z.string(),
    logo: z.string().nullable(),
  })
  .openapi("ClubSummary");

export const ClubSchema = ClubSummarySchema.extend({
  defaultLocale: z.string(),
  timeZone: z.string(),
  currency: z.string(),
  status: z.enum(CLUB_STATUSES),
  joinPolicy: z.enum(JOIN_POLICIES),
}).openapi("Club");
export type ClubResponse = z.infer<typeof ClubSchema>;

/** A club with its managers (GET /clubs/{clubId}). */
export const ClubDetailSchema = ClubSchema.extend({
  managers: z.array(PersonSummarySchema),
  /** The club's colours and logo (ADR 0092). Absent from older servers. */
  look: ClubLookSchema.optional(),
  /** Contact details (P1.6b), for people related to the club. */
  email: z.string().nullable().optional(),
  organizationNumber: z.string().nullable().optional(),
  address: PostalAddressSchema.nullable().optional(),
  phoneNumbers: z
    .array(z.object({ id: z.uuid(), label: z.string(), number: z.string() }))
    .optional(),
  /** How groups are run (P1.10a): owners appoint co-owners; owners admit new club members (P1.10b). */
  groupSettings: z
    .object({ ownersCanAppointCoOwners: z.boolean(), groupOwnersAdmitToClub: z.boolean() })
    .optional(),
  /** Profile pictures (P3.3): children's pictures only to the child, guardians and their leaders. */
  pictureSettings: z.object({ hideMinorPictures: z.boolean() }).optional(),
  /** Chat (P3.33): members and parents write to a group's leaders in one chat. */
  chatSettings: z.object({ writeToLeaders: z.boolean() }).optional(),
  /** Attendance (P3.33): "Done" tells the parents of a child who did not come. */
  attendanceSettings: z.object({ absenceNotices: z.boolean() }).optional(),
  /** Match documentation (P3.22): which tools the club uses. */
  matchSettings: z
    .object({ matchPlayingTime: z.boolean(), matchNotes: z.boolean(), matchScore: z.boolean() })
    .optional(),
  /** Clothing sizes (P2.11): the club's months and child age, null where the country's apply. */
  sizeCheck: z
    .object({
      months: z.array(z.number().int()).nullable(),
      childAge: z.number().int().nullable(),
      countryMonths: z.array(z.number().int()),
      countryChildAge: z.number().int(),
    })
    .optional(),
}).openapi("ClubDetail");
export type ClubDetail = z.infer<typeof ClubDetailSchema>;

export const MyClubsSchema = z
  .object({
    clubs: z.array(
      z.object({
        club: ClubSummarySchema.extend({
          defaultLocale: z.string(),
          timeZone: z.string(),
          /** The club's colours and logo (ADR 0092). Absent from older servers. */
          look: ClubLookSchema.optional(),
        }),
        /** Null when the person holds a role or employment without a membership. */
        membership: z
          .object({
            status: z.enum(MEMBERSHIP_STATUSES),
            membershipType: z.enum(MEMBERSHIP_TYPES),
          })
          .nullable(),
        roles: z.array(z.enum(CLUB_ROLES)),
        /**
         * Club-level permissions the caller holds in the club (for showing
         * navigation; the API still checks every request). Permissions that
         * need a second factor are listed even without one.
         */
        permissions: z.array(z.enum(PERMISSIONS)),
      }),
    ),
  })
  .openapi("MyClubs");
export type MyClubs = z.infer<typeof MyClubsSchema>;

export const MyWardsSchema = z
  .object({
    wards: z.array(
      z.object({
        person: PersonSummarySchema,
        kind: z.enum(GUARDIANSHIP_KINDS),
        rights: z.array(z.enum(GUARDIANSHIP_RIGHTS)),
        /** Full guardians only (P1.3). */
        birthDate: z.iso.date().nullable().optional(),
        /** Clubs the ward is an active or paused member of. */
        clubs: z.array(z.object({ id: z.uuid(), name: z.string() })).optional(),
        /** Full guardians only: the ward has their own login. */
        hasLogin: z.boolean().optional(),
        /** Full guardians only (P1.12): the ward's global protected identity flag. */
        protectedIdentity: z.boolean().optional(),
        /** Full guardians only: from which age "Give own login" is possible (the strictest country pack). */
        ownLoginFromAge: z.number().int().optional(),
      }),
    ),
  })
  .openapi("MyWards");
export type MyWards = z.infer<typeof MyWardsSchema>;

export const GroupSchema = z
  .object({
    id: z.uuid(),
    clubId: z.uuid(),
    parentGroupId: z.uuid().nullable(),
    kind: z.enum(GROUP_KINDS),
    name: z.string(),
    /** The sport of the profile that applies: the group's, one above it, or the club's. */
    sport: z.string().nullable(),
    birthYearFrom: z.number().int().nullable(),
    birthYearTo: z.number().int().nullable(),
    genderCategory: z.enum(GENDER_CATEGORIES).nullable(),
    level: z.string().nullable(),
    capacity: z.number().int().nullable(),
    admissionMode: z.enum(ADMISSION_MODES),
    archived: z.boolean(),
    /** Adapted activities, parasport (P2.7). */
    adapted: z.boolean(),
    /** Guests are in the group's default chat channel (P2.10). */
    guestsInChannel: z.boolean().optional(),
  })
  .openapi("Group");
export type GroupResponse = z.infer<typeof GroupSchema>;

/** A group with its owners (GET /groups/{groupId}). */
export const GroupDetailSchema = GroupSchema.extend({
  owners: z.array(PersonSummarySchema),
  /** The viewer may edit, archive and delete it (group.update; P1.6b). */
  canManage: z.boolean().optional(),
  /** Never used (no memberships, activities, events or waiting-list entries): it can be deleted. */
  deletable: z.boolean().optional(),
  /**
   * The places today (P1.10a): this season's capacity of the group, else its
   * own; null is unlimited. For those who may edit the group.
   */
  effectiveCapacity: z.number().int().nullable().optional(),
  /** Places taken: open `member` functions (leaders never count). For those who may edit the group. */
  occupied: z.number().int().optional(),
  /** The viewer adds and ends members (group.members.manage, P1.10a). */
  canManageMembers: z.boolean().optional(),
  /** The viewer appoints and removes owners (group.owners.manage, P1.10a). */
  canManageOwners: z.boolean().optional(),
  /** Waiting-list settings (P1.10b), for those who may edit the group. */
  waitlistVisiblePublicly: z.boolean().optional(),
  offerReplyDays: z.number().int().optional(),
  waitlistAutoOffer: z.boolean().optional(),
  /** People waiting (P1.10b; protected applicants count too). */
  waitingCount: z.number().int().optional(),
  /** The viewer runs the waiting list (group.waitlist.manage, P1.10b). */
  canManageWaitlist: z.boolean().optional(),
  /** The viewer sees the group's sizes and numbers (group.sizes.read, P2.11). */
  canReadSizes: z.boolean().optional(),
  /** The viewer sees the group's dietary needs (group.dietary.read, P3.4). */
  canReadDietary: z.boolean().optional(),
  /**
   * The viewer may see whether the players' training fees are paid
   * (group.fees.read, P3.7); the club decides whether leaders see it.
   */
  canReadFees: z.boolean().optional(),
  /**
   * The viewer reads the group's team cash desk (group.cash_desk.read or
   * the club's, P3.8), and keeps it (group.cash_desk.manage or the
   * treasurer's); whether the group has a desk, its page says.
   */
  canReadCashDesk: z.boolean().optional(),
  canManageCashDesk: z.boolean().optional(),
  /** The viewer follows up the group's budget (group.budget.read), and fills in its lines (P3.10). */
  canReadBudget: z.boolean().optional(),
  /** May install automations for this group alone (P3.10). */
  canManageAutomations: z.boolean().optional(),
  /** The viewer decides what the team shows to everyone (group.public_page.manage, P3.11). */
  canManagePublicPage: z.boolean().optional(),
  canManageBudget: z.boolean().optional(),
  /** The viewer documents the team's matches and sees playing time (group.playing_time.manage, P3.22). */
  canManagePlayingTime: z.boolean().optional(),
  /** The viewer gives the group's badges (group.badges.award; the profile has the tool, P3.23). */
  canGiveBadges: z.boolean().optional(),
  /** The viewer gives jersey numbers (group.jersey_numbers.manage, P2.11). */
  canSetJerseyNumbers: z.boolean().optional(),
  /** Its activity profile as it applies (P3.23): words, kinds, fields and tools. */
  profile: GroupProfileSchema.optional(),
  /** The profile's details about the group, by the field's key. */
  fieldValues: FieldValuesSchema.optional(),
  /** The viewer may move the group (group.move; the new parent is checked too, P3.20). */
  canMove: z.boolean().optional(),
  /** The viewer sees a section's or collection's reached members (P3.20). */
  canReadReachedMembers: z.boolean().optional(),
  /** The viewer sees a section's or collection's money summary (P3.20). */
  canReadMoneySummary: z.boolean().optional(),
}).openapi("GroupDetail");
export type GroupDetail = z.infer<typeof GroupDetailSchema>;

const MyGroupSchema = z.object({
  group: GroupSchema,
  club: z.object({ id: z.uuid(), name: z.string() }),
  functions: z.array(z.enum(GROUP_FUNCTIONS)),
});

export const MyGroupsSchema = z
  .object({
    /** The caller's groups (the ward's, with X-On-Behalf-Of). */
    groups: z.array(MyGroupSchema),
    /** The groups of the caller's wards (empty when acting on behalf). */
    wards: z.array(z.object({ personId: z.uuid(), groups: z.array(MyGroupSchema) })),
  })
  .openapi("MyGroups");
export type MyGroups = z.infer<typeof MyGroupsSchema>;

export const GroupListSchema = z
  .object({ items: z.array(GroupSchema), nextCursor: z.uuid().nullable() })
  .openapi("GroupList");
export type GroupList = z.infer<typeof GroupListSchema>;

export const GroupMemberListSchema = z
  .object({
    items: z.array(
      z.object({
        person: PersonSummarySchema,
        functions: z.array(z.enum(GROUP_FUNCTIONS)),
        /** Each open function with its ID, for those who end them (group.members.manage, P1.10a). */
        memberships: z
          .array(
            z.object({
              id: z.uuid(),
              function: z.enum(GROUP_FUNCTIONS),
              /** The club's group role of this membership (P3.2: shown and changed in the app). */
              roleId: z.uuid().optional(),
            }),
          )
          .optional(),
        /** Only a guest of the group (a guest role, P2.10): takes part, takes no place. */
        guest: z.boolean().optional(),
        /** The profile's details about the member (P3.23), those the viewer may read. */
        fieldValues: FieldValuesSchema.optional(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
    /** All active members, including those the viewer does not see (an aggregate, ADR 0022). */
    totalCount: z.number().int(),
  })
  .openapi("GroupMemberList");
export type GroupMemberList = z.infer<typeof GroupMemberListSchema>;

/**
 * A person as seen by the viewer. Fields are left out when the viewer's
 * relationship does not include them (docs/domain-model.md, "Field visibility").
 */
export const PersonProfileSchema = z
  .object({
    person: PersonSummarySchema,
    birthDate: z.iso.date().nullable().optional(),
    gender: z.enum(GENDERS).nullable().optional(),
    phone: z.string().nullable().optional(),
    address: PostalAddressSchema.nullable().optional(),
    club: z
      .object({
        clubId: z.uuid(),
        memberNumber: z.number().int().optional(),
        membership: z
          .object({
            status: z.enum(MEMBERSHIP_STATUSES),
            membershipType: z.enum(MEMBERSHIP_TYPES),
          })
          .nullable()
          .optional(),
        groups: z
          .array(z.object({ groupId: z.uuid(), functions: z.array(z.enum(GROUP_FUNCTIONS)) }))
          .optional(),
      })
      .optional(),
    guardians: z
      .array(
        z.object({
          person: PersonSummarySchema,
          kind: z.enum(GUARDIANSHIP_KINDS),
          phone: z.string().nullable().optional(),
          /** The guardian's login email, for the club's registrars (P2.7d, ADR 0057). */
          email: z.string().nullable().optional(),
        }),
      )
      .optional(),
    /**
     * The person's login email (null without a login), read-only, for the
     * person, their guardians and the club's registrars (P2.7d, ADR 0057).
     */
    email: z.string().nullable().optional(),
    /**
     * Who changes the phone and address (P2.7d): `self` through
     * PATCH /people/:personId/contact (the person or a guardian acting on
     * their behalf), `club` through PATCH /people/:personId/club-contact
     * with the clubId (registrars, second factor). Absent: neither.
     */
    /**
     * The caller may take the person's picture away in this club (P3.3):
     * as a holder of club.people.pictures.remove, or as a leader of one of
     * the person's groups (the group to use).
     */
    pictureRemoval: z
      .union([
        z.object({ via: z.literal("club") }),
        z.object({ via: z.literal("group"), groupId: z.uuid() }),
      ])
      .optional(),
    contactEditable: z.enum(["self", "club"]).optional(),
    /**
     * P1.12: the protection state, for the person, full guardians and (with
     * `clubId`) club managers; absent for everyone else.
     */
    protection: ProtectionStateSchema.optional(),
    /** Present (true) when views of this profile are logged: the person can see who opened it. */
    viewsLogged: z.boolean().optional(),
  })
  .openapi("PersonProfile");
export type PersonProfile = z.infer<typeof PersonProfileSchema>;
