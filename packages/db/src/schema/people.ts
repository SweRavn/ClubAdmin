// SPDX-License-Identifier: AGPL-3.0-only
// Global tables (no club_id): a person exists once in the system
// (docs/domain-model.md). Row-level security restricts them to the person,
// their guardians and wards, and clubs the person belongs to (migration 0001).

import {
  ADULT_DECISIONS,
  type AdultDecision,
  DATA_EXPORT_STATUSES,
  type DataExportStatus,
  ERASURE_KINDS,
  ERASURE_STATUSES,
  type ErasureKind,
  type ErasureStatus,
  GENDERS,
  GUARDIANSHIP_KINDS,
  GUARDIANSHIP_RIGHTS,
  GUARDIANSHIP_STATUSES,
  type GuardianshipKind,
  type GuardianshipRight,
  type GuardianshipStatus,
} from "@laganda/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { id, oneOf, subsetOf, timestamps, tz } from "./columns.ts";

export interface PostalAddress {
  street: string;
  postalCode: string;
  city: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
}

export const people = pgTable(
  "people",
  {
    id: id(),
    givenName: text().notNull(),
    familyName: text().notNull(),
    /** Unknown for people who signed up themselves until they complete their profile (P1.1). */
    birthDate: date({ mode: "string" }),
    gender: text(),
    /** Ciphertext (envelope encryption, @laganda/server-kit/crypto). */
    personalIdentityNumber: text(),
    /** Keyed blind index of the normalised number, for finding duplicates. */
    personalIdentityNumberHash: text(),
    /** Global protected identity (ADR 0022), set by the person or a guardian. */
    protectedIdentity: boolean().notNull().default(false),
    /** Who turned the global flag on last, and when (P1.12; the removal rule). Cleared when off. */
    protectedIdentitySetByPersonId: uuid().references((): AnyPgColumn => people.id),
    protectedIdentitySetAt: timestamp(tz),
    /** The common profile picture shown (P3.3, ADR 0061); set by the worker when one is ready. */
    pictureId: uuid().references((): AnyPgColumn => personPictures.id, { onDelete: "set null" }),
    phone: text(),
    address: jsonb().$type<PostalAddress>(),
    deceasedAt: timestamp(tz),
    anonymizedAt: timestamp(tz),
    /** No login and no relationship anywhere since (P1.8a); erased after ORPHAN_RETENTION_MONTHS. */
    orphanedSince: timestamp(tz),
    /** Set when this person was merged into another (people_merges). */
    mergedIntoPersonId: uuid().references((): AnyPgColumn => people.id),
    createdByPersonId: uuid().references((): AnyPgColumn => people.id),
    ...timestamps,
  },
  (t) => [
    check("people_protected_no_address", sql`NOT ${t.protectedIdentity} OR ${t.address} IS NULL`),
    check("people_gender", sql`${t.gender} IS NULL OR ${oneOf(t.gender, GENDERS)}`),
    check(
      "people_pin_with_hash",
      sql`(${t.personalIdentityNumber} IS NULL) = (${t.personalIdentityNumberHash} IS NULL)`,
    ),
    check("people_not_merged_into_self", sql`${t.mergedIntoPersonId} <> ${t.id}`),
    index("people_pin_hash_idx")
      .on(t.personalIdentityNumberHash)
      .where(sql`${t.personalIdentityNumberHash} IS NOT NULL`),
    // Duplicate candidates: same birth date and family name.
    index("people_duplicate_idx").on(t.birthDate, sql`lower(${t.familyName})`),
    index("people_created_by_idx").on(t.createdByPersonId),
    // Protected sets per club (PersonVisibility, ADR 0022): few rows.
    index("people_protected_identity_set_by_idx")
      .on(t.protectedIdentitySetByPersonId)
      .where(sql`${t.protectedIdentitySetByPersonId} IS NOT NULL`),
    index("people_protected_idx")
      .on(t.id)
      .where(sql`${t.protectedIdentity}`),
    index("people_orphaned_idx")
      .on(t.orphanedSince)
      .where(sql`${t.orphanedSince} IS NOT NULL`),
  ],
);

