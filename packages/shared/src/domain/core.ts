// SPDX-License-Identifier: AGPL-3.0-only
// Core domain constants (docs/domain-model.md). The database enforces the same
// lists with check constraints (packages/db/src/schema).

export const CLUB_STATUSES = ["active", "suspended", "archived"] as const;
export type ClubStatus = (typeof CLUB_STATUSES)[number];

/** ADR 0018. */
export const JOIN_POLICIES = ["open", "approval", "invite_only"] as const;
export type JoinPolicy = (typeof JOIN_POLICIES)[number];

export const MEMBERSHIP_STATUSES = ["applied", "active", "paused", "left"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const MEMBERSHIP_TYPES = ["active", "supporting", "honorary", "family"] as const;
export type MembershipType = (typeof MEMBERSHIP_TYPES)[number];

export const CLUB_ROLES = [
  "chair",
  "vice_chair",
  "treasurer",
  "secretary",
  "board_member",
  "deputy_board_member",
  "auditor",
  "nomination_committee",
  "club_manager",
  "registrar",
  "safeguarding_officer",
  "communications",
  "data_protection_contact",
  "staff",
] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];

export const HANDOVER_STATUSES = ["proposed", "accepted", "declined", "cancelled"] as const;
export type HandoverStatus = (typeof HANDOVER_STATUSES)[number];

/**
 * ADR 0019. A `collection` (ADR 0069) gathers groups across the tree
 * without being their parent: it reaches their members, never leads them.
 */
export const GROUP_KINDS = [
  "section",
  "team",
  "training_group",
  "age_group",
  "committee",
  "board",
  "volunteers",
  "other",
  "collection",
] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];

export const ADMISSION_MODES = ["direct", "waitlist", "closed"] as const;
export type AdmissionMode = (typeof ADMISSION_MODES)[number];

export const GENDER_CATEGORIES = ["female", "male", "mixed", "open"] as const;
export type GenderCategory = (typeof GENDER_CATEGORIES)[number];

export const GROUP_FUNCTIONS = [
  "member",
  "head_coach",
  "assistant_coach",
  "team_manager",
  "physio",
  "other_leader",
] as const;
export type GroupFunction = (typeof GROUP_FUNCTIONS)[number];

export const GENDERS = ["female", "male", "other"] as const;
export type Gender = (typeof GENDERS)[number];

export const GUARDIANSHIP_KINDS = [
  "parent",
  "legal_guardian",
  "relative",
  "contact_person",
  /** Bonus parent (P1.3b): rights chosen per link, like a relative. */
  "step_parent",
  /** Family home (P1.3b): rights chosen per link, like a relative. */
  "foster_parent",
] as const;
export type GuardianshipKind = (typeof GUARDIANSHIP_KINDS)[number];

export const GUARDIANSHIP_RIGHTS = [
  "act_on_behalf",
  "receive_messages",
  "view_schedule",
  "sign_up",
  "see_medical",
] as const;
export type GuardianshipRight = (typeof GUARDIANSHIP_RIGHTS)[number];

/**
 * Defaults per kind: parents and legal guardians get full rights; relatives,
 * step and foster parents the schedule; contact persons the schedule and
 * messages.
 */
export const DEFAULT_GUARDIANSHIP_RIGHTS: Record<GuardianshipKind, readonly GuardianshipRight[]> = {
  parent: GUARDIANSHIP_RIGHTS,
  legal_guardian: GUARDIANSHIP_RIGHTS,
  relative: ["view_schedule"],
  contact_person: ["view_schedule", "receive_messages"],
  step_parent: ["view_schedule"],
  foster_parent: ["view_schedule"],
};

