// SPDX-License-Identifier: AGPL-3.0-only
// The history view policy (P1.9, ADR 0042): for every history-enabled table
// that a panel or the club-wide view shows, the kind of record it is, the
// detail page it belongs to, whom and what it is about, and for every
// column how it is shown:
// - hidden: never (IDs, timestamps of the row itself, hashes, ciphertext);
// - name_only: not named, counted in "Other fields changed" (also every
//   column not listed: new columns stay unnamed until classified);
// - value: old and new value, formatted (enum keys, dates, numbers);
// - person / ref: an ID resolved to a person (through the presenter) or a
//   record's name;
// - shared: a person's field shown only while they share it with the club
//   (club_profiles.shared_fields); otherwise left out entirely;
// - leader_notes: a value only for those who read the activity's answers
//   (activity.responses.read) or manage the club; otherwise name_only.
// Tables never shown are in NEVER_SHOWN with a reason. Tests guard both
// against the database catalogue and the Drizzle schema.

import type { HistoryRecordKind, HistoryResource } from "@laganda/shared";

export type ValueFormat =
  | "text"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | { enum: string }
  | { list: "text" | { enum: string } };

export type ColumnRule =
  | "hidden"
  | "name_only"
  | { kind: "value"; format: ValueFormat; label: string }
  | { kind: "person"; label: string }
  | { kind: "ref"; ref: HistoryRecordKind; label: string }
  | { kind: "shared"; field: "phone" | "address" | "gender"; format: ValueFormat; label: string }
  | { kind: "leader_notes"; label: string };

export interface TablePolicy {
  /** Schema-qualified table name. */
  table: string;
  resource: HistoryResource;
  /** The detail page the record belongs to: its kind and the column holding its ID. */
  link: { kind: HistoryRecordKind; column: string } | null;
  /** Columns naming whom and what the record is about, resolved from the current row. */
  about: readonly { column: string; kind: HistoryRecordKind }[];
  /** True for global tables (club_id NULL), read through history.read_global_changes. */
  global?: boolean;
  columns: Readonly<Record<string, ColumnRule>>;
}

/** Columns hidden on every table (the row's own bookkeeping). */
export const ALWAYS_HIDDEN = ["id", "club_id", "created_at", "updated_at"] as const;

const c = (name: string) => `history.columns.${name}`;
const value = (format: ValueFormat, label: string): ColumnRule => ({
  kind: "value",
  format,
  label,
});
const text = (name: string, label = c(name)) => value("text", label);
const date = (name: string, label = c(name)) => value("date", label);
const datetime = (name: string, label = c(name)) => value("datetime", label);
const num = (name: string, label = c(name)) => value("number", label);
const bool = (name: string, label = c(name)) => value("boolean", label);
const enumOf = (name: string, key: string): ColumnRule => value({ enum: key }, c(name));
const ref = (name: string, kind: HistoryRecordKind): ColumnRule => ({
  kind: "ref",
  ref: kind,
  label: c(name),
});
const STATUS = "history.statuses";

const validity = { valid_from: date("valid_from"), valid_to: date("valid_to") };