/** Login identity, at most one per person (ADR 0020). The only place an email is stored. */
export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    personId: uuid()
      .notNull()
      .references(() => people.id),
    /** Stored normalised (trimmed, lower-case); unique case-insensitively. */
    email: text().notNull(),
    emailVerifiedAt: timestamp(tz).notNull(),
    /** Subject of the identity provider (Zitadel), set on first login (P0.6). */
    idpSubject: text(),
    locale: text(),
    timeZone: text(),
    theme: text(),
    /** The product's own colours in every club too (P3.32). */
    sameColours: boolean().notNull().default(false),
    notificationSettings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** An adult's car-pool defaults (P2.7f): seats, place, note, minutes after the end. */
    carpoolSettings: jsonb().$type<Record<string, unknown>>(),
    /** A new login email waiting for its code (P2.7d, ADR 0057). */
    pendingEmail: text(),
    /** The code is derived from this ID (INVITATION_TOKEN_KEY); a new request gives a new one. */
    pendingEmailId: uuid(),
    pendingEmailExpiresAt: timestamp(tz),
    pendingEmailAttempts: smallint().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("accounts_person_unique").on(t.personId),
    uniqueIndex("accounts_email_unique").on(sql`lower(btrim(${t.email}))`),
    uniqueIndex("accounts_idp_subject_unique").on(t.idpSubject),
    check("accounts_email_normalised", sql`${t.email} = lower(btrim(${t.email}))`),
    check("accounts_email_shape", sql`${t.email} ~ '^[^@\\s]+@[^@\\s]+$'`),
    check(
      "accounts_theme",
      sql`${t.theme} IS NULL OR ${oneOf(t.theme, ["light", "dark", "system"])}`,
    ),
    check(
      "accounts_pending_email_normalised",
      sql`${t.pendingEmail} = lower(btrim(${t.pendingEmail}))`,
    ),
    check(
      "accounts_pending_email_complete",
      sql`(${t.pendingEmail} IS NULL) = (${t.pendingEmailId} IS NULL) AND (${t.pendingEmail} IS NULL) = (${t.pendingEmailExpiresAt} IS NULL)`,
    ),
  ],
);

export const guardianships = pgTable(
  "guardianships",
  {
    id: id(),
    guardianPersonId: uuid()
      .notNull()
      .references(() => people.id),
    wardPersonId: uuid()
      .notNull()
      .references(() => people.id),
    kind: text().$type<GuardianshipKind>().notNull(),
    rights: text().array().$type<GuardianshipRight[]>().notNull(),
    status: text().$type<GuardianshipStatus>().notNull().default("active"),
    validFrom: timestamp(tz).notNull().defaultNow(),
    validTo: timestamp(tz),
    createdByPersonId: uuid().references(() => people.id),
    /** Set by the worker when the ward reaches the country pack's adult age (not ended automatically). */
    wardAdultFlaggedAt: timestamp(tz),
    /** The young person's decision at the adult age (P1.3): kept or ended; null until they decide. */
    adultDecision: text().$type<AdultDecision>(),
    adultDecidedAt: timestamp(tz),
    /** From which age the ward books car-pool seats themselves (P2.5); null: the pack's. */
    carpoolSelfBookingAge: integer(),
    /** Who chose the rights of a relative or contact person (the guardian, the adult ward or the club's registrar). */
    grantedByPersonId: uuid().references(() => people.id),
    /** The club that recorded the link from a paper form (it may end it again; FK in migration 0009). */
    recordedByClubId: uuid(),
    /** A note that written consent exists (paper forms); shown only to the club's administrators, the ward and their guardians. */
    consentNote: text(),
    /** Why a club manager ended a full guardian's guardianship; never in audit events. */
    endedReason: text(),
    /** The worker told this guardian once that the ward may now get their own login. */
    ownLoginAgeNotifiedAt: timestamp(tz),
    ...timestamps,
  },
  (t) => [
    check(
      "guardianships_adult_decision",
      sql`${t.adultDecision} IS NULL OR ${oneOf(t.adultDecision, ADULT_DECISIONS)}`,
    ),
    check(
      "guardianships_adult_decided",
      sql`(${t.adultDecision} IS NULL) = (${t.adultDecidedAt} IS NULL)`,
    ),
    check("guardianships_consent_note_length", sql`char_length(${t.consentNote}) <= 500`),
    check("guardianships_ended_reason_length", sql`char_length(${t.endedReason}) <= 500`),
    check("guardianships_kind", oneOf(t.kind, GUARDIANSHIP_KINDS)),
    check("guardianships_rights", subsetOf(t.rights, GUARDIANSHIP_RIGHTS)),
    check("guardianships_status", oneOf(t.status, GUARDIANSHIP_STATUSES)),
    check("guardianships_not_self", sql`${t.guardianPersonId} <> ${t.wardPersonId}`),
    check("guardianships_valid_period", sql`${t.validTo} IS NULL OR ${t.validTo} > ${t.validFrom}`),
    check(
      "guardianships_ended_has_valid_to",
      sql`(${t.status} = 'ended') = (${t.validTo} IS NOT NULL)`,
    ),
    uniqueIndex("guardianships_open_unique")
      .on(t.guardianPersonId, t.wardPersonId)
      .where(sql`${t.validTo} IS NULL`),
    index("guardianships_ward_idx")
      .on(t.wardPersonId)
      .where(sql`${t.validTo} IS NULL`),
    // Ended ones too: erasure and merging (P3.26).
    index("guardianships_guardian_all_idx").on(t.guardianPersonId, t.validTo),
    index("guardianships_ward_all_idx").on(t.wardPersonId, t.validTo),
  ],
);

