// SPDX-License-Identifier: AGPL-3.0-only
// Policies in code (ADR 0006): one per permission, a pure function of the
// actor's relationships and the resource scope its loader read. Every policy
// has allow and deny tests (authorization.policy.test.ts).

import type { GroupKind, Permission } from "@laganda/shared";

import type { PersonGroupRow, PersonInClubRow } from "./authorization.repository.ts";
import type { Actor, GroupRef } from "./relationship-set.ts";

export interface ClubResource {
  kind: "club";
  clubId: string;
}

export interface GroupResource extends GroupRef {
  kind: "group";
  archived: boolean;
  ownersCanAppointCoOwners: boolean;
  /** The group's kind (P3.20: what a section or collection has); optional for resources built elsewhere. */
  groupKind?: GroupKind;
}

export interface PersonResource {
  kind: "person";
  personId: string;
  /** The club whose view is asked for (query clubId), or null. */
  clubId: string | null;
  /** The person's profile in that club; null if they never were a member (or no club). */
  inClub: PersonInClubRow | null;
  /** Their open group memberships in that club, with ancestors. */
  groups: PersonGroupRow[];
}

/** Who may create clubs in this installation (CLUB_CREATION, ADR 0018). */
export type ClubCreationMode = "open" | "approval" | "operators_only";

/** The installation as a whole (operator endpoints, club creation); no IDs. */
export interface PlatformResource {
  kind: "platform";
  clubCreation: ClubCreationMode;
}

/** A club manager hand-over proposal (:handoverId), readable by its two parties. */
export interface HandoverResource {
  kind: "handover";
  handoverId: string;
  clubId: string;
  fromPersonId: string;
  toPersonId: string;
}

/** An activity or activity series (:activityId, :seriesId) with its groups (P1.4). */
export interface ActivityResource {
  kind: "activity";
  clubId: string;
  /** Its groups, each with its ancestors (nearest first). */
  groups: readonly GroupRef[];
  /**
   * The actor and their wards called up to it, or whose call-up was taken
   * back (P2.10: guests from other groups see and answer it). Optional for
   * resources built elsewhere.
   */
  calledUp?: readonly string[];
}

/** An event with sign-up (:eventId, P1.6) with its audience groups. */
export interface EventResource {
  kind: "event";
  clubId: string;
  audience: "groups" | "club";
  status: string;
  /** The audience groups, each with its ancestors (empty for a club event). */
  groups: readonly GroupRef[];
}

/** An administrator suspension request (:clubId, :suspensionId; P1.15 A3). */
export interface SuspensionResource {
  kind: "administrator_suspension";
  clubId: string;
  suspensionId: string;
  targetPersonId: string;
  requestedByPersonId: string;
  /** The club's administrators who count, now. */
  administrators: number;
}

/**
 * A chat (:chatId within :clubId; P2.1, ADR 0047) with its groups and the
 * memberships of the actor and their wards in it.
 */
export interface ChatResource {
  kind: "chat";
  clubId: string;
  chatId: string;
  chatKind: "channel" | "direct";
  visibility: "open" | "closed" | null;
  archived: boolean;
  createdByPersonId: string | null;
  /** The group's default channel (everyone in the group). */
  defaultForGroupId: string | null;
  /** The group whose leaders its creator writes to (P3.33): nobody manages it. */
  leadersOfGroupId: string | null;
  /** The groups it was made for, with their ancestors (none for direct messages and club channels). */
  groups: readonly GroupRef[];
  /** The actor's membership: active, offered (protected identity) or none. */
  membership: "active" | "offered" | null;
  /** Wards of the actor (full guardian) who are active members (ADR 0047 rule 6). */
  wardMembers: readonly string[];
  /** Children are active members (ADR 0047). */
  hasChildren: boolean;
}

/**
 * A folder of the file archive (:folderId within :clubId; P2.2, ADR 0049):
 * the club's or a group's, and whether its audience includes the actor.
 */
export interface FolderResource {
  kind: "folder";
  clubId: string;
  folderId: string;
  /** The group whose folder it is, with its ancestors (none: the club's). */
  group: GroupRef | null;
  /** The audience that applies includes the actor (or one of their wards). */
  inAudience: boolean;
}

/** A file of the archive (:documentId within :clubId; P2.2), as its folder. */
export interface DocumentResource {
  kind: "document";
  clubId: string;
  documentId: string;
  folderId: string;
  group: GroupRef | null;
  /** The document's audience (its own or its folder's) includes the actor. */
  inAudience: boolean;
}

/**
 * An announcement (:announcementId within :clubId; P2.3, ADR 0053): the
 * club's or a group's, whether the actor (or a ward) reads it (sent, not
 * withdrawn, in its audience) and who wrote it.
 */
export interface AnnouncementResource {
  kind: "announcement";
  clubId: string;
  announcementId: string;
  /** The group whose announcement it is, with its ancestors (none: the club's). */
  group: GroupRef | null;
  inAudience: boolean;
  createdByPersonId: string | null;
}