export const HISTORY_POLICY: readonly TablePolicy[] = [
  // The person (global rows, through history.read_global_changes).
  {
    table: "public.people",
    resource: "person",
    link: { kind: "person", column: "id" },
    about: [{ column: "id", kind: "person" }],
    global: true,
    columns: {
      // Name columns are not listed (name_only): names reach the API only through
      // PersonPresenter (ADR 0022); the person's current name is in "about".
      birth_date: date("birth_date", "profileForm.birthDate"),
      gender: { kind: "shared", field: "gender", format: { enum: "genders" }, label: c("gender") },
      phone: { kind: "shared", field: "phone", format: "text", label: c("phone") },
      address: "name_only",
      personal_identity_number: "name_only",
      personal_identity_number_hash: "hidden",
      protected_identity: bool("protected_identity"),
      // Who set the flag (P1.12): shown to club managers on the profile, not here.
      protected_identity_set_by_person_id: "hidden",
      protected_identity_set_at: "hidden",
      deceased_at: "name_only",
      anonymized_at: "name_only",
      merged_into_person_id: "hidden",
      created_by_person_id: "hidden",
      orphaned_since: "hidden",
      // Profile pictures (P3.3) are never shown in history (ADR 0061).
      picture_id: "hidden",
    },
  },
  {
    table: "public.guardianships",
    resource: "guardianship",
    link: { kind: "person", column: "ward_person_id" },
    about: [
      { column: "ward_person_id", kind: "person" },
      { column: "guardian_person_id", kind: "person" },
    ],
    global: true,
    columns: {
      guardian_person_id: "hidden",
      ward_person_id: "hidden",
      kind: enumOf("kind", "guardianKinds"),
      rights: value({ list: { enum: "guardianRights" } }, c("rights")),
      status: enumOf("status", STATUS),
      ...validity,
      created_by_person_id: "hidden",
      granted_by_person_id: "hidden",
      recorded_by_club_id: "hidden",
      ward_adult_flagged_at: "hidden",
      adult_decision: "name_only",
      adult_decided_at: "hidden",
      consent_note: "name_only",
      ended_reason: text("ended_reason"),
      own_login_age_notified_at: "hidden",
    },
  },
  // The person in a club.
  {
    table: "public.club_profiles",
    resource: "club_profile",
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      member_number: num("member_number"),
      shared_fields: value({ list: "text" }, c("shared_fields")),
      emergency_contacts: "name_only",
      notes: "name_only",
      protected_identity_club: bool("protected_identity_club"),
      protected_identity_club_set_by_person_id: "hidden",
      protected_identity_club_set_at: "hidden",
      club_data_purged_at: "name_only",
      picture_id: "hidden",
      hidden_picture_id: "hidden",
    },
  },
  {
    table: "public.club_memberships",
    resource: "club_membership",
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      status: enumOf("status", "membershipStatus"),
      membership_type: enumOf("membership_type", "membershipTypes"),
      ...validity,
    },
  },
  {
    table: "public.group_memberships",
    resource: "group_membership",
    link: { kind: "group", column: "group_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "group_id", kind: "group" },
    ],
    columns: {
      group_id: "hidden",
      person_id: "hidden",
      function: enumOf("function", "functions"),
      queue_bypass_reason: text("queue_bypass_reason"),
      // P2.11: the player's number in the team.
      jersey_number: num("jersey_number"),
      profile_fields: "name_only",
      ...validity,
    },
  },
  {
    table: "public.club_role_assignments",
    resource: "club_role_assignment",
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      role: "name_only",
      data_protection_officer: bool("data_protection_officer"),
      assigned_by_person_id: "hidden",
      ended_by_person_id: "hidden",
      ...validity,
    },
  },
  {
    table: "public.employments",
    resource: "employment",
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      title: text("title"),
      employment_type: "name_only",
      starts_on: date("starts_on"),
      ends_on: date("ends_on"),
      hours_per_week: "name_only",
    },
  },
  {
    table: "public.consents",
    resource: "consent",
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      purpose: enumOf("purpose", "consentPurposes"),
      text_version: "name_only",
      given_by_person_id: "hidden",
      given_at: "name_only",
      revoked_at: datetime("revoked_at"),
      revoked_by_person_id: "hidden",
      source: text("source"),
      club_note: "name_only",
      revoked_reason: text("revoked_reason"),
      guardian_confirmed_by_person_id: "hidden",
      guardian_confirmed_at: datetime("guardian_confirmed_at"),
      withdrawn_by_guardian_person_id: "hidden",
    },
  },
  {
    table: "public.join_requests",
    resource: "join_request",
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      requested_by_person_id: "hidden",
      status: enumOf("status", "joinRequestStatus"),
      message: "name_only",
      preferred_group_ids: "name_only",
      decided_by_person_id: "hidden",
      decided_at: "name_only",
      decision_message: "name_only",
    },
  },
  {
    table: "public.group_waitlist_entries",
    resource: "group_waitlist_entry",
    link: { kind: "group", column: "group_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "group_id", kind: "group" },
    ],
    columns: {
      group_id: "hidden",
      person_id: "hidden",
      requested_by_person_id: "hidden",
      status: enumOf("status", STATUS),
      queued_at: "name_only",
      priority: num("priority"),
      offer_expires_at: "name_only",
      applicant_note: "name_only",
      owner_note: "name_only",
      out_of_order_reason: text("out_of_order_reason"),
      decided_by_person_id: "hidden",
      decided_at: "name_only",
      closed_reason: enumOf("closed_reason", "history.closedReasons"),
      // P1.10b
      offered_at: "name_only",
      offered_by_person_id: "hidden",
      join_request_id: "hidden",
      priority_reason: enumOf("priority_reason", "history.priorityReasons"),
    },
  },
  // Groups.
  {
    table: "public.groups",
    resource: "group",
    link: { kind: "group", column: "id" },
    about: [{ column: "id", kind: "group" }],
    columns: {
      parent_group_id: ref("parent_group_id", "group"),
      kind: enumOf("kind", "kinds"),
      name: text("name", "groupForm.name"),
      sport: "name_only",
      birth_year_from: num("birth_year_from", "groupForm.birthYearFrom"),
      birth_year_to: num("birth_year_to", "groupForm.birthYearTo"),
      gender_category: value({ enum: "groupForm.genderCategories" }, "groupForm.genderCategory"),
      level: text("level", "groupForm.level"),
      capacity: num("capacity"),
      admission_mode: value({ enum: "groupForm.admissionModes" }, "groupForm.admissionMode"),
      waitlist_visible_publicly: "name_only",
      offer_reply_days: num("offer_reply_days", "groupForm.offerReplyDays"),
      waitlist_auto_offer: "name_only",
      // What the group is (P3.23): in its profile picker, not here.
      profile_key: "name_only",
      profile_id: "hidden",
      profile_fields: "name_only",
      archived_at: datetime("archived_at"),
    },
  },
  // Collections (P3.20, ADR 0069): the groups picked, or the rule.
  {
    table: "public.group_collection_members",
    resource: "group_collection_member",
    link: { kind: "group", column: "collection_id" },
    about: [
      { column: "collection_id", kind: "group" },
      { column: "group_id", kind: "group" },
    ],
    columns: {
      collection_id: "hidden",
      group_id: ref("group_id", "group"),
    },
  },
  {
    table: "public.group_collection_rules",
    resource: "group_collection_rule",
    link: { kind: "group", column: "collection_id" },
    about: [{ column: "collection_id", kind: "group" }],
    columns: {
      collection_id: "hidden",
      kinds: value({ list: { enum: "kinds" } }, c("kind")),
      sport: "name_only",
      gender_category: value({ enum: "groupForm.genderCategories" }, "groupForm.genderCategory"),
      birth_year_from: num("birth_year_from", "groupForm.birthYearFrom"),
      birth_year_to: num("birth_year_to", "groupForm.birthYearTo"),
      level: text("level", "groupForm.level"),
    },
  },
  {
    table: "public.group_owners",
    resource: "group_owner",
    link: { kind: "group", column: "group_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "group_id", kind: "group" },
    ],
    columns: {
      group_id: "hidden",
      person_id: "hidden",
      assigned_by_person_id: "hidden",
      ...validity,
    },
  },
  {
    table: "public.group_seasons",
    resource: "group_season",
    link: { kind: "group", column: "group_id" },
    about: [
      { column: "group_id", kind: "group" },
      { column: "season_id", kind: "season" },
    ],
    columns: {
      group_id: "hidden",
      season_id: "hidden",
      capacity: num("capacity"),
      notes: "name_only",
    },
  },
  {
    table: "public.seasons",
    resource: "season",
    link: { kind: "club", column: "club_id" },
    about: [{ column: "id", kind: "season" }],
    columns: { name: text("name"), starts_on: date("starts_on"), ends_on: date("ends_on") },
  },
  // Activities.
  {
    table: "public.activities",
    resource: "activity",
    link: { kind: "activity", column: "id" },
    about: [{ column: "id", kind: "activity" }],
    columns: {
      series_id: "hidden",
      occurrence_on: "hidden",
      kind: enumOf("kind", "activityKinds"),
      kind_label: "name_only",
      profile_kind: "hidden",
      profile_fields: "name_only",
      title: text("title"),
      status: enumOf("status", STATUS),
      cancelled_reason: text("cancelled_reason"),
      starts_at: datetime("starts_at"),
      ends_at: datetime("ends_at"),
      all_day: "name_only",
      meet_at: datetime("meet_at"),
      meet_place: "name_only",
      location_id: ref("location_id", "location"),
      location_text: text("location_text"),
      notes: "name_only",
      leader_notes: "name_only",
      opponent: text("opponent"),
      home_away: enumOf("home_away", "homeAway"),
      competition: "name_only",
      detached: "hidden",
      sequence: "hidden",
      changed_at: "hidden",
      created_by_person_id: "hidden",
      response_mode: enumOf("response_mode", "responseModes"),
      respond_by: "name_only",
      invitees_only: "name_only",
    },
  },
  {
    table: "public.activity_groups",
    resource: "activity_group",
    link: { kind: "activity", column: "activity_id" },
    about: [
      { column: "activity_id", kind: "activity" },
      { column: "group_id", kind: "group" },
    ],
    columns: { activity_id: "hidden", group_id: "hidden" },
  },
  {
    table: "public.activity_responses",
    resource: "activity_response",
    link: { kind: "activity", column: "activity_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "activity_id", kind: "activity" },
    ],
    columns: {
      activity_id: "hidden",
      person_id: "hidden",
      status: enumOf("status", "responseStatus"),
      note: { kind: "leader_notes", label: c("note") },
      responded_by_person_id: "hidden",
      responded_at: "hidden",
    },
  },
  {
    table: "public.attendance_records",
    resource: "attendance_record",
    link: { kind: "activity", column: "activity_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "activity_id", kind: "activity" },
    ],
    columns: {
      activity_id: "hidden",
      person_id: "hidden",
      status: enumOf("status", "attendanceStatus"),
      role: "name_only",
      guest: "name_only",
      recorded_by_person_id: "hidden",
      recorded_at: "hidden",
      corrected_reason: text("corrected_reason"),
      guardians_told: "name_only",
      guardians_told_at: "hidden",
    },
  },
  {
    table: "public.activity_invitees",
    resource: "activity_invitee",
    link: { kind: "activity", column: "activity_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "activity_id", kind: "activity" },
    ],
    columns: {
      activity_id: "hidden",
      person_id: "hidden",
      invited_by_person_id: "hidden",
    },
  },
  {
    table: "public.activity_series",
    resource: "activity_series",
    link: { kind: "series", column: "id" },
    about: [{ column: "id", kind: "series" }],
    columns: {
      kind: enumOf("kind", "activityKinds"),
      title: text("title"),
      notes: "name_only",
      leader_notes: "name_only",
      location_id: ref("location_id", "location"),
      location_text: text("location_text"),
      slots: "name_only",
      starts_on: date("starts_on"),
      ends_on: date("ends_on"),
      skip_dates: "name_only",
      skip_public_holidays: "name_only",
      created_by_person_id: "hidden",
      response_mode: enumOf("response_mode", "responseModes"),
      respond_by_minutes: "name_only",
    },
  },
  {
    table: "public.activity_series_groups",
    resource: "activity_series_group",
    link: { kind: "series", column: "series_id" },
    about: [
      { column: "series_id", kind: "series" },
      { column: "group_id", kind: "group" },
    ],
    columns: { series_id: "hidden", group_id: "hidden" },
  },
  // Dietary needs (P3.4, ADR 0062): global, about the person; the sealed
  // value is redacted by the trigger and never shown, only that it changed.
  {
    table: "public.person_dietary_needs",
    resource: "person_dietary_needs",
    global: true,
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      sealed: "name_only",
      consented_at: "hidden",
      consented_by_person_id: "hidden",
    },
  },
  // Clothing sizes (P2.11): global, about the person; the values are not shown
  // (they say something about a child's body), only that they changed.
  {
    table: "public.person_clothing_sizes",
    resource: "person_clothing_sizes",
    global: true,
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      top: "name_only",
      bottom: "name_only",
      shoe: "name_only",
      confirmed_at: "hidden",
      confirmed_by_person_id: "hidden",
    },
  },
  // Call-ups across groups (P2.10).
  {
    table: "public.activity_series_invitees",
    resource: "activity_series_invitee",
    link: { kind: "series", column: "series_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "series_id", kind: "series" },
    ],
    columns: { series_id: "hidden", person_id: "hidden", added_by_person_id: "hidden" },
  },
  {
    table: "public.activity_invitee_overrides",
    resource: "activity_invitee_override",
    link: { kind: "activity", column: "activity_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "activity_id", kind: "activity" },
    ],
    columns: {
      activity_id: "hidden",
      person_id: "hidden",
      kind: "name_only",
      set_by_person_id: "hidden",
    },
  },
  {
    table: "public.activity_callup_revocations",
    resource: "activity_callup_revocation",
    link: { kind: "activity", column: "activity_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "activity_id", kind: "activity" },
    ],
    columns: {
      activity_id: "hidden",
      person_id: "hidden",
      // About a child's participation: that it changed, never the text.
      reason: "name_only",
      revoked_by_person_id: "hidden",
      revoked_at: "hidden",
    },
  },
  // Events.
  {
    table: "public.events",
    resource: "event",
    link: { kind: "event", column: "id" },
    about: [{ column: "id", kind: "event" }],
    columns: {
      title: text("title"),
      description: "name_only",
      audience: "name_only",
      status: enumOf("status", STATUS),
      cancelled_reason: text("cancelled_reason"),
      starts_at: datetime("starts_at"),
      ends_at: datetime("ends_at"),
      location_id: ref("location_id", "location"),
      location_text: text("location_text"),
      price_text: "name_only",
      serves_food: "name_only",
      registration_opens_at: datetime("registration_opens_at"),
      registration_closes_at: datetime("registration_closes_at"),
      cancellation_closes_at: "name_only",
      capacity: num("capacity"),
      waitlist_mode: "name_only",
      offer_reply_hours: "name_only",
      questions: "name_only",
      created_by_person_id: "hidden",
    },
  },
  {
    table: "public.event_groups",
    resource: "event_group",
    link: { kind: "event", column: "event_id" },
    about: [
      { column: "event_id", kind: "event" },
      { column: "group_id", kind: "group" },
    ],
    columns: { event_id: "hidden", group_id: "hidden" },
  },
  {
    table: "public.event_activities",
    resource: "event_activity",
    link: { kind: "event", column: "event_id" },
    about: [
      { column: "event_id", kind: "event" },
      { column: "activity_id", kind: "activity" },
    ],
    columns: { event_id: "hidden", activity_id: "hidden" },
  },
  {
    table: "public.event_invitees",
    resource: "event_invitee",
    link: { kind: "event", column: "event_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "event_id", kind: "event" },
    ],
    columns: {
      event_id: "hidden",
      person_id: "hidden",
      invited_by_person_id: "hidden",
    },
  },
  {
    table: "public.event_registrations",
    resource: "event_registration",
    link: { kind: "event", column: "event_id" },
    about: [
      { column: "person_id", kind: "person" },
      { column: "event_id", kind: "event" },
    ],
    columns: {
      event_id: "hidden",
      person_id: "hidden",
      registered_by_person_id: "hidden",
      status: enumOf("status", "events.registrationStatus"),
      queued_at: "name_only",
      offer_expires_at: "name_only",
      answers: "name_only",
      // The sealed ciphertext of sensitive answers: never shown, not even as "changed".
      sensitive_answers: "hidden",
      decision_reason: text("decision_reason"),
      decided_by_person_id: "hidden",
      decided_at: "name_only",
    },
  },
  // The club.
  {
    table: "public.clubs",
    resource: "club",
    link: { kind: "club", column: "id" },
    about: [],
    columns: {
      name: text("name"),
      short_name: text("short_name"),
      slug: "name_only",
      country: "name_only",
      default_locale: "name_only",
      time_zone: text("time_zone"),
      currency: "name_only",
      organization_number: "name_only",
      federation_ids: "name_only",
      address: "name_only",
      logo: "name_only",
      status: "name_only",
      join_policy: enumOf("join_policy", "joinPolicies"),
      next_member_number: "hidden",
      owners_can_appoint_co_owners: "name_only",
      group_owners_admit_to_club: "name_only",
      hide_minor_pictures: "name_only",
      write_to_leaders: "name_only",
      absence_notices: "name_only",
      match_playing_time: "name_only",
      match_score: "name_only",
      match_notes: "name_only",
      public_squads: "name_only",
      public_post_approval: "name_only",
      public_children_months: num("public_children_months"),
      access_state: "name_only",
      attendance_lock_days: num("attendance_lock_days"),
      attendance_retention_months: num("attendance_retention_months"),
      email: "name_only",
      consent_purposes: value({ list: { enum: "consentPurposes" } }, c("consent_purposes")),
      consent_reconfirm_on_new_version: "name_only",
      former_member_retention_months: num("former_member_retention_months"),
      privacy_contact_email: "name_only",
      profile_view_logging: "name_only",
      profile_key: "name_only",
      profile_id: "hidden",
    },
  },
  {
    table: "public.locations",
    resource: "location",
    link: { kind: "club", column: "club_id" },
    about: [{ column: "id", kind: "location" }],
    columns: {
      name: text("name"),
      street: text("street"),
      postal_code: "name_only",
      city: text("city"),
      latitude: "name_only",
      longitude: "name_only",
      directions: "name_only",
      archived_at: datetime("archived_at"),
      created_by_person_id: "hidden",
    },
  },
  {
    table: "public.club_phone_numbers",
    resource: "club_phone_number",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: { label: text("label"), number: text("number"), sort_order: "name_only" },
  },
  {
    table: "public.consent_texts",
    resource: "consent_text",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: {
      purpose: enumOf("purpose", "consentPurposes"),
      version: num("version"),
      texts: "name_only",
      published_by_person_id: "hidden",
      published_at: datetime("published_at"),
    },
  },
  {
    table: "public.club_setting_decisions",
    resource: "club_setting_decision",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: {
      body: "name_only",
      decided_on: date("decided_on"),
      reference: text("reference"),
      effective_from: date("effective_from"),
      settings: "name_only",
      applied_at: "name_only",
      recorded_by_person_id: "hidden",
      recorded_at: "hidden",
    },
  },
  {
    table: "public.club_privacy_policies",
    resource: "club_privacy_policy",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: {
      version: num("version"),
      template_version: "name_only",
      settings: "name_only",
      decision_id: "hidden",
      effective_from: date("effective_from"),
    },
  },
  {
    table: "public.support_access_grants",
    resource: "support_access_grant",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: {
      // A volunteer's name is not the club's to know: the case and the audit log say what
      // the support calls them (ADR 0084, part D; before, ADR 0042 decision 7).
      operator_person_id: "hidden",
      case_id: "hidden",
      granted_by_person_id: "hidden",
      reason: text("reason"),
      expires_at: datetime("expires_at"),
      revoked_at: datetime("revoked_at"),
      revoked_by_person_id: "hidden",
    },
  },
  // Club administration (the club-wide view only).
  {
    table: "public.invitations",
    resource: "invitation",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: {
      kind: enumOf("kind", "invitationKinds"),
      email: "name_only",
      token_hash: "hidden",
      role_preset: text("role_preset"),
      group_id: ref("group_id", "group"),
      expires_at: datetime("expires_at"),
      max_uses: "name_only",
      uses: "name_only",
      created_by_person_id: "hidden",
      by_operator: "hidden",
      accepted_by_person_id: "hidden",
      accepted_at: "name_only",
      revoked_at: datetime("revoked_at"),
    },
  },
  {
    table: "public.invitation_acceptances",
    resource: "invitation_acceptance",
    link: { kind: "person", column: "person_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: { invitation_id: "hidden", person_id: "hidden", accepted_at: datetime("accepted_at") },
  },
  {
    table: "public.member_exports",
    resource: "member_export",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: {
      requested_by_person_id: "hidden",
      status: enumOf("status", "memberExports.status"),
      filter: "name_only",
      columns: "name_only",
      include_protected: bool("include_protected"),
      row_count: num("row_count"),
      object_key: "hidden",
      expires_at: datetime("expires_at"),
      error_code: "name_only",
    },
  },
  {
    table: "public.member_imports",
    resource: "member_import",
    link: { kind: "club", column: "club_id" },
    about: [],
    columns: {
      created_by_person_id: "hidden",
      status: enumOf("status", "memberImport.status"),
      source_format: "name_only",
      detected_source: "name_only",
      columns: "hidden",
      column_map: "name_only",
      options: "name_only",
      counts: "hidden",
      object_key: "hidden",
      error_code: "name_only",
      confirmed_by_person_id: "hidden",
      confirmed_at: datetime("confirmed_at"),
      finished_at: "name_only",
      purged_at: "name_only",
    },
  },
  {
    table: "public.club_manager_handovers",
    resource: "club_manager_handover",
    link: { kind: "club", column: "club_id" },
    about: [
      { column: "from_person_id", kind: "person" },
      { column: "to_person_id", kind: "person" },
    ],
    columns: {
      from_person_id: "hidden",
      to_person_id: "hidden",
      status: enumOf("status", STATUS),
      expires_at: datetime("expires_at"),
      decided_at: "name_only",
    },
  },
  {
    table: "public.club_manager_reassignments",
    resource: "club_manager_reassignment",
    link: { kind: "club", column: "club_id" },
    about: [{ column: "person_id", kind: "person" }],
    columns: {
      person_id: "hidden",
      // Operators are never named (ADR 0042, decision 7).
      operator_person_id: "hidden",
      reason: "name_only",
    },
  },
];