/** A guardian invites a co-guardian by email; accepting creates the guardianship. */
export const guardianInvitations = pgTable(
  "guardian_invitations",
  {
    id: id(),
    wardPersonId: uuid()
      .notNull()
      .references(() => people.id),
    invitedByPersonId: uuid()
      .notNull()
      .references(() => people.id),
    /** Where the invitation is sent (normalised). Not linked to any person. */
    email: text().notNull(),
    /** SHA-256 of the secret token in the invitation link. */
    tokenHash: text().notNull(),
    kind: text().$type<GuardianshipKind>().notNull(),
    rights: text().array().$type<GuardianshipRight[]>().notNull(),
    expiresAt: timestamp(tz).notNull(),
    acceptedAt: timestamp(tz),
    acceptedByPersonId: uuid().references(() => people.id),
    guardianshipId: uuid().references(() => guardianships.id),
    revokedAt: timestamp(tz),
    /** Last resend: the link changes (the token is derived from the ID and this time). */
    resentAt: timestamp(tz),
    /**
     * Sent by a club (adding or importing members, P1.3b): the email names the
     * club, and the guardianship is recorded by it. The foreign key is in the
     * migration (clubs are defined after people).
     */
    clubId: uuid(),
    /** The club's consent note for a linked kind, copied to the guardianship. */
    consentNote: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("guardian_invitations_token_unique").on(t.tokenHash),
    index("guardian_invitations_club_idx").on(t.clubId),
    index("guardian_invitations_ward_idx").on(t.wardPersonId),
    check("guardian_invitations_kind", oneOf(t.kind, GUARDIANSHIP_KINDS)),
    check("guardian_invitations_rights", subsetOf(t.rights, GUARDIANSHIP_RIGHTS)),
    check("guardian_invitations_email_normalised", sql`${t.email} = lower(btrim(${t.email}))`),
  ],
);

export interface MovedReference {
  table: string;
  id: string;
  clubId: string | null;
  column: string;
  /** "moved" to the kept person, or "ended" because the kept person already had the same relationship. */
  action: "moved" | "ended";
  /** Values of an ended row before the merge, restored on undo. */
  previous?: Record<string, unknown>;
}