/** Parents and legal guardians: full rights; the linked kinds hold only the rights chosen for them. */
export const FULL_GUARDIANSHIP_KINDS = [
  "parent",
  "legal_guardian",
] as const satisfies readonly GuardianshipKind[];
export const LINKED_GUARDIANSHIP_KINDS = [
  "relative",
  "contact_person",
  "step_parent",
  "foster_parent",
] as const satisfies readonly GuardianshipKind[];
export const isFullGuardianshipKind = (kind: GuardianshipKind): boolean =>
  (FULL_GUARDIANSHIP_KINDS as readonly string[]).includes(kind);
/** Kinds whose rights are chosen per link (everything except parents and legal guardians). */
export const isLinkedGuardianshipKind = (kind: string): boolean =>
  (LINKED_GUARDIANSHIP_KINDS as readonly string[]).includes(kind);
/** Linked kinds that may be given act_on_behalf (explicitly, by a full guardian or the adult ward); never contact persons. */
export const ACT_ON_BEHALF_KINDS = [
  "relative",
  "step_parent",
  "foster_parent",
] as const satisfies readonly GuardianshipKind[];
export const mayActOnBehalfKind = (kind: string): boolean =>
  (ACT_ON_BEHALF_KINDS as readonly string[]).includes(kind);

/** The young person's decision per guardian at the adult age (P1.3). */
export const ADULT_DECISIONS = ["kept", "ended"] as const;
export type AdultDecision = (typeof ADULT_DECISIONS)[number];

export const GUARDIANSHIP_STATUSES = ["pending", "active", "ended"] as const;
export type GuardianshipStatus = (typeof GUARDIANSHIP_STATUSES)[number];

export const WAITLIST_STATUSES = [
  "waiting",
  "offered",
  "accepted",
  "declined",
  "expired",
  "admitted",
  "withdrawn",
  "removed",
] as const;
export type WaitlistStatus = (typeof WAITLIST_STATUSES)[number];

/**
 * Why a waiting-list entry closed (P1.10a): a code, never free text. The
 * list may grow (ADR 0029).
 */
export const WAITLIST_CLOSED_REASONS = [
  "declined",
  "expired",
  "withdrawn",
  "removed_by_owner",
  "join_request_rejected",
  "left_club",
  "group_archived",
  // An owner's removal with its reason (P1.10b); `removed_by_owner` is "other".
  "no_longer_eligible",
  "duplicate",
  "no_reply",
] as const;
export type WaitlistClosedReason = (typeof WAITLIST_CLOSED_REASONS)[number];

/** Open waiting-list entries: they hold a place in the queue or a place in the group. */
export const OPEN_WAITLIST_STATUSES = ["waiting", "offered", "accepted"] as const;

/** Why an entry is ahead of others (P1.10b): required when priority > 0. May grow. */
export const WAITLIST_PRIORITY_REASONS = ["sibling", "returning_member", "other"] as const;
export type WaitlistPriorityReason = (typeof WAITLIST_PRIORITY_REASONS)[number];

/** Why an owner removes an entry (P1.10b); the applicant is told the code, never the note. */
export const WAITLIST_REMOVAL_REASONS = [
  "no_longer_eligible",
  "duplicate",
  "no_reply",
  "other",
] as const;
export type WaitlistRemovalReason = (typeof WAITLIST_REMOVAL_REASONS)[number];

export const JOIN_REQUEST_STATUSES = ["pending", "approved", "rejected", "withdrawn"] as const;
export type JoinRequestStatus = (typeof JOIN_REQUEST_STATUSES)[number];

export const CLUB_CREATION_REQUEST_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "withdrawn",
] as const;
export type ClubCreationRequestStatus = (typeof CLUB_CREATION_REQUEST_STATUSES)[number];

export const INVITATION_KINDS = ["email", "link", "code"] as const;
export type InvitationKind = (typeof INVITATION_KINDS)[number];

export const CONSENT_PURPOSES = [
  "photo_publication",
  "video_publication",
  "streaming",
  "marketing",
  "federation_sharing",
  /** The person's shared contact details visible to their groups' members and guardians (P1.8a). */
  "contacts_group",
  /** The person's shared contact details visible to every insider of the club (P1.8a). */
  "contacts_club",
  /** The person's name on the club's public page: squads, mentions, posts (P3.11, ADR 0077). */
  "name_publication",
  /** An adult's name and role among the club's public contacts (P3.11, ADR 0077). */
  "contact_publication",
] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