/** History-enabled tables no panel or club-wide view shows, with the reason. */
export const NEVER_SHOWN: Readonly<Record<string, string>> = {
  "public.person_pictures":
    "profile pictures never appear in history (ADR 0061); adding and removing them is audited",
  "billing.*": "billing is operator bookkeeping; clubs see their subscription on its own page",
  "public.accounts":
    "login data (email, identity provider); never shown to clubs; the person gets it in the data export",
  "public.account_invitations": "login invitations (email, token); global, never shown to clubs",
  "public.guardian_invitations":
    "invitations by email with a token; the guardianship they create is shown",
  "public.club_creation_requests": "requests to the platform operators, before a club exists",
  "public.club_setups":
    "how far a new club has come in its guide (ADR 0087): names of steps, no people and no settings",
  "public.people_merges": "global merge bookkeeping; its effect shows on the merged records",
  "public.platform_operators": "the platform's operators; never shown to clubs",
  "public.platform_operator_capabilities": "what the operators may do; never shown to clubs",
  "public.support_cases":
    "the club's cases with the support: on the case's page; what is done is in the audit log (support.*)",
  "public.support_case_messages": "encrypted messages of a support case: on the case's page",
  "public.support_case_notes": "the operators' own notes on a support case; never shown to clubs",
  "public.platform_messages":
    "the operators' messages to the clubs (global, operators); a club reads the message itself",
  "public.test_server_users":
    "who may switch the app to the test server (S.4); operators only, never shown to clubs",
  "public.suspicious_networks": "the operators' address ranges (S.1); never shown to clubs",
  "public.hosting_organizations":
    "the installation's hosting organisation (global, operators); changes are in the audit log (hosting_organization.*)",
  "public.push_devices": "device tokens of an account; never shown to clubs",
  "public.notifications": "a person's inbox (inserts are not recorded); never shown to clubs",
  "public.data_exports": "a person's own requests for their data (global, ADR 0041)",
  "public.erasure_requests": "a person's own deletion requests (global, ADR 0041)",
  "public.calendar_feeds":
    "a person's own calendar subscriptions (global, P1.11); never shown to clubs",
  // P1.15 A1: every club has the built-in template's roles; part A2 makes them
  // editable and adds the role's history panel (with a policy here).
  "public.roles": "a club's roles, not editable before P1.15 part A2 (role history panel)",
  "public.role_permissions": "a role's permissions, shown with the role from P1.15 part A2",
  "public.club_types":
    "the club types' catalogue (P1.15 B): global, operators only; changes are in the audit log (club_type.*)",
  "public.club_type_roles": "a club type's template roles (P1.15 B): with the type",
  "public.club_type_role_permissions": "a template role's permissions (P1.15 B): with the type",
  "public.invitation_groups":
    "an invitation's groups and roles (P1.15 A4): shown with the invitation in the invitations list",
  "public.administrator_suspensions":
    "the two-person rule's requests (P1.15 A3): on the club's administrators page and in the audit log (administrator.*)",
  // Chat (P2.1, ADR 0047): a chat shows its own record (members and why,
  // system messages, every earlier text of an edit); membership changes by
  // others, joins and hides are in the audit log (chat.*). Message texts
  // never appear in a history view.
  "public.chats": "a chat's name and state: on the chat's page and in the audit log (chat.*)",
  "public.chat_groups": "the groups a chat was made for: on the chat's page",
  "public.chat_members":
    "who is in a chat and why: on the chat's page (everyone in it sees it, ADR 0047) and in the audit log",
  "public.chat_messages":
    "messages (texts redacted in history): the chat itself is the record; hiding is in the audit log",
  "public.chat_message_versions":
    "the earlier texts of edited messages: shown with the message to the chat's members",
  "public.chat_message_attachments": "prepared for files on messages; unused (P2.1)",
  "public.chat_reactions": "reactions: shown with the message to the chat's members",
  // Child safety (P2.1 part B): only the club's safeguarding officers see a
  // case, on its own page; every step (and every read) is in the audit log.
  "public.chat_reports":
    "safeguarding reports: on the case page for the club's safeguarding officers and in the audit log (chat.report.*)",
  "public.chat_report_reads":
    "the two-person rule's reads of a reported chat: on the case page and in the audit log",
  "public.chat_mutes":
    "who may not write in the club's chats: on the safeguarding page and in the audit log (chat.member.muted)",
  // Questions about personal data (P3.31, ADR 0091): only the person's own and
  // whoever answers them, on the case page. What was written is sealed.
  "public.privacy_cases":
    "questions about personal data: on the case page for whoever answers them and in the audit log (privacy_case.*)",
  "public.privacy_case_messages":
    "the conversation of a question about personal data (sealed), and who opened it: on the case page and in the audit log",
  // The file archive (P2.2, ADR 0049): a folder and a file show their own
  // record (versions with uploader and date, the audience); every change and
  // the downloads of narrower audiences are in the audit log (document.*).
  "public.audiences": "an audience's identity: its entries are shown where it is used",
  "public.audience_entries":
    "who an audience includes: shown with the folder or file it belongs to",
  "public.document_folders":
    "a folder's name and audience: on the folder and in the audit log (document.folder.*)",
  "public.documents": "a file's name and audience: on the file and in the audit log (document.*)",
  "public.document_versions":
    "a file's versions (uploader, date, size, scan): listed on the file and in the audit log (document.version.*)",
  "public.notice_attachments":
    "the documents of a notice: listed with the activity or event and in the audit log (document.notice.*)",
  // Announcements (P2.3, ADR 0053): shown on their own page and in the
  // archive (sender, sent, edited, withdrawn); every change is in the audit
  // log (announcement.*).
  "public.announcements":
    "an announcement's text, audience and channels: on its page and in the archive, changes in the audit log (announcement.*)",
  // Meetings and tasks (P2.4 part B): shown on the meeting's agenda and in
  // "Mina uppgifter"; every change is in the audit log (meeting.*, task.*).
  "public.document_signatures":
    "who signed a governing document's version, with the hash and time: on the document and the signature page, in the audit log (document.signed)",
  "public.agenda_templates":
    "the club's agenda templates: on the templates page and in the audit log (meeting.templates.updated)",
  "public.meeting_agenda_items":
    "a meeting's agenda items and minutes: on the meeting's agenda and in the audit log (meeting.agenda.updated)",
  "public.meeting_decisions":
    "a meeting's decisions: on the agenda and in the minutes, changes in the audit log (meeting.agenda.updated)",
  "public.agenda_item_documents":
    "an agenda item's papers: listed on the agenda, changes in the audit log (meeting.agenda.updated)",
  "public.meeting_minutes":
    "which governing document a meeting's minutes are: on the agenda and in the audit log (meeting.minutes.assembled)",
  "public.tasks":
    "action items: on the meeting's agenda and in Mina uppgifter, changes in the audit log (meeting.agenda.updated)",
  "public.task_assignments":
    "who was given a task and whether it is done: on the agenda and in Mina uppgifter, in the audit log (task.assignment.*)",
  // Car pools (P2.5, ADR 0048): who rides with whom is shown in the car
  // pool to the car's people, families and leaders only; every change is in
  // the audit log (carpool.*).
  "public.carpool_offers":
    "the cars offered for an activity: in its car pool and Mina samåkningar, changes in the audit log (carpool.offer.*)",
  "public.carpool_bookings":
    "who has a seat in which car: in the car pool to those who may see it, changes in the audit log (carpool.booking.*)",
  // Expense claims (P2.5 part B): shown to the claimant and the attesters,
  // every change in the audit log (expense.claim.*).
  "public.expense_claims":
    "a mileage claim and its decision: in Mina utlägg and the attesters' queue, in the audit log (expense.claim.*)",
  "public.expense_claim_lines":
    "a claim's drives and amounts: shown with the claim, created with it (expense.claim.submitted)",
  // Facility booking (P3.15, ADR 0079): on the requests' and the setup's
  // pages, and in the audit log.
  "public.booking_places": "how a place is booked: on its setup page (booking_place.*)",
  "public.booking_spaces": "a place's spaces and their units: on its setup page (booking_place.*)",
  "public.booking_hours": "a place's opening hours: on its setup page (booking_place.*)",
  "public.booking_requests":
    "who asked for a space and the answer, with a note only the two sides read: on the request's page (booking_request.*)",
  "public.bookings": "the times of a request: on the request's page (booking.*, booking_request.*)",
  // Paying claims (P3.9): the account is the person's own, and nobody else
  // sees its history; batches are shown on their page, every change in the
  // audit log (expense.payout_*).
  "public.expense_settings":
    "where the claims' receipts are kept and the next batch number (no personal data)",
  "public.expense_claim_receipts":
    "a claim's receipts: shown with the claim, created with it (expense.claim.submitted)",
  "public.expense_payout_accounts":
    "a person's payout account, sealed (redacted here): the person's own (expense.payout_account.*)",
  "public.expense_payout_batches":
    "batches of claims to pay: on their page and in the audit log (expense.payout_batch.*)",
  "public.expense_payout_items":
    "the claims in a batch and their payouts: on the batch's page (expense.payout_batch.*)",
  // Volunteer duties (P2.6): the catalogue, quotas and settings on their
  // pages, every change in the audit log (duty.*); swaps and unavailability
  // are the person's own, shown where they are made.
  "public.duty_types":
    "the club's duty types: on the duty types page, changes in the audit log (duty.type.*)",
  "public.duty_quotas":
    "a group's shifts per player and season: in the quota overview, changes in the audit log (duty.quota.set)",
  "public.duty_buyouts":
    "duties bought out: for the family and the group's planners, changes in the audit log (duty.buyout.*)",
  "public.duty_settings":
    "the club's duty settings: on the settings page, changes in the audit log (duty.settings.updated)",
  "public.group_duty_settings":
    "a group's duty visibility: in the group's duty settings, changes in the audit log (duty.settings.updated)",
  "public.task_swaps":
    "offered and asked-for swaps of shifts: in Mina uppgifter and the group's overview (duty.*)",
  "public.duty_unavailability":
    "a person's unavailability for duties (prepared for Phase 4): the person's own",
  // Plugins (P2.7, ADR 0051): settings on the plugins page, reports on the
  // grants page and background checks on their screens (P2.8); every change
  // is in the audit log (plugin.*, grant.*, background_check.*).
  "public.club_plugins":
    "a club's enabled plugins and their settings: on the plugins page, changes in the audit log (plugin.*)",
  "public.plugin_state":
    "a plugin's own key-value state per club (references and progress, IDs only): read by the plugin",
  "public.grant_reports":
    "a grant period's evaluation and status: on the grants page, locking and exports in the audit log (grant.report.*)",
  "public.background_checks":
    "a person's background-check metadata (no document or code): on the background-check screens (background_check.*)",
  "public.background_check_requests":
    "a check the club requested and its status: on the background-check screens (background_check.requested)",
  "public.background_check_club_requirements":
    "the club's stricter background-check requirements: on the requirements page (background_check.requirements_changed)",
  // Programmes and templates (P2.9, ADR 0054): no people; changes in the
  // audit log (programme.*), the items in their own activities' and shifts' history.
  "public.programme_templates":
    "a club's or group's programme template: on the template page, changes in the audit log (programme.template.*)",
  "public.programme_template_slots":
    "a template's group slots: on the template page (programme.template.updated)",
  "public.programme_template_items":
    "a template's activities and shifts (relative times, no people): on the template page (programme.template.updated)",
  "public.programmes":
    "a programme laid out or copied: its activities and shifts have their own history (programme.applied)",
  "public.programme_groups":
    "the groups a programme is for: on the programme page (programme.applied)",
  "public.storage_quotas":
    "the club's own storage limits: on the storage settings page and in the audit log (documents.storage.updated)",
  // Bookkeeping (P3.5): the books are their own trail (a posted voucher never
  // changes, corrections are reversals); every change is in the audit log
  // (accounting.*) and the record history stays for the auditor.
  "public.accounting_settings":
    "the club's bookkeeping settings: on the settings page, changes in the audit log (accounting.settings.changed)",
  "public.accounting_fiscal_years":
    "fiscal years and their status: on the books' pages, changes in the audit log (accounting.year.*)",
  "public.accounting_accounts":
    "the chart of accounts: on the chart page, changes in the audit log (accounting.account.*)",
  "public.accounting_objects":
    "cost centres and projects: on the dimensions page, in the audit log (accounting.*)",
  "public.accounting_opening_balances":
    "a year's opening balances: in the books' reports, set by the year-end closing (accounting.year.*)",
  "public.accounting_series":
    "a year's voucher series and next numbers: on the series page (accounting.series.*)",
  "public.accounting_vouchers":
    "vouchers: in the journal; posted ones never change, corrections are reversals (accounting.voucher.*)",
  "public.accounting_voucher_lines":
    "a voucher's lines: shown with the voucher (accounting.voucher.*)",
  "public.accounting_voucher_attachments":
    "a voucher's receipts: shown with the voucher (accounting.voucher.attachment.*)",
  "public.accounting_year_adoptions":
    "the adoption of a year's accounts: on the year's page and in the audit log",
  "public.accounting_year_reopenings":
    "requests to reopen an adopted year: on the year's page and in the audit log",
  "public.accounting_year_reopening_signatures":
    "the signatures of a reopening: shown with the request and in the audit log",
  // Payments (P3.6): shown on the request's and the club's payment pages,
  // every change in the audit log (payment.*); the record history stays
  // for the auditor (seven years, like the books).
  "public.payment_requests":
    "what a person owes for a place: on the request's page and the event's fee list (payment.*)",
  "public.payment_receipt_series":
    "the club's next receipt number (no personal data): taken when a payment is paid",
  "public.payments":
    "payment attempts and receipts: on the request's page and the club's payments (payment.*)",
  "public.payment_receipt_documents":
    "the receipts' stored PDFs (no personal data): linked from the payment",
  "public.payment_refunds":
    "refunds of a payment: shown with the payment and in the audit log (payment.refunded)",
  // Member fees (P3.7): plans and invoices on the treasurer's pages, every
  // change in the audit log (fee_plan.*, invoice.*); the record history
  // stays for the auditor (seven years, like the books).
  "public.fee_settings":
    "the club's fee settings (bank account, reminder fee, terms): on the fee settings page (fee_settings.changed)",
  "public.fee_plans": "fee plans: on the fee plans page (fee_plan.*)",
  "public.fee_exemptions":
    "exemptions from a fee (the reason can be sensitive): for those who manage fees (fee_exemption.*)",
  "public.fee_payers": "who pays a child's fees: on the family's fee page (fee_payer.changed)",
  "public.fee_invoice_runs": "invoice runs: on the runs page (invoice_run.sent)",
  "public.fee_invoice_series":
    "the club's next invoice number (no personal data): taken when invoices are issued",
  "public.fee_invoices":
    "invoices and credit notes: never edited once issued, on the invoice's page (invoice.*)",
  "public.fee_invoice_lines": "an invoice's lines: shown with the invoice (invoice.*)",
  "public.fee_invoice_payments":
    "payments of an invoice: shown with the invoice (invoice.payment_registered, invoice.paid)",
  "public.fee_payer_credits":
    "what a payer has left from before: on their fee page and the treasurer's list (fee.credit.*)",
  "public.fee_invoice_reminders":
    "reminders of an invoice and a charged reminder fee: shown with the invoice (invoice.reminded)",
  "public.exchange_rates": "the Riksbank's published exchange rates (global, no personal data)",
  // Team cash desks (P3.8): the desk's pages and the treasurer's overview,
  // every change in the audit log (cash_desk.*, cash_desk_entry.*,
  // cash_desk_contribution.*); entries are never edited; the record history
  // stays for the auditor (like the books).
  // Activity profiles (P3.23, ADR 0073).
  "public.activity_profiles":
    "the club's own activity profiles (no personal data): in the profile editor (activity_profile.*)",
  "public.club_tool_settings":
    "the tools the club uses (no personal data): on the profiles page (club.tool.changed)",
  "public.group_parts": "a group's parts (names only): on the group's page (group.parts.changed)",
  "public.group_part_members":
    "who is in a part of a group (IDs only): on the group's page (group.parts.changed)",
  "public.repertoire_works":
    "a group's works (no personal data): on the repertoire page (repertoire_work.*)",
  "public.repertoire_work_documents":
    "a work's sheet music (IDs only): on the repertoire page (repertoire_work.changed)",
  "public.badges": "the club's badges (no personal data): on their page (badge.*)",
  "public.badge_awards":
    "who has a badge (IDs only): on the person's page (person.badge.given, person.badge.taken_back)",
  "public.activity_works":
    "what is played at an activity (no personal data): on its page (activity.works.changed)",
  // The club's own look (P3.32, ADR 0092).
  "public.club_looks":
    "the club's colours, variant and logo (no personal data): on its settings page (club.look.*)",
  // Public club pages (P3.11, ADR 0077).
  "public.club_public_sites":
    "the club's public page (no personal data but who turned it on): on its settings page (public_site.*)",
  "public.group_public_settings":
    "what a group shows on the public page (no personal data): on the team's page (public_site.group_changed)",
  "public.public_marks":
    "single things shown or hidden on the public page (IDs only): where the thing is (public_site.thing_shown, .thing_hidden)",
  "public.public_contacts":
    "the public contacts, roles and functions (no people): on the settings page (public_site.contacts_changed)",
  "public.public_pictures":
    "the public page's pictures (what they show in words, type and size): in the post or on the settings page (public_picture.*, public_site.logo_added)",
  "public.public_posts":
    "what is written for the public page: the post's page has it as it is (public_post.*); earlier texts are not shown",
  "public.public_post_mentions": "who is written about (IDs only): in the post (public_post.*)",
  "public.public_picture_people": "who is in a picture (IDs only): in the post (public_picture.*)",
  "public.public_reports":
    "what visitors reported, with their own words: in the post while it is open (public_post.reported, public_picture.reported)",
  // The training library (P3.13, ADR 0078).
  "public.training_items":
    "the club's exercises and session plans (texts, the author's ID): on their pages (training_item.*)",
  "public.training_item_versions":
    "each saved version of an exercise or a plan (never changed): its item's page shows the latest",
  "public.training_session_blocks": "a session plan's blocks (never changed): on the plan's page",
  "public.training_pictures": "an exercise's pictures (their state and size): on the item's page",
  "public.training_version_pictures":
    "which pictures a version has (never changed): on the item's page",
  "public.activity_training_plans":
    "an activity's training plan (no personal data): on its page (activity.training_plans.changed)",
  "public.series_training_plans":
    "a series' training plans (no personal data): on its page (activity.series.training_plans_changed)",
  "public.training_publications":
    "which versions a club has shared (IDs only): on the item's page (training_item.shared, .withdrawn)",
  "public.shared_training_items":
    "what clubs have shared (texts, the club's name, no people): on the shared item's page",
  "public.shared_training_versions":
    "each shared version (texts and credits, never changed): on the shared item's page",
  "public.shared_training_pictures": "a shared version's pictures: on the shared item's page",
  // Match documentation (P3.22, ADR 0072).
  "public.match_formats":
    "the club's own sport formats (no personal data): in the format editor (match_format.*)",
  "public.match_formations":
    "the club's and the teams' formations (no personal data): in the format editor (match_formation.*)",
  "public.group_match_formats":
    "the forms of its sport a group plays (no personal data): on the group's rules (group.match_formats.changed)",
  "public.match_rule_notes":
    "the club's notes on the rules (no personal data): on the rule card (match_rule_note.changed)",
  "public.match_records":
    "a match's record, derived from its event log: on the match's page (match.*)",
  "public.match_people":
    "the people a match's events name (IDs only): who played is for the coaches only (ADR 0072 decision 7)",
  "public.cash_desk_categories":
    "the club's cash desk categories (no personal data): on the categories page (cash_desk_category.*)",
  "public.cash_desks":
    "a group's cash desk and its balance: on the desk's page and the overview (cash_desk.*)",
  "public.cash_desk_entries":
    "a desk's entries, never edited (a mistake is reversed): in the desk's ledger (cash_desk_entry.*)",
  "public.cash_desk_entry_receipts":
    "receipts attached to an entry: shown with the entry (cash_desk_entry.receipt_attached)",
  "public.cash_desk_contributions":
    "contributions asked for: on the desk's page (cash_desk_contribution.requested, .cancelled)",
  "public.cash_desk_contribution_shares":
    "who was asked and who has paid (a cancellation's reason can be sensitive): for the keepers (cash_desk_contribution.*)",
  "public.cash_desk_transfers":
    "transfers between desks and the club: in the desks' ledgers (cash_desk.transferred)",
  "public.cash_desk_reconciliations":
    "reconciliations of a desk: on the desk's page (cash_desk.reconciled)",
  // Club budgets (P3.10): every change in the audit log (budget.*); the
  // record history keeps the lines' earlier amounts for the auditor.
  "public.budget_settings":
    "who adopts the club's budget (no personal data): on the budget pages (budget.settings.changed)",
  "public.budget_categories":
    "the club's budget categories (no personal data): on the categories page (budget.category.*)",
  "public.budgets": "the club's budgets (no personal data): on the budget pages (budget.*)",
  "public.budget_versions":
    "a budget's versions, never changed once adopted: on the budget's page (budget.version.*)",
  "public.budget_lines":
    "budgeted amounts (no personal data): in the budget's editor (budget.lines.changed)",
  "public.budget_papers":
    "PDFs made for a meeting (figures and IDs): on the budget's page (budget.papers.*)",
  // Automations (P3.18): the catalogue and a club's installations, every
  // change in the audit log (applet.*, automation.*).
  "public.applets":
    "the applet catalogue (no personal data): on the catalogue and review pages (applet.*)",
  "public.applet_versions":
    "applet versions (a manifest, never changed; review fields): on the applet's page (applet.*)",
  "public.automation_installations":
    "a club's installed automations: on the automations page (automation.installed, automation.changed)",
  // Watches (P3.19): what a club follows and its marks on news items, every
  // change of a subscription and every forwarding in the audit log (watch.*).
  "public.club_watch_subscriptions":
    "the sources a club follows and their keywords: on the sources page (watch.subscribed, watch.changed, watch.unsubscribed)",
  "public.club_watch_item_states":
    "read and handled marks on news items (no personal data beyond who marked): shown in the inbox (watch.item.forwarded)",
  "updates.*": "the published updates of the mobile app, no club data (P3.17)",
};