/** Merged duplicates, kept for 30 days so a merge can be undone. */
export const peopleMerges = pgTable(
  "people_merges",
  {
    id: id(),
    keptPersonId: uuid()
      .notNull()
      .references(() => people.id),
    mergedPersonId: uuid()
      .notNull()
      .references(() => people.id),
    mergedByPersonId: uuid().references(() => people.id),
    undoUntil: timestamp(tz).notNull(),
    undoneAt: timestamp(tz),
    undoneByPersonId: uuid().references(() => people.id),
    movedReferences: jsonb().$type<MovedReference[]>().notNull(),
    ...timestamps,
  },
  (t) => [
    index("people_merges_kept_idx").on(t.keptPersonId),
    index("people_merges_merged_idx").on(t.mergedPersonId),
    // "My merges that can still be undone" (P1.3).
    index("people_merges_merged_by_idx").on(t.mergedByPersonId),
  ],
);

/**
 * "Give own login" (ADR 0020): an invitation to an account-less person's own
 * email. Completing sign-up with the token links the new account to the
 * person (P0.6); creating invitations in the UI comes in P1.3.
 */
export const accountInvitations = pgTable(
  "account_invitations",
  {
    id: id(),
    personId: uuid()
      .notNull()
      .references(() => people.id),
    /** Normalised; the account must be created with this (verified) address. */
    email: text().notNull(),
    /** SHA-256 of the secret token in the invitation link. */
    tokenHash: text().notNull(),
    createdByPersonId: uuid()
      .notNull()
      .references(() => people.id),
    expiresAt: timestamp(tz).notNull(),
    acceptedAt: timestamp(tz),
    revokedAt: timestamp(tz),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("account_invitations_token_unique").on(t.tokenHash),
    index("account_invitations_person_idx").on(t.personId),
    check("account_invitations_email_normalised", sql`${t.email} = lower(btrim(${t.email}))`),
  ],
);

/**
 * "Download my data" (P1.8b, ADR 0041): one file per request for the
 * requester or a ward. The row is kept 12 months as the record that the
 * access request was answered; the file goes after seven days.
 */
export const dataExports = pgTable(
  "data_exports",
  {
    id: id(),
    subjectPersonId: uuid()
      .notNull()
      .references(() => people.id),
    requestedByPersonId: uuid()
      .notNull()
      .references(() => people.id),
    status: text().$type<DataExportStatus>().notNull().default("queued"),
    /** data-exports/<id>.zip in the files bucket, once ready. */
    objectKey: text(),
    sizeBytes: bigint({ mode: "number" }),
    /** The language the file is written in (the requester's at the time). */
    locale: text().notNull(),
    readyAt: timestamp(tz),
    expiresAt: timestamp(tz),
    errorCode: text(),
    ...timestamps,
  },
  (t) => [
    check("data_exports_status", oneOf(t.status, DATA_EXPORT_STATUSES)),
    check(
      "data_exports_ready",
      sql`${t.status} <> 'ready' OR (${t.objectKey} IS NOT NULL AND ${t.expiresAt} IS NOT NULL)`,
    ),
    index("data_exports_requester_idx").on(t.requestedByPersonId, t.createdAt.desc()),
    index("data_exports_subject_idx").on(t.subjectPersonId),
    index("data_exports_open_idx")
      .on(t.expiresAt)
      .where(sql`${t.status} = 'ready'`),
    index("data_exports_queued_idx")
      .on(t.createdAt)
      .where(sql`${t.status} = 'queued'`),
  ],
);

/**
 * Account deletions and ward erasures (P1.8b, ADR 0041): scheduled after a
 * grace period, run by privacy:erase. IDs only; kept 24 months after done
 * (the deletion ledger keeps the fact).
 */