/** A programme (:programmeId within :clubId; P2.9, ADR 0054) with its groups. */
export interface ProgrammeResource {
  kind: "programme";
  clubId: string;
  programmeId: string;
  /** The groups it is for, each with its ancestors. */
  groups: readonly GroupRef[];
}

/** A programme template (:templateId within :clubId; P2.9): a group's or the club's. */
export interface ProgrammeTemplateResource {
  kind: "programme_template";
  clubId: string;
  templateId: string;
  /** The group whose template it is, with its ancestors (none: the club's). */
  group: GroupRef | null;
}

/**
 * A payment request (:requestId within :clubId; P3.6): who it is for and who
 * pays (a guardian, or the person themselves when null).
 */
export interface PaymentRequestResource {
  kind: "payment_request";
  clubId: string;
  requestId: string;
  personId: string;
  payerPersonId: string | null;
}

/** A payment (:paymentId within :clubId; P3.6) with its request's people. */
export interface PaymentResource {
  kind: "payment";
  clubId: string;
  paymentId: string;
  requestId: string;
  personId: string;
  payerPersonId: string | null;
}

/**
 * An invoice or credit note (:invoiceId within :clubId; P3.7): its payer and
 * the people on its lines.
 */
export interface InvoiceResource {
  kind: "invoice";
  clubId: string;
  invoiceId: string;
  payerPersonId: string;
  personIds: readonly string[];
}

/**
 * A team cash desk (:deskId within :clubId, or the desk of :groupId; P3.8)
 * with its group and ancestors, whether it shares its summary with the
 * families, its receipt folder and status.
 */
export interface CashDeskResource {
  kind: "cash_desk";
  clubId: string;
  deskId: string;
  group: GroupRef;
  sharesSummary: boolean;
  receiptFolderId: string | null;
  status: "active" | "closed";
}

/**
 * A booking request (P3.15, ADR 0079) by :bookingRequestId, or the request of
 * :bookingId: whose it is.
 */
export interface BookingRequestResource {
  kind: "booking_request";
  clubId: string;
  requestId: string;
  /** The group that rents, with its ancestors; null for a person or a blocked time. */
  group: GroupRef | null;
  renterPersonId: string | null;
}

/**
 * A post on the club's public page (P3.11 part B) by :postId: whose it is.
 */
export interface PublicPostResource {
  kind: "public_post";
  clubId: string;
  postId: string;
  /** The team it is about, with its ancestors; null: the club's news. */
  group: GroupRef | null;
  authorPersonId: string | null;
}

/**
 * A question about personal data (:caseId within :clubId; P3.31, ADR 0091):
 * who asked, whom it is about, and who gets it now by what their roles hold
 * (app.privacy_case_handlers: never the asker or their family).
 */
export interface PrivacyCaseResource {
  kind: "privacy_case";
  clubId: string;
  caseId: string;
  /** Null: somebody without an account. */
  askedByPersonId: string | null;
  subjectPersonId: string | null;
  handlers: readonly string[];
}

export interface Resources {
  platform: PlatformResource;
  club: ClubResource;
  group: GroupResource;
  person: PersonResource;
  handover: HandoverResource;
  activity: ActivityResource;
  event: EventResource;
  administrator_suspension: SuspensionResource;
  chat: ChatResource;
  folder: FolderResource;
  document: DocumentResource;
  announcement: AnnouncementResource;
  programme: ProgrammeResource;
  programme_template: ProgrammeTemplateResource;
  payment_request: PaymentRequestResource;
  payment: PaymentResource;
  invoice: InvoiceResource;
  cash_desk: CashDeskResource;
  booking_request: BookingRequestResource;
  public_post: PublicPostResource;
  privacy_case: PrivacyCaseResource;
}
export type ResourceKind = keyof Resources;
export type Resource = Resources[ResourceKind];

export interface PolicyContext<K extends ResourceKind> {
  actor: Actor;
  resource: Resources[K];
}

export interface Policy<K extends ResourceKind = ResourceKind> {
  permission: Permission;
  resource: K;
  allows(context: PolicyContext<K>): boolean;
  /** Allowed only with a second factor (403 mfa-required otherwise). */
  requiresMfa(context: PolicyContext<K>): boolean;
  /** It is so for everyone and everything, not only in some cases. */
  alwaysMfa: boolean;
}

export function definePolicy<K extends ResourceKind>(
  permission: Permission,
  resource: K,
  allows: (context: PolicyContext<K>) => boolean,
  options: { mfa?: boolean | ((context: PolicyContext<K>) => boolean) } = {},
): Policy<K> {
  const mfa = options.mfa ?? false;
  return {
    permission,
    resource,
    allows,
    requiresMfa: typeof mfa === "function" ? mfa : () => mfa,
    alwaysMfa: mfa === true,
  };
}