/** Purposes a protected person cannot consent to (ADR 0022): they would show or publish them. */
export const PROTECTED_INAPPLICABLE_PURPOSES = [
  "photo_publication",
  "video_publication",
  "streaming",
  "contacts_group",
  "contacts_club",
  "name_publication",
  "contact_publication",
] as const satisfies readonly ConsentPurpose[];

/** Purposes about a guardian's own contact details when shown on a ward's card. */
export const CONTACT_PURPOSES = [
  "contacts_group",
  "contacts_club",
] as const satisfies readonly ConsentPurpose[];

/** Who gave a consent (P1.8a). */
export const CONSENT_SOURCES = ["self", "guardian", "club_record"] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

/** Why a consent ended (P1.8a; may grow, ADR 0029). */
export const CONSENT_REVOKED_REASONS = [
  "withdrawn",
  "left_club",
  "superseded",
  "erased",
  "not_applicable",
] as const;
export type ConsentRevokedReason = (typeof CONSENT_REVOKED_REASONS)[number];

/** The bodies of a club that decide its settings (P1.8a, ADR 0037). */
export const DECISION_BODIES = ["board", "annual_meeting", "extra_meeting"] as const;
export type DecisionBody = (typeof DECISION_BODIES)[number];

/** Person fields a club can be given access to (club_profiles.shared_fields). */
export const SHAREABLE_PERSON_FIELDS = [
  "phone",
  "address",
  "personal_identity_number",
  "gender",
] as const;
export type ShareablePersonField = (typeof SHAREABLE_PERSON_FIELDS)[number];

export const EMPLOYMENT_TYPES = ["permanent", "fixed_term", "hourly", "volunteer_stipend"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/** Calendar subscriptions (P1.11, ADR 0044). `club_public` is reserved for public clubs (Phase 3). */
export const CALENDAR_FEED_SCOPES = ["my_schedule", "group", "club"] as const;
export type CalendarFeedScope = (typeof CALENDAR_FEED_SCOPES)[number];

/** Why a feed was revoked: a code, never free text. */
export const CALENDAR_FEED_REVOKED_REASONS = [
  "owner",
  "regenerated",
  "access_lost",
  "unused",
  "erased",
] as const;
export type CalendarFeedRevokedReason = (typeof CALENDAR_FEED_REVOKED_REASONS)[number];

/** Open feeds per person. */
export const CALENDAR_FEEDS_MAX = 10;

// Protected identity UI and the profile view log (P1.12, ADR 0022).
/** Which profile views a club logs: views of protected people only, or every view. */
export const PROFILE_VIEW_LOGGING_MODES = ["protected_only", "all"] as const;
export type ProfileViewLoggingMode = (typeof PROFILE_VIEW_LOGGING_MODES)[number];
/** Where a profile was viewed: the person page, or its history (P1.9). */
export const PROFILE_VIEW_SURFACES = ["profile", "history"] as const;
export type ProfileViewSurface = (typeof PROFILE_VIEW_SURFACES)[number];
export const PROFILE_VIEWER_KINDS = ["person", "operator"] as const;
export type ProfileViewerKind = (typeof PROFILE_VIEWER_KINDS)[number];
/** Scopes of the anonymisation ledger (P1.12; restorable club profiles would add one). */
export const ANONYMIZATION_SCOPES = ["profile_views"] as const;
export type AnonymizationScope = (typeof ANONYMIZATION_SCOPES)[number];
/** Where a member's effective protection comes from (the register's protected filter). */
export const PROTECTION_SOURCES = ["global", "club", "both"] as const;
export type ProtectionSource = (typeof PROTECTION_SOURCES)[number];