export const erasureRequests = pgTable(
  "erasure_requests",
  {
    id: id(),
    personId: uuid()
      .notNull()
      .references(() => people.id),
    requestedByPersonId: uuid()
      .notNull()
      .references(() => people.id),
    kind: text().$type<ErasureKind>().notNull(),
    status: text().$type<ErasureStatus>().notNull().default("scheduled"),
    scheduledFor: timestamp(tz).notNull(),
    /** Wards without a login erased with the requester (account deletion only). */
    includeWardIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    cancelledByPersonId: uuid().references(() => people.id),
    cancelledAt: timestamp(tz),
    startedAt: timestamp(tz),
    doneAt: timestamp(tz),
    /** The Zitadel user still to delete after the database erasure (an ID, cleared when done). */
    pendingIdpSubject: text(),
    errorCode: text(),
    attempts: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    check("erasure_requests_kind", oneOf(t.kind, ERASURE_KINDS)),
    check("erasure_requests_status", oneOf(t.status, ERASURE_STATUSES)),
    check(
      "erasure_requests_wards",
      sql`${t.kind} = 'account_deletion' OR cardinality(${t.includeWardIds}) = 0`,
    ),
    uniqueIndex("erasure_requests_open_unique")
      .on(t.personId)
      .where(sql`${t.status} IN ('scheduled', 'running')`),
    index("erasure_requests_due_idx")
      .on(t.scheduledFor)
      .where(sql`${t.status} IN ('scheduled', 'running')`),
    index("erasure_requests_requester_idx").on(t.requestedByPersonId),
    index("erasure_requests_done_idx")
      .on(t.doneAt)
      .where(sql`${t.doneAt} IS NOT NULL`),
  ],
);

/**
 * A person's clothing sizes (P2.11, ADR 0058): global, one row per person,
 * written by the person or a guardian; read in a club by those holding
 * group.sizes.read or club.sizes.read. Values from CLOTHING_SIZES.
 */
export const personClothingSizes = pgTable(
  "person_clothing_sizes",
  {
    id: id(),
    personId: uuid()
      .notNull()
      .references((): AnyPgColumn => people.id),
    top: text(),
    bottom: text(),
    shoe: text(),
    /** When the sizes were last saved or confirmed ("Stämmer"). */
    confirmedAt: timestamp(tz),
    confirmedByPersonId: uuid().references((): AnyPgColumn => people.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("person_clothing_sizes_person_unique").on(t.personId),
    index("person_clothing_sizes_confirmed_idx").on(t.confirmedAt),
    index("person_clothing_sizes_confirmer_idx").on(t.confirmedByPersonId),
  ],
);

/**
 * A person's dietary choices and allergies (P3.4, ADR 0062): global, one row
 * per person, written by the person or a guardian with explicit consent. The
 * choices, the severe allergies and the note are one sealed value (the
 * global key, AAD `person_dietary_needs:<id>`); the history redacts it.
 */
export const personDietaryNeeds = pgTable(
  "person_dietary_needs",
  {
    id: id(),
    personId: uuid()
      .notNull()
      .references((): AnyPgColumn => people.id),
    sealed: text().notNull(),
    consentedAt: timestamp(tz).notNull(),
    consentedByPersonId: uuid()
      .notNull()
      .references((): AnyPgColumn => people.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("person_dietary_needs_person_unique").on(t.personId),
    index("person_dietary_needs_consenter_idx").on(t.consentedByPersonId),
  ],
);

/**
 * Profile pictures (P3.3, ADR 0061): a person's common picture (no club) or
 * a club's own picture of a member, from upload to ready. The images are
 * stored under pictures/<person>/<picture>/<size>.webp.
 */
export const personPictures = pgTable(
  "person_pictures",
  {
    id: id(),
    personId: uuid()
      .notNull()
      .references((): AnyPgColumn => people.id),
    /** A club's own picture; null: the common picture. */
    clubId: uuid(),
    status: text()
      .$type<"uploading" | "processing" | "ready" | "failed">()
      .notNull()
      .default("uploading"),
    contentType: text().notNull(),
    size: integer().notNull(),
    uploadedByPersonId: uuid()
      .notNull()
      .references((): AnyPgColumn => people.id),
    processedAt: timestamp(tz),
    ...timestamps,
  },
  (t) => [
    index("person_pictures_person_idx").on(t.personId, t.clubId),
    index("person_pictures_uploader_idx").on(t.uploadedByPersonId),
  ],
);