const byTable = new Map(HISTORY_POLICY.map((p) => [p.table, p]));
const byResource = new Map(HISTORY_POLICY.map((p) => [p.resource, p]));

export const policyOfTable = (table: string): TablePolicy | undefined => byTable.get(table);
export const policyOfResource = (resource: HistoryResource): TablePolicy | undefined =>
  byResource.get(resource);

export function isNeverShown(table: string): boolean {
  const [schema] = table.split(".");
  return table in NEVER_SHOWN || `${schema}.*` in NEVER_SHOWN;
}

/** How a column is shown; columns the policy does not list are name_only. */
export function ruleOf(policy: TablePolicy, column: string): ColumnRule {
  if ((ALWAYS_HIDDEN as readonly string[]).includes(column)) return "hidden";
  return policy.columns[column] ?? "name_only";
}

/** Label keys of every value column, for the audit log's changed fields (first wins). */
export const FIELD_LABELS: ReadonlyMap<string, string> = (() => {
  const labels = new Map<string, string>();
  for (const p of HISTORY_POLICY) {
    for (const [column, rule] of Object.entries(p.columns)) {
      if (typeof rule === "object" && !labels.has(column)) labels.set(column, rule.label);
    }
  }
  return labels;
})();

/** Every message key the policy uses (labels and enum prefixes), for the catalogue test. */
export function policyMessageKeys(): { labels: string[]; enums: string[] } {
  const labels = new Set<string>();
  const enums = new Set<string>();
  const addFormat = (f: ValueFormat) => {
    if (typeof f === "object" && "enum" in f) enums.add(f.enum);
    if (typeof f === "object" && "list" in f && typeof f.list === "object") enums.add(f.list.enum);
  };
  for (const p of HISTORY_POLICY) {
    for (const rule of Object.values(p.columns)) {
      if (typeof rule !== "object") continue;
      labels.add(rule.label);
      if (rule.kind === "value" || rule.kind === "shared") addFormat(rule.format);
    }
  }
  return { labels: [...labels].sort(), enums: [...enums].sort() };
}
