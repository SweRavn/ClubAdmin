// SPDX-License-Identifier: AGPL-3.0-only
// Input schemas of the core domain services (people, accounts, clubs, groups,
// memberships, guardianships). The API endpoints (P0.7 and later) use the same
// schemas, so validation and OpenAPI stay in one place.

import { ProfileFieldPatchSchema } from "../profiles/fields.ts";
import { ProfileReferenceSchema } from "../profiles/reference.ts";
import { PUBLIC_POST_APPROVAL, PUBLIC_SQUADS } from "../public-pages/items.ts";
import { z } from "../zod.ts";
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
} from "./core.ts";

const name = z.string().trim().min(1).max(100);
const countryCode = z.string().regex(/^[A-Z]{2}$/, "ISO 3166-1 alpha-2 country code");

/** Normalised login email: trimmed and lower-cased (ADR 0020). */
export const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/**
 * What happens to an email this installation is asked to send (ADR 0075):
 * `withheld`: a test server that does not send to the address; `off`: no
 * mail server is configured. In both cases the API also returns the link the
 * email would have carried, to pass on by hand.
 */
export const MAIL_DELIVERIES = ["sent", "withheld", "off"] as const;
export type MailDelivery = (typeof MAIL_DELIVERIES)[number];

/** An email that is not sent, with its link when there is one; only for the person who caused it. */
export const UndeliveredEmailSchema = z
  .object({
    email: z.string(),
    delivery: z.enum(MAIL_DELIVERIES),
    url: z.string().nullable(),
  })
  .openapi("UndeliveredEmail");
export type UndeliveredEmail = z.infer<typeof UndeliveredEmailSchema>;

export const PostalAddressSchema = z.object({
  street: z.string().trim().min(1).max(200),
  postalCode: z.string().trim().min(1).max(20),
  city: z.string().trim().min(1).max(100),
  country: countryCode,
});

export const PhoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{5,20}$/, "phone number");

/** A personal identity number with the country whose format it uses. */
export const PersonalIdentityNumberInputSchema = z.object({
  country: countryCode,
  value: z.string().trim().min(1).max(20),
});

export const CreatePersonSchema = z.object({
  givenName: name,
  familyName: name,
  birthDate: z.iso.date(),
  gender: z.enum(GENDERS).nullish(),
  personalIdentityNumber: PersonalIdentityNumberInputSchema.nullish(),
  phone: PhoneSchema.nullish(),
  address: PostalAddressSchema.nullish(),
  protectedIdentity: z.boolean().default(false),
});
export type CreatePersonInput = z.input<typeof CreatePersonSchema>;

/** Sign-up: the identity provider knows the name, not the birth date (asked in onboarding, P1.1). */
export const SignUpPersonSchema = CreatePersonSchema.extend({ birthDate: z.iso.date().nullish() });
export type SignUpPersonInput = z.input<typeof SignUpPersonSchema>;

export const UpdatePersonSchema = CreatePersonSchema.omit({ protectedIdentity: true })
  .partial()
  .strict();
export type UpdatePersonInput = z.input<typeof UpdatePersonSchema>;

/** At most this many administrators are invited when a club is created. */
export const CLUB_ADMINISTRATORS_MAX = 20;

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lower-case letters, digits and single hyphens");

export const CreateClubSchema = z.object({
  name: z.string().trim().min(2).max(200),
  shortName: z.string().trim().min(1).max(20).nullish(),
  slug,
  country: countryCode,
  /** Defaults from the country pack when not given. */
  defaultLocale: z.string().min(2).max(20).optional(),
  timeZone: z.string().min(1).max(64).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  joinPolicy: z.enum(JOIN_POLICIES).optional(),
  organizationNumber: z.string().trim().max(30).nullish(),
  /**
   * The second administrator (P1.15 A3): invited to the club manager role
   * when the club is created. A club opens for members when it has two.
   */
  secondAdministratorEmail: EmailSchema.optional(),
  /**
   * More administrators, invited in the same way (the newer form of
   * `secondAdministratorEmail`; both may be given, each address is invited
   * once). parseEmailList reads the text a person types.
   */
  administratorEmails: z.array(EmailSchema).max(CLUB_ADMINISTRATORS_MAX).optional(),
  /**
   * The club type whose roles the club gets (P1.15 B); without it the
   * country pack's default type, else the built-in one.
   */
  clubTypeId: z.uuid().optional(),
});
export type CreateClubInput = z.input<typeof CreateClubSchema>;

