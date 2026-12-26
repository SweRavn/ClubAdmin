// SPDX-License-Identifier: AGPL-3.0-only
// Expected failures of the domain services, with a stable machine-readable
// code. They are ProblemErrors, so endpoints answer with the mapped problem
// type and the code as `detail`. Codes and messages never contain personal
// data; database errors are not attached as causes (their `detail` may hold
// values such as an email address).

import type { ProblemSlug } from "@laganda/shared";

import { ProblemError } from "../http/problem-error.ts";

export const DOMAIN_ERRORS = {
  not_found: "not-found",
  not_allowed: "forbidden",
  // Anti-abuse (S.1 part B)
  /** Too many clubs created today by people with this email domain. */
  club_creation_domain_limit: "rate-limited",
  suspicious_network_invalid: "validation",
  suspicious_network_exists: "conflict",
  suspicious_networks_full: "conflict",
  invalid_input: "validation",
  /** A pagination cursor that is not an item of the list (any more). */
  invalid_cursor: "bad-request",
  // History and audit (P1.9)
  /** A panel with more records than HISTORY_SCOPE_MAX: use the club-wide view. */
  history_scope_too_large: "conflict",
  /** A period longer than allowed (90 days for filtered changes, 400 for the audit log). */
  range_too_large: "validation",
  /** A history read ran into the history pool's statement timeout. */
  history_timeout: "unavailable",
  // Questions about personal data (P3.31, ADR 0091)
  /** Too many questions from this person, or from outside to this club, today. */
  privacy_case_limit: "rate-limited",
  /** Nobody in the club could answer without answering a question about themselves. */
  privacy_case_nobody: "conflict",
  /** The conversation is read and answered after opening the case, which is logged. */
  privacy_case_not_opened: "conflict",
  privacy_case_closed: "conflict",
  /** A question that waits is closed with an answer, or as withdrawn. */
  privacy_case_not_answered: "conflict",
  /** The conversation has as many messages as one can have. */
  privacy_case_full: "conflict",
  /** The server cannot send email: an answer to an outsider would reach nobody. */
  privacy_case_no_email: "unavailable",
  // people
  protected_address: "validation",
  invalid_personal_identity_number: "validation",
  personal_identity_number_mismatch: "validation",
  encryption_unavailable: "unavailable",
  merge_not_allowed: "conflict",
  merge_undo_expired: "conflict",
  merge_undo_conflict: "conflict",
  // accounts
  email_taken: "conflict",
  account_exists: "conflict",
  too_young_for_account: "conflict",
  // Changing the login email (P2.7d, ADR 0057)
  email_unchanged: "validation",
  email_code_invalid: "validation",
  email_code_expired: "conflict",
  email_change_unavailable: "unavailable",
  // clubs and roles
  club_slug_taken: "conflict",
  unsupported_country: "validation",
  invalid_organization_number: "validation",
  role_already_assigned: "conflict",
  last_club_manager: "conflict",
  not_a_club_manager: "forbidden",
  handover_invalid: "conflict",
  // groups
  /** A full group: adding a member needs overCapacity (P1.10a). */
  group_full: "conflict",
  /** A group owner must be an adult member of the club with a login (P1.10a). */
  owner_not_eligible: "conflict",
  group_cycle: "conflict",
  group_parent_invalid: "validation",
  group_archived: "conflict",
  group_has_children: "conflict",
  group_in_use: "conflict",
  // Sections and collections (P3.20, ADR 0069)
  /** Groups nest at most five levels below the club (GROUP_MAX_LEVELS). */
  group_too_deep: "conflict",
  /** The endpoint does not apply to the group's kind (activities on a section, a collection's parent). */
  not_for_group_kind: "conflict",
  /** A collection's picks must be groups of the club that are not collections. */
  collection_group_invalid: "validation",
  already_group_owner: "conflict",
  // Calendar subscriptions (P1.11, ADR 0044)
  too_many_feeds: "conflict",
  feed_scope_invalid: "validation",
  /** The installation has calendar feeds off (or no key to sign answer links). */
  protection_removal_not_allowed: "forbidden",
  not_a_full_guardian: "forbidden",
  calendar_feeds_unavailable: "not-found",
  answer_link_invalid: "not-found",
  /** The activity ended or the feed was revoked. */
  answer_link_expired: "gone",
  // Waiting lists (P1.10b, ADR 0043)
  /** The group takes no applications (admission_mode = closed, or direct and not full). */
  admission_closed: "conflict",
  already_on_waitlist: "conflict",
  not_on_waitlist: "conflict",
  /** The entry is closed (or in a status the step does not apply to). */
  waitlist_entry_closed: "conflict",
  /** Someone waiting is ahead: offering or admitting needs a reason. */
  out_of_order_reason_required: "validation",
  /** People are waiting: adding a member directly needs a reason. */
  queue_bypass_reason_required: "validation",
  priority_reason_required: "validation",
  join_request_rejected: "conflict",
  // memberships
  already_member: "conflict",
  join_not_allowed: "forbidden",
  not_a_member: "conflict",
  already_in_group: "conflict",
  // guardianships
  guardianship_exists: "conflict",
  invitation_invalid: "conflict",
  // Families (P1.3)
  birth_date_in_future: "validation",
  rights_not_allowed: "forbidden",
  guardianship_kind_not_allowed: "forbidden",
  too_young_to_link: "conflict",
  reason_required: "validation",
  adult_decision_not_open: "conflict",
  invitation_not_pending: "conflict",
  person_has_account: "conflict",
  /** A club manager without a second factor ending a full guardian's guardianship. */
  mfa_required: "mfa-required",
  // Sign-up and joining (P1.1)
  profile_incomplete: "conflict",
  email_not_verified: "forbidden",
  club_creation_not_allowed: "forbidden",
  creation_request_exists: "conflict",
  join_request_exists: "conflict",
  not_guardian: "forbidden",
  invitation_email_mismatch: "conflict",
  /** An operator's invitation, while the club has a manager (P3.26). */
  invitation_not_yet: "conflict",
  invitation_email_unavailable: "unavailable",
  role_preset_not_allowed: "forbidden",
  group_role_not_allowed: "forbidden",
  club_has_manager: "conflict",
  // Member register (P1.2)
  register_filter_not_allowed: "forbidden",
  export_limit_reached: "rate-limited",
  export_not_available: "conflict",
  export_storage_unavailable: "unavailable",
  invalid_end_date: "validation",
  membership_status_invalid: "conflict",
  // Adding and importing members (P1.3b)
  member_number_taken: "conflict",
  start_date_invalid: "validation",
  minor_email_not_allowed: "validation",
  consent_note_required: "validation",
  invitation_limit_reached: "rate-limited",
  import_storage_unavailable: "unavailable",
  import_format_unsupported: "validation",
  import_file_too_large: "validation",
  import_file_missing: "conflict",
  import_not_uploaded: "conflict",
  import_not_in_review: "conflict",
  import_not_cancellable: "conflict",
  import_mapping_incomplete: "validation",
  import_limit_reached: "rate-limited",
  // Activities (P1.4)
  location_name_taken: "conflict",
  location_archived: "conflict",
  /** Activities, series, events, shifts or the club's car pool start use it: archive it instead. */
  location_in_use: "conflict",
  invalid_recurrence: "validation",
  nonexistent_local_time: "validation",
  series_too_long: "validation",
  series_change_in_past: "conflict",
  not_a_series_session: "conflict",
  range_too_long: "validation",
  group_not_managed: "forbidden",
  activity_cancelled: "conflict",
  // P2.11: a jersey number another open membership of the group has.
  jersey_number_taken: "conflict",
  activity_not_cancelled: "conflict",
  // Responses and attendance (P1.5)
  activity_has_responses: "conflict",
  response_not_requested: "conflict",
  response_closed: "conflict",
  not_on_roster: "conflict",
  activity_ended: "conflict",
  activity_not_started: "conflict",
  attendance_locked: "forbidden",
  /** "Done" (P3.33): the club does not tell parents, or not now. */
  absence_notices_off: "conflict",
  absence_notices_closed: "conflict",
  correction_reason_required: "validation",
  not_a_club_member: "validation",
  recorded_at_out_of_range: "validation",
  // Events with sign-up (P1.6)
  registration_closed: "conflict",
  registration_not_open: "conflict",
  event_full: "conflict",
  already_registered: "conflict",
  not_registered: "conflict",
  not_in_audience: "conflict",
  cancellation_closed: "conflict",
  no_offer: "conflict",
  offer_expired: "conflict",
  event_cancelled: "conflict",
  event_not_draft: "conflict",
  event_not_published: "conflict",
  answer_required: "validation",
  answer_invalid: "validation",
  activity_has_call_up: "conflict",
  activity_in_other_event: "conflict",
  capacity_below_confirmed: "conflict",
  questions_locked: "conflict",
  event_period_invalid: "validation",
  // Notifications (P1.7)
  /** Email cannot be turned off for a category whose notices all require it. */
  notification_mandatory: "validation",
  push_not_available: "conflict",
  unsubscribe_token_invalid: "bad-request",
  // Privacy (P1.8a)
  consent_purpose_not_asked: "conflict",
  /** Photo, video, streaming and contact purposes for a protected person. */
  consent_not_applicable: "conflict",
  /** The person has not reached the consent age, or a guardian gives past it. */
  consent_age_required: "forbidden",
  consent_text_outdated: "conflict",
  consent_text_language_required: "validation",
  /** Leaving (or removing everything) while holding club roles, leader functions or ownerships. */
  roles_must_be_removed: "conflict",
  /** Leaving while invoices from the club are neither paid nor written off. */
  outstanding_invoices: "conflict",
  /** A board setting changed without a recorded decision. */
  decision_required: "validation",
  decision_invalid: "validation",
  // Privacy (P1.8b): "download my data", account deletion, ward erasure
  /** The file of a data export was deleted (after seven days) or never written. */
  export_expired: "conflict",
  /** An erasure of the person is already scheduled or running. */
  erasure_pending: "conflict",
  /** Roles, leader functions, ownerships or invoices remain (the preview names them). */
  erasure_blocked: "conflict",
  /** A ward with a login of their own deletes their account themselves. */
  ward_has_login: "conflict",
  /** Erasure needs the retention role, which this installation has not configured. */
  erasure_unavailable: "unavailable",
  // Billing (P0.12)
  plan_not_found: "not-found",
  no_subscription: "not-found",
  subscription_transition_invalid: "conflict",
  // Billing (P1.13)
  price_not_available: "conflict",
  paid_plan_unavailable: "conflict",
  billing_details_incomplete: "conflict",
  terms_not_accepted: "validation",
  payment_method_unavailable: "conflict",
  invoice_not_found: "not-found",
  invoice_not_open: "conflict",
  payment_exceeds_balance: "conflict",
  payment_reference_used: "conflict",
  credit_lines_invalid: "validation",
  credit_exceeds_invoice: "conflict",
  open_invoices: "conflict",
  pdf_unavailable: "unavailable",
  plan_key_taken: "conflict",
  provider_signature_invalid: "bad-request",
  // Club-defined roles (P1.15 A2).
  role_changed: "conflict",
  role_locked: "conflict",
  invalid_replacement_role: "validation",
  permission_not_for_group_roles: "validation",
  /** Assigning a role with permissions the caller does not hold (no escalation). */
  role_not_allowed: "forbidden",
  // At least two administrators; suspending one (P1.15 A3).
  /** Fewer than two administrators who count, outside the grace period: no new members. */
  club_needs_administrators: "conflict",
  // Club types (P1.15 B)
  club_type_unavailable: "validation",
  club_type_exists: "conflict",
  club_type_built_in: "conflict",
  club_type_role_exists: "conflict",
  club_type_role_required: "conflict",
  club_type_role_names_required: "validation",
  /** A club's own role needs a name in the club's language and English (P2.7b). */
  role_names_required: "validation",
  template_role_exists: "conflict",
  /** The change would leave fewer than two administrators (database constraint). */
  administrators_minimum: "conflict",
  not_an_administrator: "conflict",
  suspension_requested: "conflict",
  suspension_not_open: "conflict",
  /** The target, the initiator, or someone who may not confirm. */
  suspension_not_allowed: "forbidden",
  grace_already_extended: "conflict",
  no_grace_period: "conflict",
  // Chat (P2.1, ADR 0047)
  /** Reading or writing messages needs an active membership (guardians join visibly). */
  chat_not_a_member: "forbidden",
  /** A direct message to someone else's child, or from a child to an adult outside their groups. */
  chat_child_protected: "forbidden",
  chat_self: "validation",
  /** The person has no relationship to the club. */
  chat_not_in_club: "validation",
  /** Someone who is not of the channel's groups (or, for a child adding, not a child of them). */
  chat_member_not_allowed: "forbidden",
  /** The group's channel follows the group: its members, name and archiving. */
  chat_default_channel: "conflict",
  leaders_chat_off: "forbidden",
  leaders_chat_no_leaders: "conflict",
  /** Direct messages keep their two members. */
  chat_direct_members: "conflict",
  /** The guardian rule requires this guardian while their child is with another adult. */
  chat_guardian_required: "conflict",
  chat_message_hidden: "conflict",
  /** A resent message ID that belongs to another message. */
  chat_message_conflict: "conflict",
  // Child safety (P2.1 part B).
  /** A muted member writes nothing in the club's chats until the mute ends. */
  chat_muted: "forbidden",
  /** ADR 0047 rule 9: the club requires a valid background check (P2.8). */
  chat_background_check: "forbidden",
  // Background checks (P2.8)
  /** A duty that needs a check: sign-up, assignment and taking a swap refused without one. */
  background_check_required: "forbidden",
  /** Nobody ticks off their own certificate. */
  background_check_own: "forbidden",
  /** The plugin did not accept what was shown (too old, a date in the future). */
  background_check_not_verified: "validation",
  /** The club turned the background-check plugin of its country off. */
  background_check_off: "conflict",
  /** A check type the club's plugin does not have. */
  background_check_type_unknown: "validation",
  /** A club may only be stricter than the plugin (a weaker category or longer interval). */
  background_check_weaker: "validation",
  /** The person is not in the club. */
  background_check_not_in_club: "validation",
  // P2.9 (ADR 0054): programmes and templates.
  programme_template_too_large: "validation",
  programme_day_offset_invalid: "validation",
  programme_source_empty: "validation",
  programme_slot_unknown: "validation",
  programme_range_too_long: "validation",
  /** Laying out refused (the preview lists why); the first refusal's code is the detail's. */
  programme_slot_unmapped: "validation",
  programme_location_archived: "conflict",
  programme_duty_type_archived: "conflict",
  programme_group_unavailable: "conflict",
  programme_event_exists: "conflict",
  programme_not_untouched: "conflict",
  programme_template_archived: "conflict",
  // P2.10 (ADR 0056): call-ups across groups, for series, revoked.
  /** Removing someone after the call-up went out needs a reason (a revocation). */
  revocation_reason_required: "validation",
  /** No changes to a call-up after the start: attendance takes over. */
  activity_started: "conflict",
  /** An event's sessions are called up from its registrations (ADR 0038). */
  event_session: "conflict",
  /** Only active members of the club, never its leaders, are called up. */
  not_callable: "validation",
  /** One does not report one's own message. */
  chat_report_own: "conflict",
  /** The request to read is not open, was made by the caller, or lapsed. */
  chat_read_not_confirmable: "conflict",
  /** Reading a reported chat needs a request confirmed by a second officer. */
  chat_read_not_confirmed: "forbidden",
  chat_report_closed: "conflict",
  // Profile pictures (P3.3, ADR 0061).
  /** No object storage is configured (pictures need it). */
  pictures_storage_unavailable: "unavailable",
  picture_type_not_allowed: "unsupported-media-type",
  picture_too_large: "payload-too-large",
  /** Below the consent age only a guardian sets or removes the picture. */
  picture_child_needs_guardian: "forbidden",
  /** Too many uploads in a day. */
  picture_upload_limit: "rate-limited",
  /** The upload was already completed, failed or was replaced. */
  picture_upload_not_open: "conflict",
  // Dietary needs (P3.4, ADR 0062)
  /** Saving without the explicit consent (GDPR art. 9). */
  dietary_consent_required: "validation",
  /** The person gives it from the consent age, a guardian below it. */
  dietary_consent_age: "forbidden",
  /** The dietary list of an event that serves no food. */
  event_serves_no_food: "conflict",
  // The file archive (P2.2, ADR 0049).
  /** No object storage is configured (uploads and downloads need it). */
  documents_storage_unavailable: "unavailable",
  /** Not on the allow list of file types. */
  document_type_not_allowed: "unsupported-media-type",
  document_too_large: "payload-too-large",
  /** The upload would take the club over its storage limit. */
  storage_limit_exceeded: "conflict",
  folder_name_taken: "conflict",
  folder_too_deep: "conflict",
  folder_too_many: "conflict",
  /** A folder with content is deleted only after a confirmation. */
  folder_not_empty: "conflict",
  // Announcements (P2.3, ADR 0053).
  announcement_withdrawn: "conflict",
  announcement_already_sent: "conflict",
  audience_outside_group: "validation",
  announcement_email_limit: "conflict",
  announcement_expiry_past: "validation",
  announcement_schedule_past: "validation",
  /** A top-level folder always has its own audience. */
  audience_required: "validation",
  /** A group or role of the audience is not the club's (or not of the right kind). */
  audience_invalid: "validation",
  /** Files move only between folders of the same club or group. */
  document_move_scope: "conflict",
  /** The version is not clean (being uploaded or scanned, or refused). */
  document_not_ready: "conflict",
  document_version_not_uploading: "conflict",
  // P2.2 part B.
  /** The upload would take a group over the limit the club gave it. */
  storage_limit_group_exceeded: "conflict",
  /** A club limit over the operator's, or group limits over the club's. */
  storage_limit_invalid: "validation",
  /** A deletion date is a day after today. */
  delete_after_past: "validation",
  /** A notice has at most NOTICE_ATTACHMENTS_MAX documents. */
  notice_attachments_full: "conflict",
  // Governing documents (P2.4, ADR 0049 decision 1B).
  /** Series hold governing documents only, at the top level. */
  folder_series: "conflict",
  /** A governing document changes through its own endpoints (not the file archive's). */
  document_governing: "conflict",
  /** Adopted documents (and their series) are archived, never deleted or changed. */
  document_adopted: "conflict",
  /** Not a series of governing documents. */
  series_not_found: "not-found",
  /** The version to adopt is no longer the draft (it changed, or was adopted). */
  governing_draft_changed: "conflict",
  /** The document has no draft to adopt. */
  governing_no_draft: "conflict",
  /** A settings marker names no board setting, or its value is not allowed. */
  governing_setting_invalid: "validation",
  /** The text marks settings: the decision's body is needed. */
  governing_decision_body_required: "validation",
  /** The adoption's dates: adopted today or earlier, effective on or after it. */
  governing_dates_invalid: "validation",
  /** The meeting is not the club's. */
  governing_meeting_invalid: "validation",
  /** Only another adopted governing document of the club is superseded. */
  governing_supersede_invalid: "validation",
  /** A signed draft is locked: a change is a new version, signed again. */
  governing_signed: "conflict",
  /** A signer named twice, or not a member of the club. */
  signers_invalid: "validation",
  already_signed: "conflict",
  // Meetings and tasks (P2.4 part B).
  /** Two of the club's agenda templates would have the same name. */
  agenda_template_name_taken: "conflict",
  /** A presenter or assignee is not a member of the club. */
  agenda_person_invalid: "validation",
  /** Minutes are assembled from an agenda with items. */
  agenda_empty: "conflict",
  /** The first time, the minutes need a series to go in. */
  minutes_series_required: "validation",
  // Car pools (P2.5, ADR 0048).
  /** The activity has no car pool: transport mode not "own", cancelled. */
  carpool_closed: "conflict",
  /** The trip has started: cars and seats are no longer changed (but the distance). */
  carpool_started: "conflict",
  /** Only adults taking part, or guardians of a participant, offer cars. */
  carpool_driver_not_eligible: "forbidden",
  /** The caller already offers a car that way. */
  carpool_offer_exists: "conflict",
  /** Fewer seats than are booked. */
  carpool_seats_taken: "conflict",
  /** "Willing to drive" has no seats to book. */
  carpool_not_bookable: "conflict",
  carpool_full: "conflict",
  /** The passenger already has a seat that way. */
  carpool_already_booked: "conflict",
  /** The passenger neither takes part nor is a guardian of a participant. */
  carpool_not_participant: "validation",
  /** The driver does not book their own car. */
  carpool_own_car: "validation",
  /** The child is younger than the age their guardians allow booking from. */
  carpool_self_booking_age: "forbidden",
  /** Only a seat waiting for a guardian's confirmation is confirmed. */
  carpool_not_pending: "conflict",
  /** Old car pools are deleted up to today at most. */
  carpool_before_invalid: "validation",
  // Expense claims (P2.5 part B).
  /** The board has decided no mileage rate: reimbursement is off. */
  mileage_off: "conflict",
  /** A drive that is not the caller's car, not started, "willing" only or not the group's. */
  claim_drive_invalid: "validation",
  /** A drive with no distance (neither the driver's nor the place's). */
  claim_distance_missing: "validation",
  /** A drive already in a claim that is not rejected. */
  claim_drive_claimed: "conflict",
  /** Nobody attests their own claim. */
  claim_own: "forbidden",
  /** The claim was decided already. */
  claim_decided: "conflict",
  /** More claims than one export holds: a shorter period. */
  export_too_large: "conflict",
  // Purchase claims and paying claims (P3.9, ADR 0048 as amended).
  /** Bought in the future. */
  claim_date_invalid: "validation",
  /** Not one of the club's active cost categories. */
  claim_category_invalid: "validation",
  /** Not a receipt the caller uploaded for claims, or on another claim already. */
  claim_receipt_invalid: "validation",
  /** The claim's group has no active cash desk to charge. */
  claim_desk_unavailable: "conflict",
  /** Not approved, paid already, nothing to pay or in another currency. */
  claim_not_payable: "conflict",
  claim_in_batch: "conflict",
  // Not an active project (or cost centre) of the club, or it keeps no books here.
  project_invalid: "validation",
  cost_centre_invalid: "validation",
  // Booked already: moved with a voucher of its own.
  claim_booked: "conflict",
  payout_account_invalid: "validation",
  payout_account_kind_unavailable: "validation",
  /** A payment file needs every claimant's account. */
  payout_account_missing: "conflict",
  /** An account was changed after the batch was made: cancel it and make a new one. */
  payout_account_changed: "conflict",
  /** The payee has no Swedish mobile number or personal identity number. */
  payout_identity_missing: "conflict",
  /** The club's own account (the fee settings) is not set. */
  payout_debtor_missing: "conflict",
  payout_method_unavailable: "conflict",
  /** Before today (to pay), in the future or before the approval (paid). */
  payout_date_invalid: "validation",
  /** The batch is paid or cancelled. */
  payout_batch_closed: "conflict",
  /** The provider pays it out: it can no longer be cancelled. */
  payout_batch_started: "conflict",
  // Buying out duties (P3.9, ADR 0050 as amended).
  /** The group offers no buying out this season. */
  duty_buyout_unavailable: "conflict",
  /** The price is another than the one shown: show it again. */
  duty_buyout_price_changed: "conflict",
  /** More shares than the player has left. */
  duty_buyout_none_left: "conflict",
  /** Paid, cancelled or being paid right now. */
  duty_buyout_closed: "conflict",
  /** The shift is closer than the group's last day for buying out. */
  duty_buyout_too_late: "conflict",
  /** The shift is being bought out or swapped. */
  duty_buyout_open: "conflict",
  /** The duty type's price is above its highest price. */
  duty_buyout_price_above_cap: "validation",
  /** Nothing is left of the payer's credit: it paid another invoice or was refunded. */
  fee_credit_used: "conflict",
  // Volunteer duties (P2.6, ADR 0050).
  /** The country pack or the club forbids a duty with an adult alone with children. */
  duty_alone_with_children_forbidden: "conflict",
  /** An archived duty type gets no new shifts. */
  duty_type_archived: "conflict",
  /** The club has an active duty type with that name. */
  duty_type_name_taken: "conflict",
  /** As many as needed are on the shift. */
  duty_shift_full: "conflict",
  /** The shift has started: no more sign-ups or cancellations. */
  duty_shift_started: "conflict",
  /** Below the duty type's minimum age. */
  duty_too_young: "forbidden",
  /** Several of the family's players could be counted: choose one. */
  duty_counts_for_required: "validation",
  /** Not a player of the shift's group (or the club) in the family. */
  duty_counts_for_invalid: "validation",
  /** One signs up oneself or one's children (with the right to act for them). */
  duty_person_invalid: "validation",
  /** The person is on the shift already. */
  duty_already_assigned: "conflict",
  /** A leader's assignment is changed by the leaders. */
  duty_assigned_by_leader: "forbidden",
  /** Fewer needed than are on the shift. */
  duty_needed_below_filled: "conflict",
  /** Not one of the club's seasons. */
  duty_season_invalid: "validation",
  /** The activity or event is not the group's (or the club's). */
  duty_source_invalid: "validation",
  /** Done or missed only once the shift has started. */
  duty_shift_not_started: "conflict",
  /** The club does not let its groups choose their visibility. */
  duty_visibility_locked: "forbidden",
  /** The shift is offered already. */
  duty_swap_open: "conflict",
  /** The swap was taken, declined or withdrawn. */
  duty_swap_closed: "conflict",
  /** One does not take or ask for one's own shift. */
  duty_swap_own: "validation",
  // Plugins (P2.7, ADR 0051)
  /** No such plugin is installed on this installation. */
  plugin_not_installed: "not-found",
  /** The plugin does not serve the club's country. */
  plugin_wrong_country: "validation",
  /** The configuration does not match the plugin's manifest. */
  plugin_config_invalid: "validation",
  /** A secret the plugin does not declare. */
  plugin_secret_unknown: "validation",
  /** The plugin is not enabled for the club. */
  plugin_disabled: "conflict",
  /** The plugin failed, took too long or answered outside the contract. */
  plugin_unavailable: "unavailable",
  /** No such period of the scheme. */
  grant_period_unknown: "not-found",
  /** The report is locked already. */
  grant_report_locked: "conflict",
  /** Lock the report before exporting it. */
  grant_report_not_locked: "conflict",
  // Bookkeeping (P3.5, ADR 0063)
  /** The club keeps no books here (enable bookkeeping first). */
  accounting_off: "conflict",
  /** Bookkeeping is enabled already. */
  accounting_on_already: "conflict",
  /** The club does not report VAT (turn VAT on in the settings). */
  accounting_vat_off: "conflict",
  /** The period's VAT is settled already (reverse that settlement first). */
  vat_settlement_exists: "conflict",
  /** No VAT to settle in the period. */
  vat_settlement_empty: "conflict",
  /** The account is kept in another currency: its lines need an amount in that currency. */
  account_currency_mismatch: "validation",
  /** The year's currency accounts are revalued already on or after that date. */
  revaluation_exists: "conflict",
  /** No currency account needs revaluing. */
  revaluation_empty: "conflict",
  /** A currency account's opening balance has no foreign amount to revalue from. */
  revaluation_opening_unknown: "conflict",
  /** The SIE file is larger than an import takes. */
  sie_too_large: "validation",
  /** No such chart template in the club's country pack. */
  accounting_template_unknown: "validation",
  /** The country does not allow this book currency. */
  accounting_currency_not_allowed: "validation",
  /** A new fiscal year starts the day after the last one ends (or ends the day before the first). */
  fiscal_year_not_adjacent: "conflict",
  /** The fiscal year is closed or adopted. */
  fiscal_year_not_open: "conflict",
  /** The book currency and method are fixed once a voucher is posted. */
  fiscal_year_has_posted: "conflict",
  /** No fiscal year covers the date. */
  fiscal_year_missing: "conflict",
  /** The date is in a locked period. */
  accounting_period_locked: "conflict",
  /** The club's chart has this account number already. */
  account_number_taken: "conflict",
  /** The number says nothing about the account's kind in this country: give it. */
  account_kind_unknown: "validation",
  /** The account is used (or a posting rule names it): deactivate it instead. */
  account_in_use: "conflict",
  /** The account is deactivated. */
  account_inactive: "validation",
  /** No such account, cost centre, project or series in the club's books. */
  accounting_reference_unknown: "validation",
  /** Not a VAT code of the club's country. */
  vat_code_unknown: "validation",
  /** The fiscal year has a series with this code already. */
  series_code_taken: "conflict",
  /** A posted voucher never changes: reverse it. */
  voucher_posted: "conflict",
  /** Debit and credit differ, or the voucher has fewer than two lines. */
  voucher_unbalanced: "validation",
  /** Only a posted voucher is reversed. */
  voucher_not_posted: "conflict",
  /** The voucher is reversed already. */
  voucher_reversed_already: "conflict",
  /** The voucher must be attested before it is posted (attestation, when the club turns it on). */
  voucher_needs_attestation: "conflict",
  /** A line in another currency needs its rate. */
  exchange_rate_missing: "validation",
  /** The Riksbank's rates cannot be fetched right now (try again, or give the rate by hand). */
  exchange_rate_unavailable: "unavailable",
  /** The club's posting rules name no account for the role. */
  /** Drafts remain in the year or the period being locked: post or delete them first. */
  fiscal_year_has_drafts: "conflict",
  /** An earlier year is still open: years are closed in order. */
  fiscal_year_previous_open: "conflict",
  /** The next year is closed: reopen it first. */
  fiscal_year_next_closed: "conflict",
  fiscal_year_not_closed: "conflict",
  /** The year is adopted (or locked by closing): only a signed reopening request reopens it. */
  fiscal_year_reopen_needs_signatures: "conflict",
  /** The year's accounts are adopted already (reopen it to adopt again). */
  fiscal_year_adopted: "conflict",
  /** The adoption is dated before the year ends. */
  adoption_before_year_end: "validation",
  /** The meeting, decision or document named in an adoption is not the club's. */
  adoption_reference_unknown: "validation",
  /** The treasurer reopens this year alone (it is closed, not adopted, and the lock rule is adoption). */
  reopening_not_needed: "conflict",
  /** The year has a pending reopening request already. */
  reopening_pending: "conflict",
  /** The signers do not meet the club's rule (too few, not allowed to sign, or no auditor). */
  reopening_signers_invalid: "validation",
  /** The reopening request is no longer pending. */
  reopening_not_pending: "conflict",
  /** The balance sheet does not balance (the opening balances are wrong). */
  accounting_balance_mismatch: "conflict",
  accounting_object_code_taken: "conflict",
  posting_role_unmapped: "conflict",
  // Payments (P3.6, ADR 0064)
  /** The request is paid, cancelled or refunded. */
  payment_request_not_open: "conflict",
  /** An attempt of the request is under way already (double click, another device). */
  payment_pending: "conflict",
  /** Only a paid payment is refunded. */
  payment_not_paid: "conflict",
  /** The refunds would exceed what was paid. */
  refund_too_large: "validation",
  /** The provider could not be reached or refused the call; try again. */
  payment_provider_unavailable: "unavailable",
  /** The provider may still answer: a treasurer ends a payment by hand only after a while. */
  payment_answer_expected: "conflict",
  // Member fees (P3.7, ADR 0065)
  /** The club's country pack has no invoicing rules: the club cannot invoice. */
  fees_unavailable: "conflict",
  fees_leader_view_off: "forbidden",
  /** The bank account number fails its check digit or format. */
  bank_account_invalid: "validation",
  /** The kind of bank account is not used in the club's country. */
  bank_account_kind_unavailable: "validation",
  /** The reminder fee is above what the country allows. */
  reminder_fee_too_high: "validation",
  /** A reminder fee needs terms that state it. */
  reminder_fee_needs_terms: "validation",
  /** A group of the plan is not the club's. */
  fee_plan_targets_invalid: "validation",
  /** The fee plan is not active. */
  fee_plan_inactive: "conflict",
  /** No fiscal year or season contains the date. */
  fee_period_unknown: "conflict",
  /** As many runs as the club may have computed or under way at once. */
  fee_runs_open: "conflict",
  /** The run is not in a state for this (being computed or sent, or done). */
  fee_run_state: "conflict",
  /** The run has no invoices to send. */
  fee_run_empty: "conflict",
  /** Why a run waits again: what it would invoice changed since the preview. */
  fee_run_changed: "conflict",
  /** Why a run failed: an unexpected error, tried several times. */
  fee_run_error: "conflict",
  /** The payer must be the person or a guardian who acts for them. */
  fee_payer_invalid: "validation",
  /** The person is already exempted from the fee for that period. */
  fee_exemption_exists: "conflict",
  /** The invoice is wholly credited already. */
  invoice_credited: "conflict",
  /** The credit is more than is left on the line. */
  credit_too_large: "validation",
  /** A line is not on the invoice. */
  invoice_line_unknown: "validation",
  // Automations and applets (P3.18, ADR 0066)
  /** A manifest that fails the checks beyond its schema (the reason is the code's suffix in logs only). */
  applet_invalid: "validation",
  /** Another applet has the key. */
  applet_key_taken: "conflict",
  /** The version exists already, or is not newer than the latest. */
  applet_version_exists: "conflict",
  /** The applet is not the club's, or cannot be submitted, withdrawn or reviewed in its state. */
  applet_state: "conflict",
  /** A blocked applet cannot be installed or turned on. */
  applet_blocked: "conflict",
  /** The version is not of the installation's applet. */
  automation_version_mismatch: "validation",
  /** The installer may not use the trigger or one of the actions. */
  automation_permission: "forbidden",
  /** An automation for one group that would do something outside it (P3.10). */
  automation_group_scope: "validation",
  /** An applet from a file nobody has reviewed cannot be installed or offered (P3.10). */
  applet_unreviewed: "conflict",
  /** The file points at groups, roles or documents of another club (P3.10). */
  applet_foreign_ids: "validation",
  /** Installations per club (AUTOMATION_INSTALLATIONS_MAX). */
  automation_limit: "conflict",
  /** The run does not wait for a confirmation. */
  automation_run_state: "conflict",
  // Watches (P3.19 part A)
  /** A feed URL that is not https, has a user name or password, or a port other than 443. */
  watch_url_invalid: "validation",
  /** The club follows the source already. */
  watch_exists: "conflict",
  /** Sources per club (WATCH_LIMITS.subscriptions). */
  watch_limit: "conflict",
  /** An operator disabled the source. */
  watch_source_unavailable: "conflict",
  // Documents of team cash desks (P3.8)
  /** A cash desk's receipt folder is reached through the desk only. */
  folder_receipts: "conflict",
  /** A cash desk's receipt is an accounting record: kept, never moved. */
  document_receipt: "conflict",
  // Match documentation (P3.22)
  /** Only an activity of kind match is documented. */
  match_not_a_match: "conflict",
  /** The format and formation are chosen before the match starts. */
  match_started: "conflict",
  /** The format or formation does not exist, is archived, or they do not belong together. */
  match_format_unknown: "validation",
  /** The team's profile is of another sport than the form. */
  match_format_other_sport: "validation",
  /** Everyone on the pitch has a position, and no more. */
  match_formation_size: "validation",
  /** The number on the pitch cannot change while formations use the format. */
  match_format_in_use: "conflict",
  /** The club has as many formats or formations as it can have. */
  match_formats_full: "conflict",
  /** The person has as many notes at the match as they can have. */
  match_notes_full: "conflict",
  /** A note has a text or a recording. */
  match_note_empty: "validation",
  /** The recording is not there, not scanned yet, or was refused. */
  match_note_no_audio: "conflict",
  match_notes_storage_unavailable: "unavailable",
  // Activity profiles (P3.23)
  /** Not a shipped profile nor one of the club's that can be chosen. */
  activity_profile_unknown: "validation",
  activity_profile_name_taken: "conflict",
  /** The club has as many profiles as it can have. */
  activity_profiles_full: "conflict",
  /** None of the activity's groups has a profile with this kind. */
  profile_kind_unknown: "validation",
  /** The profile has no such field here, or the value does not fit it. */
  profile_field_invalid: "validation",
  /** Not a part, or not a member, of the group. */
  group_part_unknown: "validation",
  /** The groups' profiles do not offer the repertoire, or the club has turned it off. */
  repertoire_off: "conflict",
  /** Not a work that these groups use. */
  repertoire_work_unknown: "validation",
  /** The group's profile has no badges, or the club has turned them off. */
  badges_off: "conflict",
  badges_full: "conflict",
  badge_name_taken: "conflict",
  /** Taken out of the club's list: no longer given. */
  badge_archived: "conflict",
  badge_date_future: "validation",
  // Public club pages (P3.11, ADR 0077)
  /** The club has never set up its public page: nothing to preview. */
  public_site_off: "conflict",
  /** The club has not allowed its teams to show this. */
  public_item_not_allowed: "conflict",
  /** The club shows no squads, or only those of adult teams. */
  public_squads_not_allowed: "conflict",
  /** A children's team shows names, or when and where it will be, never both. */
  public_names_or_times: "conflict",
  /** A contact's role is not one of the club's (or, for a team's contact, not a group role). */
  public_contact_role_invalid: "validation",
  public_contacts_full: "conflict",
  // Posts and pictures (part B)
  /** Nobody approves their own post, or decides about their own reported picture. */
  own_post_approval: "forbidden",
  /** Below the adult age one publishes nothing alone. */
  public_post_adult_needed: "forbidden",
  /** The club approves every post: the team's publishers cannot. */
  public_post_club_approves: "forbidden",
  /** Not waiting (any more): approved, sent back or taken away by somebody else. */
  public_post_not_waiting: "conflict",
  /** The text or a picture is not the one the approver had in front of them. */
  public_post_changed: "conflict",
  /** Nothing to send in: it is waiting, or was not changed. */
  public_post_not_draft: "conflict",
  /** At most 20 posts by one writer in a day. */
  public_post_limit: "rate-limited",
  /** At most ten pictures in a post. */
  public_pictures_full: "conflict",
  /** The match has a report on the page already. */
  match_report_exists: "conflict",
  /** Not a match of the team. */
  match_report_match: "validation",
  /** "Vem går att känna igen?" has no answer, or nobody was picked. */
  picture_answer_required: "validation",
  /** Each picture is described in words. */
  alt_text_required: "validation",
  /** Consents for publication (decision 5): this one needs no yes from a guardian. */
  consent_confirmation_not_needed: "conflict",
  /** Another guardian said no last: only they can say yes again. */
  consent_withdrawn_by_guardian: "conflict",
  // Facility booking (P3.15, ADR 0079)
  /** The space is booked at one of the times (also a lost race). */
  space_taken: "conflict",
  /** The place is not booked here (turned off, or archived), or the space is no longer used. */
  booking_place_off: "conflict",
  booking_past: "conflict",
  booking_step: "validation",
  booking_lead_time: "conflict",
  booking_horizon: "conflict",
  booking_outside_hours: "conflict",
  booking_too_many_times: "validation",
  /** Members do not rent this place for themselves. */
  booking_rent_off: "conflict",
  booking_adults_only: "conflict",
  /** Only those who decide block times. */
  booking_not_allowed: "forbidden",
  booking_request_decided: "conflict",
  /** Nothing left to cancel. */
  booking_ended: "conflict",
  /** The units of a space with coming times cannot change: add a new space. */
  booking_space_in_use: "conflict",
  /** With the sheet music the caller does not see there would be too much. */
  repertoire_documents_full: "conflict",
  // The training library (P3.13)
  /** Somebody saved it since the caller opened it. */
  item_changed: "conflict",
  /** Archived: taken back into use before it is changed. */
  training_item_archived: "conflict",
  /** Pictures and videos in a session, or blocks in an exercise. */
  training_parts_invalid: "validation",
  /** Not an exercise the caller may put in the session. */
  training_exercise_unknown: "validation",
  /** Not a picture the caller uploaded for this, or one that failed. */
  training_picture_unknown: "validation",
  /** Not an exercise or a session plan the caller may choose for an activity. */
  training_plan_unknown: "validation",
  /** The groups' profiles do not offer training plans, or the club has turned them off. */
  training_plans_off: "conflict",
  /** The sharing club lets others read it, not copy it (ADR 0078 decision 5). */
  licence_forbids_copy: "conflict",
  /** Built on something share-alike: shared under the same licence only. */
  licence_requires_share_alike: "conflict",
  /** A picture without a text for those who do not see it cannot be shared. */
  training_share_alt_missing: "conflict",
  /** A picture that is being checked, or that failed. */
  training_share_picture_not_ready: "conflict",
  /** The session has another club's exercise that may only be read, or that is gone. */
  training_share_part_not_allowed: "conflict",
  /** An operator has hidden it: the club cannot share it again. */
  training_share_hidden: "conflict",
  /** There are pictures, and nobody has said that no one can be recognised in them. */
  training_share_pictures_unconfirmed: "validation",
  /** The session has another club's exercise that is not for everyone. */
  training_share_part_not_public: "conflict",
  /** The reported item is not in the state the decision is about. */
  shared_report_decided: "conflict",
  /** The club has shared as much as it can in a day. */
  training_share_limit: "rate-limited",
  // Team cash desks (P3.8)
  /** The group has a cash desk already. */
  cash_desk_exists: "conflict",
  /** The desk is closed: read only. */
  cash_desk_closed: "conflict",
  /** Closing needs a zero balance, nothing held and no open contributions. */
  cash_desk_not_empty: "conflict",
  /** The category is inactive or of the other kind. */
  cash_desk_category_invalid: "validation",
  /** The account is not in the club's chart. */
  cash_desk_account_unknown: "validation",
  /** A receipt that is not a file of the desk's receipt folder. */
  cash_desk_receipt_invalid: "validation",
  /** The entry already has a receipt or an explanation. */
  cash_desk_receipt_done: "conflict",
  /** The date is on or before the desk's reconciliation: a later date. */
  cash_desk_reconciled: "conflict",
  /** Only one's own entry on the day it was recorded; anything else is the treasurer's. */
  cash_desk_reversal_not_allowed: "forbidden",
  /** The entry is reversed already, or is a reversal, a transfer or a contribution. */
  cash_desk_entry_not_reversible: "conflict",
  /** Nobody reconciles a period in which they recorded entries. */
  cash_desk_reconciler_recorded: "conflict",
  /** The contribution is closed or cancelled. */
  cash_desk_contribution_closed: "conflict",
  /** Nobody to ask: every participant was left out or has nobody to pay. */
  cash_desk_contribution_empty: "validation",
  /** One reminder a day. */
  cash_desk_reminded_today: "conflict",
  /** The share is paid or a payment of it is under way. */
  cash_desk_share_paid: "conflict",
  /** Desks in another currency, a closed desk or held money a desk does not have. */
  cash_desk_transfer_invalid: "validation",
  // Club budgets (P3.10).
  /** The club already has a budget for exactly this period. */
  budget_period_taken: "conflict",
  /** The period changes only while the budget's first version is a draft. */
  budget_period_locked: "conflict",
  /** A budget on accounts needs the club's books. */
  budget_books_required: "conflict",
  /** The outcome or the version to start from is not there, or has another kind of lines. */
  budget_start_unavailable: "validation",
  /** Only a draft can change or be deleted. */
  budget_not_draft: "conflict",
  /** One draft at a time. */
  budget_draft_exists: "conflict",
  /** A version is proposed before it is adopted. */
  budget_not_proposed: "conflict",
  /** Nothing is budgeted: no lines. */
  budget_empty: "conflict",
  /** A line's group, cost centre, account or category is not the club's or does not fit the budget. */
  budget_line_invalid: "validation",
  /** The months do not match the period or do not add up to the amount. */
  budget_months_invalid: "validation",
  /** The treasurer has accepted the group's lines. */
  budget_group_locked: "conflict",
  budget_lines_full: "conflict",
  /** Each of the modules' figures and each account belongs to one active category. */
  budget_category_taken: "conflict",
  /** The meeting has no agenda item for the paper. */
  budget_agenda_item_missing: "conflict",
  /** There is no adopted budget or closed year to make the paper of. */
  budget_paper_unavailable: "conflict",
  // The operator console (P3.26).
  /** Nobody lets themselves into a club. */
  operator_not_self: "conflict",
  /** The jobs or messages have been sent again or dropped already. */
  nothing_failed: "conflict",
  /** The address has no login: the person logs in once first. */
  operator_no_account: "conflict",
  operator_exists: "conflict",
  /** A volunteer holds `support` only. */
  operator_volunteer: "conflict",
  /** Somebody must be able to appoint operators. */
  last_operator: "conflict",
  // Messages to the clubs (P3.26 part C).
  /** It has gone out: nothing in it can change. */
  platform_message_sent: "conflict",
  /** The text or who gets it is not what was on the screen. */
  platform_message_changed: "conflict",
  platform_message_not_counted: "conflict",
  platform_message_nobody: "conflict",
  platform_message_language_missing: "conflict",
  /** Something from the template is left in square brackets. */
  platform_message_unfinished: "conflict",
  platform_message_members_only_if_concerned: "conflict",
  /** Who asked for it to be sent does not approve it. */
  platform_message_other_operator: "conflict",
  // Who may switch the app to the test server (S.4).
  /** One answer whatever the cause: no login, not known to be an adult, or on the list already. */
  test_user_not_added: "conflict",
  // Support cases (P3.26 part D).
  support_cases_too_many: "conflict",
  support_case_closed: "conflict",
  /** It has as many messages as a case can have: write a new one. */
  support_case_full: "conflict",
  /** Another operator handles it: take it over first. */
  support_case_not_yours: "conflict",
  support_case_yours: "conflict",
  /** The club has not given the caller access in this case, or it has ended. */
  support_access_missing: "forbidden",
} as const satisfies Record<string, ProblemSlug>;

export type DomainErrorCode = keyof typeof DOMAIN_ERRORS;

export class DomainError extends ProblemError {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, options: { retryAfter?: number } = {}) {
    super(DOMAIN_ERRORS[code], { detail: code, ...options });
    this.name = "DomainError";
    this.code = code;
  }
}

export const isDomainError = (error: unknown, code?: DomainErrorCode): error is DomainError =>
  error instanceof DomainError && (code === undefined || error.code === code);
