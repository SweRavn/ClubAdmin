// SPDX-License-Identifier: AGPL-3.0-only
// Domain events published through the transactional outbox (packages/db
// outbox.publish) and handled by the worker. Payloads carry IDs only, never
// personal data: they are stored in the database and may appear in logs.

import { z } from "./zod.ts";

const id = z.uuid();

export const DOMAIN_EVENTS = {
  /** A person's relationships in a club changed (cache invalidation, P0.7). */
  "membership.changed": z.object({ clubId: id, personId: id }),
  /** A person became a member of the club (P3.18: welcome letters; not on a re-activation). */
  "member.joined": z.object({ clubId: id, personId: id, membershipId: id }),
  /** A person was added to a group (P3.18). */
  "group.member.added": z.object({ clubId: id, groupId: id, personId: id, membershipId: id }),
  /**
   * Automations (P3.10, #33): someone got a group role that needs a
   * background check and has no valid one; the leaders without one that
   * lasts to a season's start; a grant's last day to report. Published by
   * the API's jobs, for clubs with an automation of it only.
   */
  "group.leader.added_without_check": z.object({
    clubId: id,
    groupId: id,
    personId: id,
    membershipId: id,
  }),
  "background_check.missing_before_season": z.object({
    clubId: id,
    seasonId: id,
    startsOn: z.iso.date(),
    days: z.number().int().min(0),
    leaders: z
      .array(z.object({ groupId: id, personId: id }))
      .min(1)
      .max(500),
  }),
  "grant.deadline.upcoming": z.object({
    clubId: id,
    pluginId: z.string().regex(/^[a-z]{2,}(\.[a-z0-9-]+)+$/),
    scheme: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    period: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/),
    deadline: z.iso.date(),
    days: z.number().int().min(0),
  }),
  /** A club role was assigned to a person (P3.18). */
  "role.assigned": z.object({ clubId: id, personId: id, roleId: id, assignmentId: id }),
  /** Automations (P3.18, ADR 0066): messages to send as notices (the worker finds the recipients). */
  "automation.messages.created": z.object({ clubId: id, messageIds: z.array(id).min(1).max(1000) }),
  /** An installation was paused by the system: its managers are told why. */
  "automation.paused": z.object({ clubId: id, installationId: id }),
  /**
   * Watches (P3.19): a new item of a source the club follows, matching its
   * keywords (automations' trigger `watch.item`).
   */
  "watch.item.new": z.object({ clubId: id, itemId: id, sourceId: id }),
  /** A club offered an applet to the catalogue: operators review it. */
  "applet.submitted": z.object({ appletId: id, versionId: id }),
  /** An operator decided on an offered applet: the club's managers are told. */
  "applet.reviewed": z.object({ appletId: id, versionId: id, clubId: id }),
  /** A club was created (billing: start the trial when hosted). */
  "club.created": z.object({ clubId: id }),
  /** A club's plan, subscription status or access state changed (entitlements cache). */
  "club.entitlements.changed": z.object({ clubId: id }),
  /** Billing (P1.13): IDs only. */
  "billing.invoice.issued": z.object({ clubId: id, invoiceId: id }),
  "billing.invoice.paid": z.object({ clubId: id, invoiceId: id }),
  "billing.invoice.overdue": z.object({ clubId: id, invoiceId: id, level: z.number().int() }),
  /** A club manager chose a plan ("selected", applied by the worker) or the ledger moved it. */
  "billing.subscription.changed": z.object({
    clubId: id,
    change: z.enum([
      "selected",
      "trial_ending",
      "trial_ended",
      "past_due",
      "read_only",
      "restored",
      "renewed",
    ]),
  }),
  /** A card charge failed (part B): the first failure, and the last retry (`final`). */
  "billing.card.failed": z.object({ clubId: id, invoiceId: id, final: z.boolean() }),
  /** An operator asked to email an invoice again. */
  "billing.invoice.resend_requested": z.object({ clubId: id, invoiceId: id }),
  "role.changed": z.object({ clubId: id, personId: id }),
  /**
   * A role's permissions changed (P1.15 A2): its holders' relationship sets
   * are invalidated, and holders are told of removed permissions.
   */
  "role.updated": z.object({
    clubId: id,
    roleId: id,
    added: z.array(z.string()),
    removed: z.array(z.string()),
  }),
  /** Someone gave themselves a role (P1.15 A2): the other administrators and the chair are told. */
  "role.self_assigned": z.object({ clubId: id, personId: id, roleId: id }),
  /** A club role assignment was ended by an administrator (P1.15 A2): the person is told. */
  "role.unassigned": z.object({ clubId: id, personId: id, roleId: id }),
  /** Migration 0032 split the club manager's permissions (P1.15 A2): the managers are told. */
  "roles.manager_split": z.object({ clubId: id }),
  // At least two administrators (P1.15 A3): the target, every administrator
  // and the chair are told; a confirmed suspension also invalidates the
  // target's relationship sets.
  "administrator.suspension.requested": z.object({ clubId: id, suspensionId: id }),
  // Child safety in chat (P2.1 part B): the club's safeguarding officers get
  // reports and requests to read; the sender of a moderated message and a
  // muted member are told.
  "chat.report.created": z.object({ clubId: id, reportId: id }),
  /** A message was sent (P2.1 part C): push to the members per their channel setting. */
  "chat.message.created": z.object({ clubId: id, chatId: id, messageId: id }),
  "chat.report.read_requested": z.object({ clubId: id, reportId: id, readId: id }),
  "chat.message.moderated": z.object({ clubId: id, chatId: id, messageId: id, personId: id }),
  "chat.member.muted": z.object({ clubId: id, muteId: id, personId: id }),
  /** A file version was uploaded (P2.2): the worker scans it before it is visible. */
  "document.version.uploaded": z.object({ clubId: id, versionId: id }),
  /** Files were deleted (P2.2): the worker deletes their stored objects. */
  "documents.deleted": z.object({ clubId: id, documentIds: z.array(id).min(1).max(1000) }),
  /** A file's version is visible and its uploader asked for push (P2.2 part B). */
  "document.published": z.object({ clubId: id, documentId: id, versionId: id }),
  /** A file is deleted on its deletion date in a week: its uploader is told (P2.2 part B). */
  "document.deletion_soon": z.object({ clubId: id, documentId: id }),
  /** A governing document was adopted (P2.4): push to its audience, a fixed text per series kind. */
  "document.adopted": z.object({ clubId: id, documentId: id, versionId: id }),
  /** Signers were named for a version (P2.4): each is told. */
  "document.signature_requested": z.object({
    clubId: id,
    signatureIds: z.array(id).min(1).max(20),
  }),
  /** Everyone named signed a version (P2.4): the worker makes its signature page. */
  "document.signed": z.object({ clubId: id, versionId: id }),
  /**
   * A car pool changed (P2.5): a seat booked or cancelled (the driver is
   * told), a car changed or removed (its passengers' bookers are told), or
   * a booking waits for a guardian's confirmation (the guardians are asked).
   */
  "carpool.changed": z.object({
    clubId: id,
    kind: z.enum(["booked", "cancelled", "offer_changed", "offer_removed", "confirm"]),
    activityId: id,
    driverPersonId: id,
    /** The people to tell (the driver, bookers, guardians asked to confirm; never the actor). */
    personIds: z.array(id).max(50),
  }),
  /**
   * A shift changed hands (P2.6): someone was put on or taken off it by a
   * planner, a swap was asked of its holder, or a swap was done or declined.
   * The API names whom to tell (never the actor); the worker adds guardians
   * for children without a login.
   */
  // Bookkeeping (P3.5 decision 16): a reopening request was made (to its
  // named signers who have not answered) or ended (reopened, refused,
  // withdrawn or expired: to its signers and the club's treasurers).
  "accounting.reopening.requested": z.object({ clubId: id, reopeningId: id }),
  "accounting.reopening.decided": z.object({ clubId: id, reopeningId: id }),
  // Retention (#28): a fiscal year is deleted in 90 days (accounting:retention),
  // once per year, to those who read the books.
  "accounting.fiscal_year.purge_soon": z.object({ clubId: id, fiscalYearId: id }),
  // Payments (P3.6): a payment was paid (the receipt) or refunded (to the payer).
  "payment.paid": z.object({ clubId: id, paymentId: id }),
  "payment.refunded": z.object({ clubId: id, paymentId: id, refundId: id }),
  // The provider has not answered about a payment or a refund, or its answer
  // does not fit (another amount): to the treasurers, once.
  "payment.needs_attention": z.object({ clubId: id, paymentId: id, refundId: id.nullable() }),
  // Member fees (P3.7): invoices were issued (to their payers, by a run or
  // one by one) and an invoice was paid in full.
  "invoice.issued": z.object({ clubId: id, invoiceIds: z.array(id).min(1).max(1000) }),
  "invoice.paid": z.object({ clubId: id, invoiceId: id }),
  // Team cash desks (P3.8): an entry was recorded (by a keeper, a payment
  // or a transfer); contribution requests were opened (to their payers or
  // the people's guardians); a share was paid; a keeper reminded the
  // unpaid shares.
  "cash_desk.entry_recorded": z.object({ clubId: id, deskId: id, entryId: id }),
  "cash_desk.contribution_requested": z.object({ clubId: id, contributionId: id }),
  "cash_desk.contribution_paid": z.object({ clubId: id, contributionId: id, shareId: id }),
  "cash_desk.contribution_reminded": z.object({
    clubId: id,
    contributionId: id,
    shareIds: z.array(id).min(1).max(1000),
  }),
  /** Reminders sent (the worker renders their PDFs and tells the payers). */
  "invoice.reminded": z.object({ clubId: id, reminderIds: z.array(id).min(1).max(1000) }),
  /** Invoices due in a few days and unpaid: a friendly notice, once each (the daily job). */
  "invoice.due_soon": z.object({ clubId: id, invoiceIds: z.array(id).min(1).max(1000) }),
  /** Invoices past their due date and unpaid, once each (the daily job). */
  "invoice.overdue": z.object({ clubId: id, invoiceIds: z.array(id).min(1).max(1000) }),
  // Grant reports (P2.7 part C): a period's deadline is near and its report
  // is not locked yet (14 and 3 days before; plugin, scheme and period keys).
  "grant.deadline.near": z.object({
    clubId: id,
    pluginId: z.string().regex(/^[a-z]{2,}(\.[a-z0-9-]+)+$/),
    scheme: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    period: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/),
    deadline: z.iso.date(),
    days: z.number().int().min(0),
  }),
  // Background checks (P2.8): a person's check ends in 60 or 14 days (to
  // them); the club's follow-up, once a week while checks are missing or
  // expiring (to those who follow up: counts only, never names).
  "background_check.expiring": z.object({
    clubId: id,
    personId: id,
    expiresOn: z.iso.date(),
    days: z.number().int().min(0),
  }),
  "background_check.follow_up": z.object({
    clubId: id,
    missing: z.number().int().min(0),
    expiring: z.number().int().min(0),
    week: z.string().regex(/^\d{4}-W\d{2}$/),
  }),
  "duty.changed": z.object({
    clubId: id,
    kind: z.enum(["assigned", "unassigned", "swap_requested", "swapped", "swap_declined"]),
    shiftId: id,
    personIds: z.array(id).max(20),
  }),
  /** A mileage claim was submitted (P2.5): its attester, or the group's or club's, is told. */
  "expense_claim.submitted": z.object({ clubId: id, claimId: id }),
  /** A claim was approved or rejected (P2.5): the claimant is told. */
  "expense_claim.decided": z.object({ clubId: id, claimId: id }),
  // Facility booking (P3.15, ADR 0079): a request to decide, still waiting
  // (after three days and the day before its first time), answered (decided
  // or expired), and times cancelled by someone else than the renter's side.
  "booking_request.created": z.object({ clubId: id, requestId: id }),
  "booking_request.waiting": z.object({
    clubId: id,
    requestId: id,
    reminder: z.enum(["waiting", "soon"]),
  }),
  "booking_request.answered": z.object({ clubId: id, requestId: id }),
  "booking.cancelled": z.object({
    clubId: id,
    requestId: id,
    bookingIds: z.array(id).min(1).max(60),
  }),
  /** Claims were paid (P3.9), by hand or in a batch: their claimants are told. */
  "expense_claim.paid": z.object({ clubId: id, claimIds: z.array(id).min(1).max(1000) }),
  /** A person's payout account was added or changed (P3.9): they are told by e-mail. */
  "expense_payout_account.changed": z.object({ clubId: id, personId: id }),
  /**
   * A duty bought out (P3.9): paid or marked (the group's planners are told,
   * a planned shift needs someone new), or cancelled by a planner (the family).
   */
  "duty.buyout": z.object({
    clubId: id,
    buyoutId: id,
    kind: z.enum(["paid", "cancelled"]),
    byPersonId: id.nullable(),
  }),
  /** An announcement was sent (P2.3): the worker resolves its audience into notices. */
  "announcement.sent": z.object({ clubId: id, announcementId: id }),
  /** An announcement was withdrawn or deleted (P2.3): what is not delivered yet is not. */
  "announcement.withdrawn": z.object({ clubId: id, announcementId: id }),
  /** What a platform operator may do changed (P3.26): their cached permissions go. */
  "platform.operator.changed": z.object({ personId: id }),
  /** An operator's invitation to become manager was sent or accepted (P3.26): the managers are told. */
  "club.manager.invited": z.object({ clubId: id, invitationId: id }),
  "club.manager.invitation_accepted": z.object({ clubId: id, invitationId: id, personId: id }),
  /** A draft to the clubs changed (P3.26 part C): the worker counts who would get it. */
  "platform.message.changed": z.object({ messageId: id }),
  /** An operator sent a message to the clubs: the worker sends it club by club. */
  "platform.message.sent": z.object({ messageId: id }),
  /** A support case has something new for the other side (P3.26 part D); `ref`: what it is, for one notice each. */
  "support.case.changed": z.object({
    clubId: id,
    caseId: id,
    ref: id,
    /** Who is told: the support, or the club. */
    to: z.enum(["support", "club"]),
  }),
  "administrator.suspended": z.object({ clubId: id, suspensionId: id, personId: id }),
  /** An open request was cancelled by its initiator or expired: target and initiator are told. */
  "administrator.suspension.closed": z.object({
    clubId: id,
    suspensionId: id,
    status: z.enum(["cancelled", "expired"]),
  }),
  /** Someone became an administrator (assigned, or a held role gained club.roles.manage). */
  "administrator.added": z.object({ clubId: id, personId: id }),
  /** Migration 0033: the club has fewer than two administrators and 30 days to appoint one. */
  "club.administrators.grace_started": z.object({ clubId: id }),
  /** The person left the club themselves (P1.8a): tell the managers and registrars. */
  "membership.left": z.object({ clubId: id, personId: id }),
  /**
   * A waiting-list entry was closed by the club (P1.10a: group archived;
   * P1.10b: removed by an owner, join request rejected); the applicant is told.
   */
  "waitlist.entry.closed": z.object({ clubId: id, entryId: id }),
  /** Waiting lists (P1.10b, ADR 0043): the applicant and requester are told. */
  "waitlist.entry.created": z.object({ clubId: id, entryId: id }),
  "waitlist.offer.sent": z.object({ clubId: id, entryId: id }),
  "waitlist.offer.expired": z.object({ clubId: id, entryId: id }),
  "waitlist.admitted": z.object({ clubId: id, entryId: id }),
  /** The person stepped down from a role, leader function or ownership (P1.8a). */
  "assignment.ended": z.object({
    clubId: id,
    personId: id,
    kind: z.enum(["role", "group_function", "group_owner"]),
    groupId: id.optional(),
  }),
  /** A consent was given or withdrawn (P1.8a); later consumers (photos, streams) react. */
  "consent.changed": z.object({ clubId: id, personId: id, purpose: z.string() }),
  /** A "download my data" file is ready (P1.8b): tell the requester. */
  "privacy.export.ready": z.object({ exportId: id, requestedByPersonId: id }),
  /** An account deletion or ward erasure was scheduled (P1.8b): tell those concerned. */
  "privacy.erasure.scheduled": z.object({ requestId: id }),
  /** The erasure job found a role or invoice given during the grace period (P1.8b): tell the person. */
  "privacy.erasure.blocked": z.object({ requestId: id }),
  /** A new version of the club's privacy policy took effect (P1.8a): tell the members. */
  "club.privacy_policy.published": z.object({ clubId: id, policyId: id }),
  "group.owner.changed": z.object({ clubId: id, groupId: id, personId: id }),
  /** The system revoked a calendar feed (P1.11: unused, access lost): tell its owner. */
  "calendar.feed.revoked": z.object({ feedId: id, personId: id }),
  "group.parent.changed": z.object({ clubId: id, groupId: id }),
  /**
   * Who a section's or collection's default channel reaches may have
   * changed (P3.20, ADR 0069: a group moved, a collection's picks or rule
   * changed, a group's fields changed under a rule): the worker brings
   * those groups' default channels up to date.
   */
  "group.reach.changed": z.object({ clubId: id, groupIds: z.array(id).max(200) }),
  "guardianship.changed": z.object({ guardianPersonId: id, wardPersonId: id }),
  /** P1.12: `enabled`, `scope` and who changed it (optional: older events lack them). */
  "person.protection.changed": z.object({
    personId: id,
    clubId: id.optional(),
    enabled: z.boolean().optional(),
    scope: z.enum(["global", "club"]).optional(),
    byPersonId: id.optional(),
  }),
  /** Relationships of mergedPersonId now belong to keptPersonId (or back, when undone). */
  "person.merged": z.object({ keptPersonId: id, mergedPersonId: id, undone: z.boolean() }),
  /** Notify the old address (P1.7). */
  "account.email.changed": z.object({ accountId: id, personId: id }),
  /** P2.7d (ADR 0057): a code to the pending address (the worker derives it). */
  "account.email.change_requested": z.object({ accountId: id, personId: id }),
  /** Send the own-login invitation email (P1.3). */
  "account.invited": z.object({ invitationId: id, personId: id }),
  /** Send the invitation email (P1.3; also after a resend, with the new link). */
  "guardianship.invited": z.object({ invitationId: id, wardPersonId: id }),
  /** Tell the inviter their invitation was accepted (P1.3). */
  "guardianship.invitation.accepted": z.object({ invitationId: id, wardPersonId: id }),
  /** The ward reached the adult age: notify them, or their guardians without a login (P1.3). */
  "guardianship.ward.adult": z.object({ guardianshipId: id, wardPersonId: id }),
  /** The ward may now get their own login: tell this guardian once (P1.3). */
  "guardianship.ward.own_login_age": z.object({ guardianshipId: id, wardPersonId: id }),
  /** The young person ended this guardian's access at the adult age: tell the guardian (P1.3). */
  "guardianship.adult.ended": z.object({ guardianshipId: id, wardPersonId: id }),
  /** Joining (P1.1): emails to the invited person, the applicant, the managers. */
  "invitation.created": z.object({ invitationId: id, clubId: id }),
  "join_request.decided": z.object({ joinRequestId: id, clubId: id }),
  "club.manager.changed": z.object({
    clubId: id,
    personId: id,
    change: z.enum(["appointed", "removed", "handed_over", "claimed", "reassigned"]),
  }),
  "club_creation_request.decided": z.object({ requestId: id }),
  /** Member register (P1.2): every club manager hears about an export. */
  "members.exported": z.object({ exportId: id, clubId: id }),
  "members.import.finished": z.object({ importId: id, clubId: id }),
  /** Activities (P1.4): P1.7 notifies, P1.11 refreshes feeds. */
  "activity.changed": z.object({
    clubId: id,
    activityId: id,
    change: z.enum(["created", "updated", "cancelled", "restored", "deleted"]),
  }),
  "activity_series.changed": z.object({
    clubId: id,
    seriesId: id,
    change: z.enum(["created", "updated", "split"]),
  }),
  /** Responses and attendance (P1.5): P1.7 may tell leaders of a late "not attending". */
  "activity.response.changed": z.object({
    clubId: id,
    activityId: id,
    personId: id,
    change: z.enum(["set", "withdrawn"]),
  }),
  "attendance.recorded": z.object({ clubId: id, activityId: id }),
  /** "Done" (P3.33): children whose guardians are told that they did not come, or came after all. */
  "attendance.done": z.object({
    clubId: id,
    activityId: id,
    byPersonId: id,
    absent: z.array(id),
    arrived: z.array(id),
  }),
  /** Events with sign-up (P1.6): created, updated, published, cancelled, deleted. */
  "event.changed": z.object({
    clubId: id,
    eventId: id,
    change: z.enum(["created", "updated", "published", "cancelled", "deleted"]),
  }),
  /** A registration's status changed (P1.7 notifies). */
  "event.registration.changed": z.object({
    clubId: id,
    eventId: id,
    registrationId: id,
    personId: id,
  }),
  /** A place was confirmed from the waiting list or offered (mail now). */
  "event.offer.made": z.object({
    clubId: id,
    eventId: id,
    registrationId: id,
    personId: id,
    kind: z.enum(["confirmed", "offered"]),
  }),
  /** Call-ups (#19): P1.7 tells those newly called up. */
  /**
   * A call-up changed. Since P2.10 `added` lists only those to tell (the
   * call-up had gone out); `removed` stays for older consumers and is not
   * notified (revocations are `activity.callup.revoked`).
   */
  "activity.invitees.changed": z.object({
    clubId: id,
    activityId: id,
    added: z.array(id),
    removed: z.array(id),
  }),
  /** Call-ups taken back after they went out (P2.10): one notice per person, the sessions listed. */
  "activity.callup.revoked": z.object({
    clubId: id,
    activityIds: z.array(id).min(1),
    personIds: z.array(id).min(1),
    seriesId: id.nullable(),
  }),
  /**
   * Profile pictures (P3.3, ADR 0061). An upload finished: the worker checks,
   * scans and resizes it (`clubId`: a club's own picture; null: the common one).
   */
  "person.picture.uploaded": z.object({ personId: id, pictureId: id, clubId: id.nullable() }),
  /** Pictures were removed (or the person erased): the worker deletes their stored images. */
  "person.pictures.deleted": z.object({
    personId: id,
    pictureIds: z.array(id).min(1).max(1000),
  }),
  /**
   * What a club shows of pictures changed (a club picture, one taken away,
   * the setting for children's pictures): the cached rules are read again.
   */
  "club.pictures.changed": z.object({ clubId: id }),
  /** A leader took a person's picture away in a club: the person (or their guardians) is told. */
  "person.picture.removed": z.object({
    clubId: id,
    personId: id,
    reason: z.enum(["offensive", "not_a_portrait", "shows_others"]),
  }),
  /**
   * The training library's pictures (P3.13): one is uploaded and waits for
   * the worker; some were deleted, and their stored images go.
   */
  "training.picture.uploaded": z.object({ clubId: id, pictureId: id }),
  /**
   * Pictures were copied to or from a shared snapshot (P3.13 part C): the
   * worker copies their images from one's keys to the other's.
   */
  "training.pictures.copied": z.object({
    clubId: id,
    to: z.enum(["shared", "club"]),
    pictures: z
      .array(z.object({ from: id, id }))
      .min(1)
      .max(300),
  }),
  /**
   * An operator hid a shared item or shows it again (P3.13 part D): to those
   * who share in the club. The grounds are on the item.
   */
  "shared_content.hidden": z.object({ clubId: id, sharedItemId: id }),
  "shared_content.restored": z.object({ clubId: id, sharedItemId: id }),
  /** A report whose reporter wants an answer is decided: it goes by email, and the address with it. */
  "shared_content_report.decided": z.object({ reportId: id }),
  "training.pictures.deleted": z.object({ pictureIds: z.array(id).min(1).max(1000) }),
  /** The hosting organisation's logo was uploaded: checked and drawn again by the worker; removed images go. */
  "hosting.logo.uploaded": z.object({ logoId: id }),
  "hosting.logo.deleted": z.object({ logoId: id }),
  /** A note's recording is uploaded (P3.22): the worker scans it before anyone can listen. */
  "match.note.uploaded": z.object({ clubId: id, noteId: id }),
  /** A note with a recording is gone, however (written by a trigger): the recording goes too. */
  "match.note.deleted": z.object({ clubId: id, noteId: id }),
  /** Papers of a budget were asked for (P3.10): the worker renders their PDFs. */
  "budget.papers.requested": z.object({ clubId: id, paperIds: z.array(id).min(1).max(10) }),
  /**
   * What a club's public page shows was changed (P3.11, ADR 0077): the page's
   * cached answers are dropped.
   */
  "club.public_site.changed": z.object({ clubId: id }),
  /** A logo was uploaded: the worker checks and resizes it. */
  "public_picture.uploaded": z.object({ clubId: id, pictureId: id }),
  /**
   * Posts on the public pages (P3.11 part B). Sent in, approved or changed:
   * the worker checks the text and the pictures, and publishes or says why it
   * waits. Running it again changes nothing.
   */
  "public_post.submitted": z.object({ clubId: id, postId: id }),
  /** It waits for somebody who may publish: they are told (never the text or a name). */
  "public_post.waiting": z.object({ clubId: id, postId: id }),
  /** Everyone can read it: the writer is told. */
  "public_post.published": z.object({ clubId: id, postId: id }),
  /** People are shown in it who were not: they, or their guardians, are told once. */
  "public_post.shown": z.object({ clubId: id, postId: id }),
  /** Sent back with a message. */
  "public_post.returned": z.object({ clubId: id, postId: id }),
  /** A picture is not shown: its writer is told, never why in more than general words. */
  "public_picture.held": z.object({ clubId: id, postId: id, pictureId: id }),
  /** A visitor reported a post or a picture in it: those who publish are told. */
  "public_post.reported": z.object({ clubId: id, postId: id, reportId: id }),
  /**
   * Questions about personal data (P3.31, ADR 0091): somebody asked or wrote
   * again (whoever handles it is told), it was answered (whoever asked), a
   * protected person's case was opened (that person), an answer to an address
   * without an account is to be emailed. Never what anybody wrote.
   */
  "privacy_case.received": z.object({ clubId: id, caseId: id }),
  "privacy_case.answered": z.object({ clubId: id, caseId: id, messageId: id }),
  "privacy_case.opened": z.object({ clubId: id, caseId: id }),
  "privacy_case.answer_emailed": z.object({ clubId: id, caseId: id, messageId: id }),
  /** The daily job: the last day comes near, or has passed (the managers too). */
  "privacy_case.due_soon": z.object({ clubId: id, caseId: id }),
  "privacy_case.overdue": z.object({ clubId: id, caseId: id }),
  /** Pictures of the public page are gone: their files go too. */
  "public_pictures.deleted": z.object({
    clubId: id,
    pictureIds: z.array(id).min(1).max(1000),
  }),
} as const;

export type DomainEventType = keyof typeof DOMAIN_EVENTS;
export type DomainEventPayload<T extends DomainEventType> = z.infer<(typeof DOMAIN_EVENTS)[T]>;

export const isDomainEventType = (value: string): value is DomainEventType =>
  value in DOMAIN_EVENTS;