/** An IANA time zone this runtime knows ("Europe/Stockholm"). */
export const isTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const UpdateClubSettingsSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    shortName: z.string().trim().min(1).max(20).nullable(),
    defaultLocale: z.string().min(2).max(20),
    timeZone: z.string().min(1).max(64).refine(isTimeZone, "unknown time zone"),
    /** The club's contact address (P1.6b). */
    email: z.email().max(254).nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    organizationNumber: z.string().trim().max(30).nullable(),
    federationIds: z.record(z.string(), z.string().max(100)),
    address: PostalAddressSchema.nullable(),
    joinPolicy: z.enum(JOIN_POLICIES),
    ownersCanAppointCoOwners: z.boolean(),
    groupOwnersAdmitToClub: z.boolean(),
    /** Children's pictures only to the child, their guardians and their groups' leaders (P3.3). */
    hideMinorPictures: z.boolean(),
    /** Members and parents write to a group's leaders in one chat (P3.33, ADR 0047). */
    writeToLeaders: z.boolean(),
    /** "Done" in attendance tells the parents of a child who did not come (P3.33, ADR 0035). */
    absenceNotices: z.boolean(),
    /** Match documentation (P3.22): coaches record line-ups and playing time. */
    matchPlayingTime: z.boolean(),
    /** Coaches take spoken and written notes at matches. */
    matchNotes: z.boolean(),
    /** Coaches and team managers keep the score. */
    matchScore: z.boolean(),
    /** Public club pages (P3.11): whose squads teams may show, who approves posts, how long children are named. */
    publicSquads: z.enum(PUBLIC_SQUADS),
    publicPostApproval: z.enum(PUBLIC_POST_APPROVAL),
    publicChildrenMonths: z.number().int().min(1).max(36),
    /** Days after an activity during which its leaders record attendance (P1.5). */
    attendanceLockDays: z.number().int().min(1).max(365),
    /** Months after an activity that its answers and attendance are kept (at least 12). */
    attendanceRetentionMonths: z.number().int().min(12).max(120),
    /** Board settings (P1.8a): changed only through a recorded decision (club-settings.ts). */
    formerMemberRetentionMonths: z.number().int().min(6).max(120),
    consentPurposes: z.array(z.enum(CONSENT_PURPOSES)).max(CONSENT_PURPOSES.length),
    consentReconfirmOnNewVersion: z.boolean(),
    /** Mileage reimbursement (P2.5): minor units per km; none: off (a board setting). */
    mileageRate: z.number().int().min(0).max(100_000).nullable(),
    /** Where members send privacy questions (P1.8a). */
    privacyContactEmail: z.email().max(254).nullable(),
    /** The months the clothing sizes are checked (P2.11); null: the country's. */
    sizeCheckMonths: z.array(z.number().int().min(1).max(12)).min(1).max(2).nullable(),
    /** From this age a child is asked about their sizes, not the guardians; null: the country's. */
    sizeCheckChildAge: z.number().int().min(13).max(18).nullable(),
  })
  .partial()
  .strict();
export type UpdateClubSettingsInput = z.input<typeof UpdateClubSettingsSchema>;

export const CLUB_PHONE_NUMBERS_MAX = 10;

/** The club's phone numbers, in the order shown (P1.6b): the whole list at once. */
export const SetClubPhoneNumbersSchema = z
  .object({
    numbers: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(60),
            number: z
              .string()
              .trim()
              .min(3)
              .max(40)
              .regex(/^[+0-9 ()-]+$/, "digits, spaces, +, - and ()"),
          })
          .strict(),
      )
      .max(CLUB_PHONE_NUMBERS_MAX),
  })
  .strict()
  .openapi("SetClubPhoneNumbersRequest");
export type SetClubPhoneNumbersInput = z.input<typeof SetClubPhoneNumbersSchema>;

const year = z.number().int().min(1900).max(2200);

const groupFields = {
  name: z.string().trim().min(1).max(100),
  kind: z.enum(GROUP_KINDS),
  parentGroupId: z.uuid().nullable(),
  /** Accepted and ignored: the sport is the profile's (ADR 0073). Older apps send it. */
  sport: z.string().trim().max(50).nullable().openapi({
    deprecated: true,
    description: "Ignored. The sport comes from the group's activity profile.",
  }),
  birthYearFrom: year.nullable(),
  birthYearTo: year.nullable(),
  genderCategory: z.enum(GENDER_CATEGORIES).nullable(),
  level: z.string().trim().max(50).nullable(),
  capacity: z.number().int().min(0).max(10_000).nullable(),
  admissionMode: z.enum(ADMISSION_MODES),
  waitlistVisiblePublicly: z.boolean(),
  offerReplyDays: z.number().int().min(1).max(60),
  /** Free places go to the next in line by the worker (P1.10b). */
  waitlistAutoOffer: z.boolean(),
  /** Adapted activities, parasport (P2.7): grant reports count its members as such. */
  adapted: z.boolean(),
  /** Guests are in the group's default chat channel (P2.10; default off). */
  guestsInChannel: z.boolean(),
};

export const CreateGroupSchema = z
  .object({
    ...groupFields,
    /** What the group does (ADR 0073); left out or null: as the group above it, or the club. */
    profile: ProfileReferenceSchema.nullable(),
  })
  .partial()
  .required({ name: true, kind: true })
  .strict();
export type CreateGroupInput = z.input<typeof CreateGroupSchema>;

export const UpdateGroupSchema = z
  .object({ ...groupFields, /** The profile's details (P3.23). */ fields: ProfileFieldPatchSchema })
  .partial()
  .strict();
export type UpdateGroupInput = z.input<typeof UpdateGroupSchema>;

export const ClubRoleSchema = z.enum(CLUB_ROLES);
export const GroupFunctionSchema = z.enum(GROUP_FUNCTIONS);
export const MembershipTypeSchema = z.enum(MEMBERSHIP_TYPES);
export const GuardianshipKindSchema = z.enum(GUARDIANSHIP_KINDS);
export const GuardianshipRightsSchema = z
  .array(z.enum(GUARDIANSHIP_RIGHTS))
  .max(GUARDIANSHIP_RIGHTS.length);
export const EmploymentTypeSchema = z.enum(EMPLOYMENT_TYPES);

export const UpdateClubProfileSchema = z
  .object({
    sharedFields: z.array(z.enum(SHAREABLE_PERSON_FIELDS)),
    emergencyContacts: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(100),
          phone: PhoneSchema,
          relation: z.string().trim().max(50).optional(),
        }),
      )
      .max(5),
    notes: z.string().max(5000).nullable(),
  })
  .partial()
  .strict();
export type UpdateClubProfileInput = z.input<typeof UpdateClubProfileSchema>;
