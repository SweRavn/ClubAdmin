// SPDX-License-Identifier: AGPL-3.0-only
// The policies (docs/domain-model.md, "Effective permissions"). Exactly one
// per permission in @laganda/shared PERMISSIONS; the API refuses to start
// otherwise (EndpointRegistry) and the policy tests cover each with allow
// and deny cases.

import {
  MATCH_TOOL_KEYS,
  MATCH_TOOL_PERMISSIONS,
  MATCH_TOOLS,
  type MatchToolKey,
  OPERATOR_PERMISSIONS,
  type OperatorPermission,
  type Permission,
  PERMISSIONS,
  type RegisterAccess,
} from "@laganda/shared";

import {
  type ActivityResource,
  type AnnouncementResource,
  type ChatResource,
  type ClubResource,
  definePolicy,
  type DocumentResource,
  type EventResource,
  type FolderResource,
  type PersonResource,
  type Policy,
  type ProgrammeResource,
  type ResourceKind,
  type Resources,
} from "./policy.ts";
import type { Actor, GroupRef } from "./relationship-set.ts";

/**
 * How much of a person's profile the actor sees (field filtering in the
 * profile presenter), or null if the person does not exist for them:
 * - self: the person or a guardian with act_on_behalf (everything);
 * - admin: `club.people.details` in the club (P1.15; club managers and
 *   registrars in the built-in template);
 * - leader: owner (incl. parent groups) of one of the person's groups, or
 *   `group.people.details` in one (the template's leader roles);
 * - member: someone in one of the person's groups (or their guardian), or
 *   never for a protected person (ADR 0022).
 */
export type ProfileAccess = "self" | "admin" | "leader" | "member";

/**
 * Reads and writes in a case they asked (P3.31): about themselves, or about a
 * child for as long as they may act for them. Nobody else's guardian: a child
 * who asks with a login of their own asks alone.
 */
export const canFollowPrivacyCase = (
  actor: Actor,
  asked: { askedByPersonId: string | null; subjectPersonId: string | null },
): boolean =>
  !actor.onBehalfOf &&
  asked.askedByPersonId === actor.personId &&
  asked.subjectPersonId !== null &&
  (asked.subjectPersonId === actor.personId || actor.isFullGuardianOf(asked.subjectPersonId));

/** Reads a team cash desk (P3.8): its group's readers and keepers, the club's readers. */
export function canReadCashDesk(actor: Actor, desk: Resources["cash_desk"]): boolean {
  return (
    !actor.onBehalfOf &&
    (actor.holds("group.cash_desk.read", desk.group) ||
      actor.holds("group.cash_desk.manage", desk.group) ||
      actor.holds("club.cash_desks.read", desk.clubId) ||
      actor.holds("club.cash_desks.manage", desk.clubId))
  );
}

/**
 * The group a group sits under, as a reference (its own ancestors), or null
 * at the top of the club (P3.20).
 */
export function parentRefOf(group: GroupRef): GroupRef | null {
  const [parentId, ...above] = group.ancestorIds;
  if (!parentId) return null;
  return {
    clubId: group.clubId,
    groupId: parentId,
    ancestorIds: above,
    leadingAncestorIds: (group.leadingAncestorIds ?? []).filter((id) => id !== parentId),
  };
}

/**
 * Who may place groups under a parent, or at the top of the club (null):
 * club-wide `group.update` (club managers) anywhere; owners and holders of
 * `group.update` of the parent (or a section above it) under it (P3.20,
 * ADR 0069: moving needs this for the old and the new parent).
 */
export function canPlaceGroupUnder(actor: Actor, clubId: string, parent: GroupRef | null): boolean {
  if (actor.onBehalfOf) return false;
  if (actor.holds("group.update", clubId)) return true;
  return parent !== null && (actor.holds("group.update", parent) || actor.ownsGroup(parent));
}

/**
 * Who sees whom a section or collection reaches (P3.20, ADR 0069 decision 4:
 * reach is not insight): its leaders and owners (a section's also lead
 * everything below it) and those who read every group's members, never the
 * reached themselves. Also decides who sees them in its default channel.
 */
export function canReadReachedMembers(actor: Actor, group: GroupRef): boolean {
  return (
    !actor.onBehalfOf &&
    (actor.holds("group.members.read", group.clubId) ||
      actor.ownsGroup(group) ||
      actor.holds("group.lead", group))
  );
}

/** Automations of a group (P3.10, ADR 0066): asked at every run too, for the installer. */
export function canManageGroupAutomations(actor: Actor, group: GroupRef): boolean {
  return (
    !actor.onBehalfOf &&
    (actor.holds("group.lead", group) || actor.holds("club.automations.manage", group.clubId))
  );
}

/** Keeps a team cash desk (P3.8): its group's keepers and the treasurer. */
export function canManageCashDesk(actor: Actor, desk: Resources["cash_desk"]): boolean {
  return (
    !actor.onBehalfOf &&
    (actor.holds("group.cash_desk.manage", desk.group) ||
      actor.holds("club.cash_desks.manage", desk.clubId))
  );
}

/** Reads every booking request of the club (P3.15): those who decide, and club.activities.read. */
export const canReadBookings = (actor: Actor, clubId: string): boolean =>
  !actor.onBehalfOf &&
  (actor.holds("club.bookings.decide", clubId) || actor.holds("club.activities.read", clubId));

/** The renter's side of a booking request: the person, or whoever plans the group's activities. */
export const isBookingRenter = (
  actor: Actor,
  request: Pick<Resources["booking_request"], "group" | "renterPersonId">,
): boolean =>
  !actor.onBehalfOf &&
  ((request.renterPersonId !== null && actor.isSelf(request.renterPersonId)) ||
    (request.group !== null && canManageGroupActivities(actor, request.group)));

export const canReadBookingRequest = (
  actor: Actor,
  request: Resources["booking_request"],
): boolean => isBookingRenter(actor, request) || canReadBookings(actor, request.clubId);

/** Who rents privately, by name (ADR 0079 decision 11): those who decide, and who follow the fees. */
export const seesPrivateRenters = (actor: Actor, clubId: string): boolean =>
  !actor.onBehalfOf &&
  (actor.holds("club.bookings.decide", clubId) || actor.holds("club.fees.read", clubId));

/** The match tools the actor may use in a group (P3.22): the clock with any other. */
export function matchToolsOf(actor: Actor, group: GroupRef): MatchToolKey[] {
  const own = MATCH_TOOL_KEYS.filter((key) => {
    const { permission } = MATCH_TOOLS[key];
    return permission !== "any_tool" && actor.holds(permission, group);
  });
  return own.length === 0
    ? []
    : MATCH_TOOL_KEYS.filter((k) => MATCH_TOOLS[k].permission === "any_tool" || own.includes(k));
}

/** The payer, the person, or a guardian of the person who may act for them (P3.6). */
export function paysFor(
  actor: Actor,
  resource: { personId: string; payerPersonId: string | null },
): boolean {
  return (
    actor.isSelf(resource.personId) ||
    (resource.payerPersonId !== null && actor.isSelf(resource.payerPersonId)) ||
    actor.isGuardianOf(resource.personId, "act_on_behalf")
  );
}

export function profileAccess(actor: Actor, resource: PersonResource): ProfileAccess | null {
  const { personId, clubId, inClub, groups } = resource;
  if (actor.isSelf(personId) || actor.isGuardianOf(personId, "act_on_behalf")) return "self";
  if (!clubId || !inClub) return null;
  if (actor.holds("club.people.details", clubId)) return "admin";
  if (
    groups.some((g) => {
      const group = {
        clubId,
        groupId: g.groupId,
        ancestorIds: g.ancestorIds,
        leadingAncestorIds: g.leadingAncestorIds,
      };
      return actor.ownsGroup(group) || actor.holds("group.people.details", group);
    })
  ) {
    return "leader";
  }
  // The register's readers (club managers since P1.15 A2, the board) see the
  // name, as in the register; protected people only with
  // club.people.protected (club managers always: decision 12).
  if (
    actor.holds("club.members.read", clubId) &&
    (!inClub.protected || actor.holds("club.people.protected", clubId))
  ) {
    return "member";
  }
  if (inClub.protected) return null;
  if (
    groups.some(
      (g) =>
        actor.isGroupMember(g.groupId) || actor.isGuardianOfGroupMember(g.groupId, "act_on_behalf"),
    )
  ) {
    return "member";
  }
  // Contact details shown to the whole club (P1.8a): every insider sees the name and phone.
  if (inClub.contactConsents?.includes("contacts_club") && actor.hasClubRelationship(clubId)) {
    return "member";
  }
  return null;
}

/**
 * Whether a viewer with member access sees the person's shared phone
 * (P1.8a): the person consented to show it to their groups (and the viewer
 * shares one, or is the guardian of someone in one) or to the whole club.
 * Never for a protected person.
 */
export function contactVisible(actor: Actor, resource: PersonResource): boolean {
  const { clubId, inClub, groups } = resource;
  if (!clubId || !inClub || inClub.protected) return false;
  const consents = inClub.contactConsents ?? [];
  if (consents.includes("contacts_club") && actor.hasClubRelationship(clubId)) return true;
  return (
    consents.includes("contacts_group") &&
    groups.some(
      (g) =>
        actor.isGroupMember(g.groupId) || actor.isGuardianOfGroupMember(g.groupId, "act_on_behalf"),
    )
  );
}

/**
 * Whether the club's registrars see the person's phone, address and login
 * email whatever the person shared (P2.7d, ADR 0057): holders of
 * `club.people.details` or `club.people.contact.edit` in the person's club
 * (the membership is the legal basis). Protected members only with
 * `club.people.protected`.
 */
export function seesClubContact(actor: Actor, resource: PersonResource): boolean {
  const { clubId, inClub } = resource;
  if (!clubId || !inClub) return false;
  if (inClub.protected && !actor.holds("club.people.protected", clubId)) return false;
  return (
    actor.holds("club.people.details", clubId) || actor.holds("club.people.contact.edit", clubId)
  );
}

/**
 * Who sees a group's activities (P1.4): its members and leaders (any role),
 * their guardians with view_schedule (full guardians hold every right), the
 * group's owners (also of parent groups), and holders of
 * `group.activities.read` (club managers and registrars).
 */
export function canReadGroupActivities(actor: Actor, group: GroupRef): boolean {
  return (
    actor.holds("group.activities.read", group) ||
    actor.ownsGroup(group) ||
    actor.isGroupMember(group.groupId) ||
    actor.isGuardianOfGroupMember(group.groupId, "view_schedule")
  );
}

/**
 * Who plans a group's activities: owners, and holders of
 * `group.activities.manage` (coaches and team managers, club managers).
 */
export function canManageGroupActivities(actor: Actor, group: GroupRef): boolean {
  return actor.ownsGroup(group) || actor.holds("group.activities.manage", group);
}

/**
 * Who leads a group's activities (P1.5: sees every answer, takes
 * attendance): those who manage them and holders of
 * `activity.responses.read` (the group's other leaders; not physios).
 */
export function canLeadGroupActivities(actor: Actor, group: GroupRef): boolean {
  return canManageGroupActivities(actor, group) || actor.holds("activity.responses.read", group);
}

/**
 * Who answers for someone in a group (P1.5): those taking part
 * (`group.participate`), and guardians with the sign_up right (full
 * guardians hold every right).
 */
export function canRespondInGroup(actor: Actor, group: GroupRef): boolean {
  return (
    actor.holds("group.participate", group) ||
    actor.isGuardianOfGroupMember(group.groupId, "sign_up")
  );
}

/** Decides what a team shows to everyone (P3.11): its leaders with the permission, its owners. */
export const canManagePublicPage = (actor: Actor, group: GroupRef): boolean =>
  !actor.onBehalfOf && (actor.holds("group.public_page.manage", group) || actor.ownsGroup(group));

/**
 * Shows or hides one thing on the public page (P3.11): who manages the
 * club's page, or the page of one of the groups it belongs to.
 */
export const canMarkPublic = (actor: Actor, clubId: string, groups: readonly GroupRef[]): boolean =>
  !actor.onBehalfOf &&
  (actor.holds("club.public_pages.manage", clubId) ||
    groups.some((g) => canManagePublicPage(actor, g)));

/**
 * What somebody may publish on the public page without anyone else (P3.11
 * part B, ADR 0077 decision 10): the club's and every team's posts, those of
 * a team, or nothing. Their age is the service's question: a young person
 * publishes nothing alone.
 */
export function publishesAs(
  actor: Actor,
  clubId: string,
  group: GroupRef | null,
): "club" | "group" | null {
  if (actor.onBehalfOf) return null;
  if (actor.holds("club.public_posts.publish", clubId)) return "club";
  return group && (actor.holds("group.public_posts.publish", group) || actor.ownsGroup(group))
    ? "group"
    : null;
}
/**
 * Writes posts of a team: whoever publishes them, keeps the score or is in
 * it. Whether the team lets its members write, and which kinds, is the
 * team's setting: the service asks.
 */
export const canWritePublicPosts = (actor: Actor, group: GroupRef): boolean =>
  !actor.onBehalfOf &&
  (publishesAs(actor, group.clubId, group) !== null ||
    actor.holds("group.match_score.record", group) ||
    actor.isGroupMember(group.groupId));

type PostScope = Pick<Resources["public_post"], "clubId" | "group" | "authorPersonId">;
const publishesPost = (actor: Actor, post: PostScope) =>
  publishesAs(actor, post.clubId, post.group) !== null;
/** Its writer, as long as they may still write there. */
const writesPost = (actor: Actor, post: PostScope) =>
  !actor.onBehalfOf &&
  post.authorPersonId !== null &&
  actor.isSelf(post.authorPersonId) &&
  (post.group === null ? publishesPost(actor, post) : canWritePublicPosts(actor, post.group));
/** Its writer takes it away also after leaving the team; a young writer's guardian too. */
const ownsPost = (actor: Actor, post: PostScope) =>
  !actor.onBehalfOf &&
  post.authorPersonId !== null &&
  (actor.isSelf(post.authorPersonId) || actor.isFullGuardianOf(post.authorPersonId));
export const canReadPublicPost = (actor: Actor, post: PostScope): boolean =>
  publishesPost(actor, post) || ownsPost(actor, post);
export const canEditPublicPost = (actor: Actor, post: PostScope): boolean =>
  publishesPost(actor, post) || writesPost(actor, post);

/** Gives and takes back the group's badges (P3.23 part C). */
const canGiveBadges = (actor: Actor, group: GroupRef): boolean =>
  actor.holds("group.badges.award", group) || actor.ownsGroup(group);

/** Plans some group's activities, or manages the training library (P3.13). */
const usesTrainingLibrary = (actor: Actor, clubId: string): boolean =>
  !actor.onBehalfOf &&
  (actor.holds("club.training_library.manage", clubId) || actor.managesAnyGroupActivities(clubId));

/**
 * Who reads a group's roster: holders of `group.members.read`
 * (administrators), owners; for active groups also everyone in the group, and
 * guardians (with act_on_behalf) of its members.
 * Protected members are filtered per viewer.
 */
export function canReadGroupMembers(actor: Actor, group: GroupRef, archived = false): boolean {
  if (actor.holds("group.members.read", group) || actor.ownsGroup(group)) return true;
  if (archived) return false;
  return (
    actor.isGroupMember(group.groupId) ||
    // Leaders of a section above lead the group too (P3.20, ADR 0069).
    actor.holds("group.lead", group) ||
    actor.isGuardianOfGroupMember(group.groupId, "act_on_behalf")
  );
}

/**
 * Who organises an event (P1.6): holders of `event.manage` (club managers);
 * for a club event those who create club events (the board); for a group
 * event those who manage every audience group.
 */
export function canManageEvent(actor: Actor, event: EventResource): boolean {
  if (actor.holds("event.manage", event.clubId)) return true;
  if (event.audience === "club") return actor.holds("club.events.create", event.clubId);
  return event.groups.length > 0 && event.groups.every((g) => canManageGroupActivities(actor, g));
}

/**
 * Who sees a programme (P2.9): those who see one of its groups' activities,
 * those who read the club's activities and those who manage programmes.
 */
export function canReadProgramme(actor: Actor, programme: ProgrammeResource): boolean {
  return (
    actor.holds("club.programmes.manage", programme.clubId) ||
    actor.holds("club.activities.read", programme.clubId) ||
    programme.groups.some((g) => canReadGroupActivities(actor, g))
  );
}

/** Who organises a programme: club managers, or those who plan every one of its groups. */
export function canManageProgramme(actor: Actor, programme: ProgrammeResource): boolean {
  return (
    actor.holds("club.programmes.manage", programme.clubId) ||
    (programme.groups.length > 0 &&
      programme.groups.every((g) => canManageGroupActivities(actor, g)))
  );
}

/**
 * Called up from another group (P2.10): the person sees the activity, and so
 * do their guardians who see their schedule; also after it was taken back.
 */
export function seesCalledUp(actor: Actor, activity: ActivityResource): boolean {
  return (activity.calledUp ?? []).some(
    (id) =>
      id === actor.personId ||
      actor.relationships.wards.some(
        (w) =>
          w.personId === id && (w.rights.includes("view_schedule") || actor.isFullGuardianOf(id)),
      ),
  );
}

/** Called up from another group: the person answers, and guardians with sign_up for them. */
function answersCalledUp(actor: Actor, activity: ActivityResource): boolean {
  return (activity.calledUp ?? []).some(
    (id) =>
      id === actor.personId ||
      actor.relationships.wards.some(
        (w) => w.personId === id && (w.rights.includes("sign_up") || actor.isFullGuardianOf(id)),
      ),
  );
}

/**
 * Who sees an event (P1.6): organisers and registrars always; once it is
 * published, its audience: for a group event those who see an audience
 * group's activities, for a club event everyone with a relationship to the
 * club.
 */
export function canReadEvent(actor: Actor, event: EventResource): boolean {
  if (canManageEvent(actor, event) || actor.holds("event.read", event.clubId)) return true;
  if (event.status === "draft") return false;
  return event.audience === "club"
    ? actor.hasClubRelationship(event.clubId)
    : event.groups.some((g) => canReadGroupActivities(actor, g));
}

/**
 * How much of the member register the actor sees (P1.2), or null:
 * - full: `club.members.read` and `club.people.details` (club managers and
 *   registrars: every field, protected members marked);
 * - limited: `club.members.read` alone (the board: name, member number,
 *   membership type, groups; never protected members).
 */
export function registerAccess(actor: Actor, clubId: string): RegisterAccess | null {
  if (!actor.holds("club.members.read", clubId)) return null;
  return actor.holds("club.people.details", clubId) ? "full" : "limited";
}

// --- Chat (P2.1, ADR 0047) ----------------------------------------------------
//
// Who may read, join, write and manage a chat follows from its members and
// the child-safety rules, not from roles alone. A guardian acting on behalf
// of a ward (X-On-Behalf-Of) never reads or writes the ward's chats: guardians
// join visibly in their own name (rule 6).

/** Someone of the chat's groups (any role, or owning one); for club channels, anyone related to the club. */
function insiderOfChat(actor: Actor, chat: ChatResource): boolean {
  if (chat.groups.length === 0) return actor.hasClubRelationship(chat.clubId);
  return chat.groups.some((g) => actor.isGroupMember(g.groupId) || actor.ownsGroup(g));
}

// The file archive (P2.2, ADR 0049 decision 2): its folders and files are
// read by their audience (checked in SQL by the resource loader) and by
// those who manage them: the club's by `club.documents.manage`, a group's
// also by its owners and `group.documents.manage` there. Acting for a ward
// reads as the ward and manages nothing.

/** Manages the club's archive, or the group's when a group is given. */
export function canManageDocuments(actor: Actor, clubId: string, group: GroupRef | null): boolean {
  if (actor.onBehalfOf) return false;
  if (actor.holds("club.documents.manage", clubId)) return true;
  return group !== null && (actor.ownsGroup(group) || actor.holds("group.documents.manage", group));
}

export function canReadDocuments(
  actor: Actor,
  resource: FolderResource | DocumentResource,
): boolean {
  return resource.inAudience || canManageDocuments(actor, resource.clubId, resource.group);
}

// Announcements (P2.3, ADR 0053): read by their audience (checked in SQL by
// the resource loader); sent to the club by `club.announcements.send`, to a
// group also by its owners and `group.announcements.send` there. Their
// writer and those who could send them manage them. Acting for a ward reads
// as the ward and sends nothing.

/** Sends announcements to the club, or to the group when a group is given. */
export function canSendAnnouncements(
  actor: Actor,
  clubId: string,
  group: GroupRef | null,
): boolean {
  if (actor.onBehalfOf) return false;
  if (actor.holds("club.announcements.send", clubId)) return true;
  return (
    group !== null && (actor.ownsGroup(group) || actor.holds("group.announcements.send", group))
  );
}

export function canManageAnnouncement(actor: Actor, resource: AnnouncementResource): boolean {
  if (actor.onBehalfOf) return false;
  if (resource.createdByPersonId === actor.personId) return true;
  return canSendAnnouncements(actor, resource.clubId, resource.group);
}

/** A leader of one of the chat's groups (`group.lead`, P1.15) in a chat with children. */
function leadsChildrensChat(actor: Actor, chat: ChatResource): boolean {
  return chat.hasChildren && chat.groups.some((g) => actor.holds("group.lead", g));
}

/**
 * Who manages a channel (its members, name, archiving): its creator while in
 * it; owners of its groups and holders of `group.channels.manage` there; for
 * club channels holders of `club.channels.create`. Direct messages and chats
 * with a group's leaders (their members follow the group) have no manager.
 */
export function canManageChat(actor: Actor, chat: ChatResource): boolean {
  if (actor.onBehalfOf || chat.chatKind === "direct" || chat.leadersOfGroupId) return false;
  if (chat.createdByPersonId === actor.personId && chat.membership === "active") return true;
  if (chat.groups.length === 0) return actor.holds("club.channels.create", chat.clubId);
  return chat.groups.some((g) => actor.ownsGroup(g) || actor.holds("group.channels.manage", g));
}

/**
 * Who sees a chat and who is in it: its members (also offered ones), full
 * guardians of a member (rule 6), people of its groups for open channels,
 * its managers, and leaders of its groups when children are in it. Messages
 * are for active members only (the chat service).
 */
export function canReadChat(actor: Actor, chat: ChatResource): boolean {
  if (actor.onBehalfOf) return false;
  if (chat.membership !== null || chat.wardMembers.length > 0) return true;
  if (chat.chatKind === "channel" && chat.visibility === "open" && insiderOfChat(actor, chat)) {
    return true;
  }
  return canManageChat(actor, chat) || leadsChildrensChat(actor, chat);
}

/**
 * Who may join (or accept an offer): open channels for the people of their
 * groups; any chat their child is in for full guardians (rule 6); children's
 * chats of their group for its leaders (rule 6; the guardian rule then adds
 * the children's guardians).
 */
export function canJoinChat(actor: Actor, chat: ChatResource): boolean {
  if (actor.onBehalfOf || chat.archived || chat.membership === "active") return false;
  if (chat.membership === "offered") return true;
  if (chat.chatKind === "direct") return false;
  if (chat.visibility === "open" && insiderOfChat(actor, chat)) return true;
  return chat.wardMembers.length > 0 || leadsChildrensChat(actor, chat);
}

/** Active members write while the chat is not archived. */
export function canPostInChat(actor: Actor, chat: ChatResource): boolean {
  return !actor.onBehalfOf && chat.membership === "active" && !chat.archived;
}

/** The permission held through a club role (club-scope policies, P1.15). */
const holdsInClub =
  (permission: Permission) =>
  ({ actor, resource }: { actor: Actor; resource: { clubId: string } }) =>
    actor.holds(permission, resource.clubId);

/**
 * A permission of the platform's operators (P3.26, ADR 0084 decision 4): held
 * with the capability the permission belongs to, always with a second factor.
 */
const operatorPolicy = (permission: OperatorPermission, resource: "platform" | "club"): Policy => {
  const capability = OPERATOR_PERMISSIONS[permission];
  return definePolicy(permission, resource, ({ actor }) => actor.hasCapability(capability), {
    mfa: true,
  });
};

export const POLICIES: readonly Policy[] = [
  definePolicy("club.read", "club", ({ actor, resource }) =>
    actor.hasClubRelationship(resource.clubId),
  ),
  definePolicy("club.settings.update", "club", holdsInClub("club.settings.update"), { mfa: true }),
  // The guide for new clubs (ADR 0087): whoever may change the settings, without
  // a second factor, since it holds only which steps are done.
  definePolicy("club.setup.manage", "club", holdsInClub("club.settings.update")),
  // The club's own look (ADR 0092): whoever may change the club's settings,
  // without MFA, as the guide and the public page, where it was before.
  definePolicy("club.look.manage", "club", holdsInClub("club.settings.update")),
  definePolicy("club.roles.manage", "club", holdsInClub("club.roles.manage"), { mfa: true }),
  // The roles page and who holds what (P1.15 A2): club managers, registrars, the chair.
  definePolicy("club.roles.read", "club", holdsInClub("club.roles.read")),
  // The member register (P1.2): full for administrators, limited for the board.
  definePolicy(
    "club.members.read",
    "club",
    ({ actor, resource }) => registerAccess(actor, resource.clubId) !== null,
  ),
  // Pausing, resuming, ending and retyping memberships: with a second factor,
  // except for those who do it routinely (`club.members.routine`: registrars).
  definePolicy("club.members.manage", "club", holdsInClub("club.members.manage"), {
    mfa: ({ actor, resource }) => !actor.holds("club.members.routine", resource.clubId),
  }),
  // Exports of the register (the controller adds @RecentAuth(15)).
  definePolicy("club.members.export", "club", holdsInClub("club.members.export"), { mfa: true }),
  // Adding a member by hand (P1.3b): registrars; club managers with a second factor.
  definePolicy("club.members.add", "club", holdsInClub("club.members.add"), {
    mfa: ({ actor, resource }) => !actor.holds("club.members.routine", resource.clubId),
  }),
  // Imports from a file (P1.3b): always with a second factor (the controller
  // adds @RecentAuth(15) to confirming).
  definePolicy("club.members.import", "club", holdsInClub("club.members.import"), { mfa: true }),
  // Group structure is not personal data: anyone related to the club sees its
  // groups; archived ones only those who administer them.
  definePolicy(
    "group.read",
    "group",
    ({ actor, resource }) =>
      actor.hasClubRelationship(resource.clubId) &&
      (!resource.archived ||
        actor.holds("club.groups.archived.read", resource.clubId) ||
        actor.ownsGroup(resource)),
  ),
  definePolicy(
    "group.update",
    "group",
    ({ actor, resource }) => actor.holds("group.update", resource) || actor.ownsGroup(resource),
  ),
  // P1.6b: club managers; owners of a group create child groups of it (the
  // service checks the parent).
  definePolicy(
    "club.groups.create",
    "club",
    ({ actor, resource }) =>
      actor.holds("club.groups.create", resource.clubId) || actor.ownsAnyGroup(resource.clubId),
  ),
  definePolicy(
    "group.owners.manage",
    "group",
    ({ actor, resource }) =>
      actor.holds("group.owners.manage", resource) ||
      (resource.ownersCanAppointCoOwners && actor.ownsGroup(resource)),
  ),
  // The roster: administrators, owners, everyone in the group, guardians of
  // its members. Protected members are filtered per
  // viewer (PersonVisibility).
  definePolicy("group.members.read", "group", ({ actor, resource }) =>
    canReadGroupMembers(actor, resource, resource.archived),
  ),
  // Activities (P1.4). A joint activity is readable through any of its
  // groups and managed only by someone who manages all of them.
  definePolicy("group.activities.read", "group", ({ actor, resource }) =>
    canReadGroupActivities(actor, resource),
  ),
  definePolicy(
    "group.activities.manage",
    "group",
    ({ actor, resource }) => !resource.archived && canManageGroupActivities(actor, resource),
  ),
  definePolicy(
    "activity.read",
    "activity",
    ({ actor, resource }) =>
      resource.groups.some((g) => canReadGroupActivities(actor, g)) ||
      seesCalledUp(actor, resource),
  ),
  definePolicy(
    "activity.manage",
    "activity",
    ({ actor, resource }) =>
      resource.groups.length > 0 &&
      resource.groups.every((g) => canManageGroupActivities(actor, g)),
  ),
  // The club calendar (groups and places, no names): administrators and the board.
  definePolicy("club.activities.read", "club", holdsInClub("club.activities.read")),
  definePolicy("club.locations.manage", "club", holdsInClub("club.locations.manage")),
  // P1.6b, widened in P2.5: leaders add places and change every place, its
  // distance included; archiving stays with club.locations.manage (the service).
  definePolicy(
    "club.locations.create",
    "club",
    ({ actor, resource }) =>
      actor.holds("club.locations.create", resource.clubId) ||
      actor.managesAnyGroupActivities(resource.clubId),
  ),
  // Events with sign-up (P1.6).
  definePolicy("club.events.read", "club", ({ actor, resource }) =>
    actor.hasClubRelationship(resource.clubId),
  ),
  // Group events: the service checks that the caller manages each audience
  // group; club events: holders of `club.events.create` (managers, the board).
  definePolicy(
    "club.events.create",
    "club",
    ({ actor, resource }) =>
      actor.holds("club.events.create", resource.clubId) ||
      actor.managesAnyGroupActivities(resource.clubId),
  ),
  definePolicy("event.read", "event", ({ actor, resource }) => canReadEvent(actor, resource)),
  definePolicy("event.manage", "event", ({ actor, resource }) => canManageEvent(actor, resource)),
  // The service checks that personId is the caller or a ward with sign_up in the audience.
  definePolicy(
    "event.register",
    "event",
    ({ actor, resource }) =>
      resource.status !== "draft" &&
      (resource.audience === "club"
        ? actor.isClubMember(resource.clubId) ||
          actor.isGuardianOfClubMember(resource.clubId, "sign_up")
        : resource.groups.some((g) => canRespondInGroup(actor, g))),
  ),
  definePolicy(
    "event.registrations.read",
    "event",
    ({ actor, resource }) =>
      canManageEvent(actor, resource) ||
      actor.holds("event.registrations.read", resource.clubId) ||
      resource.groups.some((g) => canLeadGroupActivities(actor, g)),
  ),
  definePolicy("event.registrations.manage", "event", ({ actor, resource }) =>
    canManageEvent(actor, resource),
  ),
  // Responses and attendance (P1.5). The service checks whose answer it is
  // (the caller or a ward with sign_up, on the roster) and the lock.
  // Leaders of one of its groups answer for its participants too (P1.6b).
  definePolicy(
    "activity.respond",
    "activity",
    ({ actor, resource }) =>
      resource.groups.some(
        (g) => canRespondInGroup(actor, g) || canLeadGroupActivities(actor, g),
      ) || answersCalledUp(actor, resource),
  ),
  definePolicy("activity.responses.read", "activity", ({ actor, resource }) =>
    resource.groups.some((g) => canLeadGroupActivities(actor, g)),
  ),
  // Registrars too: they correct marks after the lock (the service lets
  // only holders of the club-wide permission change locked attendance).
  definePolicy(
    "activity.attendance.manage",
    "activity",
    ({ actor, resource }) =>
      actor.holds("activity.attendance.manage", resource.clubId) ||
      resource.groups.some(
        (g) => actor.holds("activity.attendance.manage", g) || canLeadGroupActivities(actor, g),
      ),
  ),
  definePolicy(
    "group.attendance.read",
    "group",
    ({ actor, resource }) =>
      actor.holds("group.attendance.read", resource) || canLeadGroupActivities(actor, resource),
  ),
  definePolicy(
    "group.members.manage",
    "group",
    ({ actor, resource }) =>
      actor.holds("group.members.manage", resource) || actor.ownsGroup(resource),
  ),
  // Sections and collections (P3.20, ADR 0069). Moving a group needs the
  // right to place groups where it is now (the new parent is checked by the
  // endpoint with canPlaceGroupUnder); a collection is never moved (409).
  definePolicy("group.move", "group", ({ actor, resource }) =>
    canPlaceGroupUnder(actor, resource.clubId, parentRefOf(resource)),
  ),
  // Reach is not insight (decision 4): the reached members are listed to the
  // group's leaders and owners (a section's also lead everything below it)
  // and to those who read every group's members, never to the reached.
  definePolicy("group.reached_members.read", "group", ({ actor, resource }) =>
    canReadReachedMembers(actor, resource),
  ),
  // A section's or collection's read-only money summary: those who read the
  // desks of every group in it. For a section, its desk readers (who read
  // every desk below it); for a collection only the club's desk readers
  // (decision 7: a collection gives nobody insight into its groups).
  definePolicy(
    "group.money_summary.read",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.cash_desks.read", resource.clubId) ||
        actor.holds("club.cash_desks.manage", resource.clubId) ||
        (resource.groupKind !== "collection" &&
          (actor.holds("group.cash_desk.read", resource) ||
            actor.holds("group.cash_desk.manage", resource)))),
  ),
  // Waiting lists (P1.10b, ADR 0043): holders of `group.waitlist.manage`
  // (club managers), and owners of the group or a parent group while it is
  // not archived. Not leaders who do not own it, registrars or members.
  definePolicy(
    "group.waitlist.manage",
    "group",
    ({ actor, resource }) =>
      actor.holds("group.waitlist.manage", resource) ||
      (!resource.archived && actor.ownsGroup(resource)),
  ),
  definePolicy(
    "person.profile.read",
    "person",
    ({ actor, resource }) => profileAccess(actor, resource) !== null,
  ),
  definePolicy(
    "person.profile.update",
    "person",
    ({ actor, resource }) =>
      actor.isSelf(resource.personId) || actor.isGuardianOf(resource.personId, "act_on_behalf"),
  ),
  // P2.7d (ADR 0057): the club's registrars change a member's phone and
  // address (never the login email), with a second factor, not on behalf of
  // someone; protected members only with club.people.protected.
  definePolicy(
    "club.people.contact.edit",
    "person",
    ({ actor, resource }) =>
      actor.onBehalfOf === null &&
      resource.clubId !== null &&
      actor.holds("club.people.contact.edit", resource.clubId) &&
      seesClubContact(actor, resource),
    { mfa: true },
  ),
  // Global flag: the person or a guardian; club flag (with clubId): holders
  // of `person.protection.set` (club managers), with a second factor.
  definePolicy(
    "person.protection.set",
    "person",
    ({ actor, resource }) =>
      resource.clubId
        ? actor.onBehalfOf === null &&
          resource.inClub !== null &&
          actor.holds("person.protection.set", resource.clubId)
        : actor.isSelf(resource.personId) || actor.isGuardianOf(resource.personId, "act_on_behalf"),
    { mfa: ({ resource }) => resource.clubId !== null },
  ),
  // The person's profile view log (P1.12): the person and guardians who act
  // on their behalf (the database function requires a full guardian).
  definePolicy(
    "person.access_log.read",
    "person",
    ({ actor, resource }) =>
      actor.isSelf(resource.personId) || actor.isGuardianOf(resource.personId, "act_on_behalf"),
  ),
  // Families (P1.3). The ward and every active guardian see the ward's
  // guardians (the presenter shows relatives names only).
  definePolicy(
    "person.guardians.read",
    "person",
    ({ actor, resource }) =>
      actor.isSelf(resource.personId) || actor.isGuardianOf(resource.personId),
  ),
  // Inviting, linking and changing rights: full guardians, and the ward
  // themselves for relatives and contact persons (the service checks the
  // kind and the consent age). Never a relative, never on behalf of someone.
  definePolicy(
    "person.guardians.manage",
    "person",
    ({ actor, resource }) =>
      actor.onBehalfOf === null &&
      (actor.isFullGuardianOf(resource.personId) || actor.isSelf(resource.personId)),
  ),
  // Merging duplicates: a full guardian (of both: the service checks the
  // duplicate), or a holder of `person.merge` (club managers) with a second
  // factor for two members of the club (clubId in the query).
  definePolicy(
    "person.merge",
    "person",
    ({ actor, resource }) =>
      actor.onBehalfOf === null &&
      (actor.isFullGuardianOf(resource.personId) ||
        (resource.clubId !== null &&
          resource.inClub !== null &&
          actor.holds("person.merge", resource.clubId))),
    { mfa: ({ actor, resource }) => !actor.isFullGuardianOf(resource.personId) },
  ),
  // "Give own login": full guardians; holders of `person.own_login.invite`
  // (club managers and registrars) of a club the person is a member of.
  definePolicy(
    "person.own_login.invite",
    "person",
    ({ actor, resource }) =>
      actor.onBehalfOf === null &&
      (actor.isFullGuardianOf(resource.personId) ||
        (resource.clubId !== null &&
          resource.inClub?.membership != null &&
          actor.holds("person.own_login.invite", resource.clubId))),
  ),
  // Consents (P1.8a), in one club (clubId in the query). Status and history:
  // the person, full guardians, holders of `person.consents.read` in the
  // club (club managers, registrars); status only for the owners of the
  // person's groups and holders in one of them (leaders; the service
  // decides what each sees). Not members of the same group, relatives or
  // support.
  definePolicy("person.consents.read", "person", ({ actor, resource }) => {
    const { personId, clubId, inClub, groups } = resource;
    if (!clubId) return false;
    if (actor.isSelf(personId) || actor.isFullGuardianOf(personId)) return true;
    if (!inClub) return false;
    return (
      actor.holds("person.consents.read", clubId) ||
      groups.some((g) => {
        const group = {
          clubId,
          groupId: g.groupId,
          ancestorIds: g.ancestorIds,
          leadingAncestorIds: g.leadingAncestorIds,
        };
        return actor.ownsGroup(group) || actor.holds("person.consents.read", group);
      })
    );
  }),
  // Giving and withdrawing: the person (the service requires the consent
  // age), full guardians (the service allows giving below the consent age,
  // withdrawing until the adult age, and their own contact purposes), and
  // holders of `person.consents.manage` (registrars and club managers)
  // recording a paper consent or a withdrawal on request. Never relatives,
  // step or foster parents, contact persons or leaders.
  definePolicy("person.consents.manage", "person", ({ actor, resource }) => {
    const { personId, clubId, inClub } = resource;
    if (!clubId) return false;
    if (actor.isSelf(personId) || actor.isFullGuardianOf(personId)) return true;
    return (
      actor.onBehalfOf === null && inClub !== null && actor.holds("person.consents.manage", clubId)
    );
  }),
  // A group's consent overview (whom not to photograph): its leaders and
  // owners (also of parent groups), club managers and registrars.
  definePolicy(
    "group.consents.read",
    "group",
    ({ actor, resource }) =>
      actor.holds("group.consents.read", resource) || actor.ownsGroup(resource),
  ),
  // Guardianships as the club sees them (paper applications): club managers
  // and registrars. Ending a full guardian's guardianship needs a club
  // manager with a second factor and a reason (checked by the controller and
  // the service).
  definePolicy("club.guardians.manage", "club", holdsInClub("club.guardians.manage")),
  // History and audit (P1.9, ADR 0042): club managers and registrars only;
  // not owners, leaders, organisers, the person or their family (they get
  // their own history through "download my data"). The audit log and the
  // club-wide changes: club managers with a second factor.
  definePolicy(
    "person.history.read",
    "person",
    ({ actor, resource }) =>
      resource.clubId !== null &&
      resource.inClub !== null &&
      actor.holds("person.history.read", resource.clubId),
  ),
  definePolicy("group.history.read", "group", holdsInClub("group.history.read")),
  definePolicy("activity.history.read", "activity", holdsInClub("activity.history.read")),
  definePolicy("event.history.read", "event", holdsInClub("event.history.read")),
  definePolicy("club.history.read", "club", holdsInClub("club.history.read"), { mfa: true }),
  definePolicy("club.audit.read", "club", holdsInClub("club.audit.read"), { mfa: true }),
  // The club's profile view log and its setting (P1.12): club managers, with
  // a second factor.
  definePolicy("club.profile_views.read", "club", holdsInClub("club.profile_views.read"), {
    mfa: true,
  }),
  definePolicy(
    "club.profile_views.configure",
    "club",
    holdsInClub("club.profile_views.configure"),
    { mfa: true },
  ),
  // Operator endpoints (backup status): platform operators, who are also the
  // administrators of a self-hosted installation; with a second factor.
  operatorPolicy("ops.backup.read", "platform"),
  // Read-only and suspended clubs (P0.12): operators only, also with billing off.
  operatorPolicy("club.access_state.update", "club"),
  // Billing (routes only with BILLING_ENABLED=true): the catalogue and changes
  // for operators; a club's subscription also for its managers and treasurers.
  operatorPolicy("billing.plans.read", "platform"),
  definePolicy(
    "billing.subscription.read",
    "club",
    ({ actor, resource }) =>
      actor.hasCapability("billing") || actor.holds("billing.subscription.read", resource.clubId),
    { mfa: ({ actor }) => actor.hasCapability("billing") },
  ),
  operatorPolicy("billing.subscription.manage", "club"),
  // Billing (P1.13, ADR 0045): club managers choose the plan; club managers
  // and treasurers keep the billing details and read invoices (operators
  // too); the platform tools are for operators. All with a second factor
  // except reading invoices in the club.
  definePolicy(
    "billing.subscription.change",
    "club",
    ({ actor, resource }) =>
      actor.onBehalfOf === null && actor.holds("billing.subscription.change", resource.clubId),
    { mfa: true },
  ),
  definePolicy(
    "billing.account.manage",
    "club",
    ({ actor, resource }) =>
      actor.onBehalfOf === null && actor.holds("billing.account.manage", resource.clubId),
    { mfa: true },
  ),
  definePolicy(
    "billing.invoices.read",
    "club",
    ({ actor, resource }) =>
      actor.hasCapability("billing") || actor.holds("billing.invoices.read", resource.clubId),
    { mfa: ({ actor }) => actor.hasCapability("billing") },
  ),
  operatorPolicy("billing.plans.manage", "platform"),
  operatorPolicy("billing.subscriptions.list", "platform"),
  operatorPolicy("billing.invoices.list", "platform"),
  operatorPolicy("billing.invoices.manage", "platform"),
  // Joining (P1.1, ADR 0018). Club creation follows CLUB_CREATION: anyone
  // logged in (open, approval: the service then files a request), only
  // operators (operators_only, with a second factor). The service also
  // requires a completed profile.
  definePolicy(
    "club.create",
    "platform",
    ({ actor, resource }) =>
      resource.clubCreation !== "operators_only" || actor.hasCapability("clubs"),
    { mfa: ({ resource }) => resource.clubCreation === "operators_only" },
  ),
  operatorPolicy("club.creation.decide", "platform"),
  // All waiting lists and the out-of-order decisions (P1.10b): managers and
  // registrars (they approve the club memberships that follow); owners see
  // their own lists only.
  definePolicy("club.waitlists.read", "club", holdsInClub("club.waitlists.read")),
  definePolicy("club.join_requests.manage", "club", holdsInClub("club.join_requests.manage")),
  // Role presets additionally need club.roles.manage (checked by the controller).
  // Holders, and owners of a group of the club (P1.15 A4, decision 7): owners
  // invite to their own groups only and see and revoke only their own
  // invitations (the controller checks each group row).
  definePolicy(
    "club.invitations.manage",
    "club",
    ({ actor, resource }) =>
      actor.holds("club.invitations.manage", resource.clubId) ||
      actor.ownsAnyGroup(resource.clubId),
  ),
  // The successor accepts or declines, the proposer cancels (the service
  // checks which); nobody else sees the proposal.
  definePolicy(
    "club.handover.respond",
    "handover",
    ({ actor, resource }) =>
      actor.onBehalfOf === null &&
      (actor.isSelf(resource.toPersonId) || actor.isSelf(resource.fromPersonId)),
  ),
  // Recovery (ADR 0018): the board chair (the locked permission of the
  // chair's role), when no manager is left (the service checks that), with
  // a second factor.
  definePolicy("club.managers.claim", "club", holdsInClub("club.managers.claim"), { mfa: true }),
  // Recovery by an operator on the club's documented request; gives the
  // operator no access to club data.
  operatorPolicy("club.managers.reassign", "club"),
  // The two-person rule (P1.15 A3): never the target or the initiator; an
  // administrator, or the chair when the club has exactly two administrators.
  // An operator, when it has two or fewer (ADR 0018): ops.suspensions.confirm.
  // The database checks the same in app.confirm_administrator_suspension.
  definePolicy(
    "club.administrators.confirm_suspension",
    "administrator_suspension",
    ({ actor, resource }) =>
      actor.onBehalfOf === null &&
      !actor.isSelf(resource.targetPersonId) &&
      !actor.isSelf(resource.requestedByPersonId) &&
      (actor.holds("club.roles.manage", resource.clubId) ||
        (actor.holds("club.managers.claim", resource.clubId) && resource.administrators === 2)),
    { mfa: true },
  ),
  // An operator gives a club with fewer than two administrators more time, once (audited).
  operatorPolicy("club.administrators.extend_grace", "club"),
  // Club types and their templates (P1.15 B): operators, with a second factor.
  operatorPolicy("club_types.read", "platform"),
  operatorPolicy("club_types.manage", "platform"),
  // Chat (P2.1, ADR 0047). Who is added, and the child-safety rules, are
  // checked by the chat service; these decide who may ask.
  definePolicy(
    "group.channels.create",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      !resource.archived &&
      (actor.ownsGroup(resource) || actor.holds("group.channels.create", resource)),
  ),
  definePolicy(
    "club.channels.create",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.channels.create", resource.clubId),
  ),
  // Direct messages: anyone related to the club asks; the service applies rules 3 and 4.
  definePolicy(
    "club.chats.direct",
    "club",
    ({ actor, resource }) => !actor.onBehalfOf && actor.hasClubRelationship(resource.clubId),
  ),
  // Writing to all the group's leaders (P3.33): those in the group and the
  // guardians of someone in it, except its leaders. Whether the club has it
  // on, and which leaders are reached, is the chat service's.
  definePolicy(
    "group.leaders.write",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      !resource.archived &&
      (actor.isGroupMember(resource.groupId) || actor.isGuardianOfGroupMember(resource.groupId)) &&
      !actor.groupsHolding("group.lead", resource.clubId).includes(resource.groupId),
  ),
  definePolicy("chat.read", "chat", ({ actor, resource }) => canReadChat(actor, resource)),
  definePolicy("chat.join", "chat", ({ actor, resource }) => canJoinChat(actor, resource)),
  definePolicy("chat.post", "chat", ({ actor, resource }) => canPostInChat(actor, resource)),
  definePolicy("chat.manage", "chat", ({ actor, resource }) => canManageChat(actor, resource)),
  // Child safety (P2.1 part B, ADR 0047 rule 7): the club's safeguarding
  // officers, with a second factor (they read reported chats).
  definePolicy("club.safeguarding.handle", "club", holdsInClub("club.safeguarding.handle"), {
    mfa: true,
  }),
  // Questions about personal data (P3.31, ADR 0091): the contact's page, which
  // the club managers and the chair open too (which cases each of them gets is
  // decided case by case), and one case, for whoever gets it now and for
  // whoever asked. A second factor: people write about private matters.
  definePolicy(
    "club.privacy.cases.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.privacy.cases.manage", resource.clubId) ||
        actor.holds("club.roles.manage", resource.clubId) ||
        actor.holds("club.managers.claim", resource.clubId)),
    { mfa: true },
  ),
  definePolicy(
    "club.privacy.cases.ask",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.isClubMember(resource.clubId) ||
        actor.hasAnyClubRole(resource.clubId) ||
        actor.isEmployee(resource.clubId) ||
        actor.isGuardianOfClubMember(resource.clubId)),
  ),
  definePolicy(
    "privacy_case.handle",
    "privacy_case",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      resource.askedByPersonId !== actor.personId &&
      resource.subjectPersonId !== actor.personId &&
      resource.handlers.includes(actor.personId),
    { mfa: true },
  ),
  definePolicy("privacy_case.follow", "privacy_case", ({ actor, resource }) =>
    canFollowPrivacyCase(actor, resource),
  ),
  // The file archive (P2.2): the lists show what the audiences let the
  // caller read; managing as canManageDocuments.
  definePolicy("club.documents.read", "club", ({ actor, resource }) =>
    actor.hasClubRelationship(resource.clubId),
  ),
  definePolicy("club.documents.manage", "club", ({ actor, resource }) =>
    canManageDocuments(actor, resource.clubId, null),
  ),
  definePolicy("group.documents.read", "group", ({ actor, resource }) =>
    actor.hasClubRelationship(resource.clubId),
  ),
  definePolicy(
    "group.documents.manage",
    "group",
    ({ actor, resource }) =>
      !resource.archived && canManageDocuments(actor, resource.clubId, resource),
  ),
  definePolicy("folder.read", "folder", ({ actor, resource }) => canReadDocuments(actor, resource)),
  definePolicy("folder.manage", "folder", ({ actor, resource }) =>
    canManageDocuments(actor, resource.clubId, resource.group),
  ),
  definePolicy("document.read", "document", ({ actor, resource }) =>
    canReadDocuments(actor, resource),
  ),
  definePolicy("document.manage", "document", ({ actor, resource }) =>
    canManageDocuments(actor, resource.clubId, resource.group),
  ),
  // Announcements (P2.3): boards show what the audiences let the caller read.
  definePolicy("club.announcements.send", "club", ({ actor, resource }) =>
    canSendAnnouncements(actor, resource.clubId, null),
  ),
  definePolicy(
    "group.announcements.send",
    "group",
    ({ actor, resource }) =>
      !resource.archived && canSendAnnouncements(actor, resource.clubId, resource),
  ),
  definePolicy("group.announcements.read", "group", ({ actor, resource }) =>
    actor.hasClubRelationship(resource.clubId),
  ),
  definePolicy(
    "announcement.read",
    "announcement",
    ({ actor, resource }) => resource.inAudience || canManageAnnouncement(actor, resource),
  ),
  // Governing documents (P2.4): read through document.read (the series'
  // audience); drafting and adopting by these two, never acting for a ward.
  definePolicy(
    "club.governing_documents.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.governing_documents.manage", resource.clubId),
  ),
  definePolicy(
    "club.governing_documents.adopt",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.governing_documents.adopt", resource.clubId),
  ),
  definePolicy("announcement.manage", "announcement", ({ actor, resource }) =>
    canManageAnnouncement(actor, resource),
  ),
  // Car pools (P2.5): the club's starting place and deleting old car pools.
  definePolicy("club.carpools.manage", "club", holdsInClub("club.carpools.manage")),
  // Expense claims (P2.5 part B): attesters of a group (head coaches, team
  // managers, its owners) and of the club (treasurers); never acting for
  // someone else.
  // That nobody attests their own claim is the service's.
  definePolicy(
    "group.expenses.attest",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("group.expenses.attest", resource) ||
        actor.ownsGroup(resource) ||
        actor.holds("club.expenses.attest", resource.clubId)),
  ),
  definePolicy(
    "club.expenses.attest",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.expenses.attest", resource.clubId),
  ),
  // The queue: the club's attesters see every claim, a group's its own.
  definePolicy(
    "club.expenses.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.expenses.attest", resource.clubId) ||
        actor.holds("club.expenses.pay", resource.clubId) ||
        actor.holdsInAnyGroup("group.expenses.attest", resource.clubId) ||
        actor.ownsAnyGroup(resource.clubId)),
  ),
  // Paying claims (P3.9, ADR 0048): the club's payers; never one's own claim
  // (the service and the database). The batches also by those who attest
  // for the club and those who read or audit its books, accounts masked.
  definePolicy(
    "club.expenses.pay",
    "club",
    ({ actor, resource }) => !actor.onBehalfOf && actor.holds("club.expenses.pay", resource.clubId),
  ),
  definePolicy(
    "club.payout_batches.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.expenses.pay", resource.clubId) ||
        actor.holds("club.expenses.attest", resource.clubId) ||
        actor.holds("club.accounting.read", resource.clubId) ||
        actor.holds("club.accounting.audit", resource.clubId)),
  ),
  // Volunteer duties (P2.6): a group's shifts and quotas by its planners
  // (coaches, team managers, owners up the chain) and the club's duty
  // planners; the club's own shifts and the catalogue by the club's.
  definePolicy(
    "group.duties.manage",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("group.duties.manage", resource) ||
        actor.ownsGroup(resource) ||
        actor.holds("club.duties.manage", resource.clubId)),
  ),
  definePolicy(
    "club.duties.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.duties.manage", resource.clubId),
  ),
  definePolicy(
    "club.duty_types.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.duty_types.manage", resource.clubId),
  ),
  // The catalogue and settings for those who plan shifts anywhere in the club.
  definePolicy(
    "club.duties.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.duty_types.manage", resource.clubId) ||
        actor.holds("club.duties.manage", resource.clubId) ||
        actor.holdsInAnyGroup("group.duties.manage", resource.clubId) ||
        actor.ownsAnyGroup(resource.clubId)),
  ),
  // Clothing sizes and jersey numbers (P2.11, ADR 0058): a group's sizes by
  // its leaders (and the club's kit managers, owners up the chain); jersey
  // numbers by its leaders or those who manage its members; every member's
  // sizes by the club's kit managers.
  definePolicy(
    "group.sizes.read",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("group.sizes.read", resource) ||
        actor.ownsGroup(resource) ||
        actor.holds("club.sizes.read", resource.clubId)),
  ),
  // Dietary needs (P3.4, ADR 0062): a group's participants' needs by its
  // leaders and owners only (no club-wide list).
  definePolicy(
    "group.dietary.read",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("group.dietary.read", resource) || actor.ownsGroup(resource)),
  ),
  definePolicy(
    "group.jersey_numbers.manage",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("group.jersey_numbers.manage", resource) ||
        actor.holds("group.members.manage", resource) ||
        actor.ownsGroup(resource)),
  ),
  definePolicy(
    "club.sizes.read",
    "club",
    ({ actor, resource }) => !actor.onBehalfOf && actor.holds("club.sizes.read", resource.clubId),
  ),
  // Profile pictures (P3.3, ADR 0061): an offensive picture taken away in
  // the club, or from a group's members by its leaders and owners.
  definePolicy(
    "club.people.pictures.remove",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.people.pictures.remove", resource.clubId),
  ),
  definePolicy(
    "group.people.pictures.remove",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("group.people.pictures.remove", resource) ||
        actor.ownsGroup(resource) ||
        actor.holds("club.people.pictures.remove", resource.clubId)),
  ),
  // Plugins (P2.7, ADR 0051): operators see the installation's plugins;
  // a club's plugins are enabled and configured with a second factor;
  // grant reports are read by those who report them too; background checks
  // by those who follow them up.
  operatorPolicy("ops.plugins.manage", "platform"),
  // Automations (P3.18, ADR 0066): offered applets are reviewed, and harmful
  // ones blocked, by operators; they see the manifest, never a club's data.
  operatorPolicy("ops.applets.review", "platform"),
  // Reports of shared training content (P3.13, ADR 0078): what clubs have
  // chosen to show others, never the rest of their library.
  operatorPolicy("ops.shared_content.review", "platform"),
  definePolicy(
    "club.plugins.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.plugins.manage", resource.clubId),
    { mfa: true },
  ),
  definePolicy(
    "club.grants.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.grants.read", resource.clubId) ||
        actor.holds("club.grants.report", resource.clubId)),
  ),
  definePolicy(
    "club.grants.report",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.grants.report", resource.clubId),
  ),
  // Bookkeeping (P3.5, ADR 0063): reading the books follows any of the
  // accounting permissions (signers of reopenings read what they sign); keeping them, closing years and signing a
  // reopening are separate (the endpoints add MFA and recent sign-in).
  definePolicy(
    "club.accounting.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.accounting.read", resource.clubId) ||
        actor.holds("club.accounting.manage", resource.clubId) ||
        actor.holds("club.accounting.close", resource.clubId) ||
        actor.holds("club.accounting.sign_reopening", resource.clubId)),
  ),
  definePolicy(
    "club.accounting.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.accounting.manage", resource.clubId),
  ),
  definePolicy(
    "club.accounting.close",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.accounting.close", resource.clubId),
  ),
  definePolicy(
    "club.accounting.sign_reopening",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.accounting.sign_reopening", resource.clubId),
  ),
  definePolicy(
    "club.accounting.audit",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.accounting.audit", resource.clubId),
  ),
  // P3.6 (ADR 0064): the payer, the person and their guardians (act_on_behalf)
  // pay and see a request; the treasurer follows and refunds the club's.
  definePolicy(
    "club.payments.read",
    "club",
    ({ actor, resource }) =>
      actor.holds("club.payments.read", resource.clubId) ||
      actor.holds("club.payments.manage", resource.clubId),
  ),
  definePolicy(
    "club.payments.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.payments.manage", resource.clubId),
  ),
  definePolicy("payment.pay", "payment_request", ({ actor, resource }) => paysFor(actor, resource)),
  definePolicy(
    "payment.read",
    "payment",
    ({ actor, resource }) =>
      paysFor(actor, resource) ||
      actor.holds("club.payments.read", resource.clubId) ||
      actor.holds("club.payments.manage", resource.clubId),
  ),
  // P3.7 (ADR 0065): the treasurer manages fees; the treasurer, club
  // managers and registrars see who has paid; leaders with the group
  // permission see their players paid or not (no amounts); the payer, the
  // people on an invoice and their guardians read it.
  definePolicy(
    "club.fees.read",
    "club",
    ({ actor, resource }) =>
      actor.holds("club.fees.read", resource.clubId) ||
      actor.holds("club.fees.manage", resource.clubId),
  ),
  definePolicy(
    "club.fees.manage",
    "club",
    ({ actor, resource }) => !actor.onBehalfOf && actor.holds("club.fees.manage", resource.clubId),
  ),
  definePolicy(
    "group.fees.read",
    "group",
    ({ actor, resource }) => !actor.onBehalfOf && actor.holds("group.fees.read", resource),
  ),
  definePolicy(
    "person.fee_payer.manage",
    "person",
    ({ actor, resource }) =>
      resource.clubId !== null &&
      (actor.isGuardianOf(resource.personId, "act_on_behalf") ||
        (!actor.onBehalfOf &&
          resource.inClub !== null &&
          actor.holds("club.fees.manage", resource.clubId))),
  ),
  definePolicy(
    "invoice.read",
    "invoice",
    ({ actor, resource }) =>
      [resource.payerPersonId, ...resource.personIds].some(
        (id) => actor.isSelf(id) || actor.isGuardianOf(id, "act_on_behalf"),
      ) ||
      actor.holds("club.fees.read", resource.clubId) ||
      actor.holds("club.fees.manage", resource.clubId),
  ),
  // Automations act in the club's name (P3.18): the installer's permission,
  // checked again at every run.
  definePolicy(
    "club.automations.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.automations.manage", resource.clubId),
  ),
  // An automation for one group (P3.10): its leaders, and the managers of the
  // club's automations. What it does needs its own permissions there.
  definePolicy("group.automations.manage", "group", ({ actor, resource }) =>
    canManageGroupAutomations(actor, resource),
  ),
  // Watches (P3.19): reading the inbox, or following sources and forwarding.
  definePolicy(
    "club.watches.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.watches.read", resource.clubId) ||
        actor.holds("club.watches.manage", resource.clubId)),
  ),
  definePolicy(
    "club.watches.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.watches.manage", resource.clubId),
  ),
  operatorPolicy("ops.sources.manage", "platform"),
  // Suspicious address ranges (S.1 part B).
  operatorPolicy("ops.anti_abuse.manage", "platform"),
  // The hosting organisation at the bottom of every web page.
  operatorPolicy("ops.hosting.manage", "platform"),
  // Team cash desks (P3.8): the group's keepers and readers, every desk for
  // the club's readers and the treasurer; the families' summary when the
  // desk shares it. Owners of a group derive nothing (a club gives it).
  // Match documentation (P3.22, ADR 0072 decision 7): playing time and
  // line-ups are the coaches'. Not owners, club managers, other leaders,
  // guardians or players.
  definePolicy(
    "group.playing_time.manage",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("group.playing_time.manage", resource),
  ),
  // Which forms the team plays (ADR 0073): the coaches, and those who choose
  // the group's profile. It shows nobody's playing time.
  definePolicy(
    "group.match_formats.choose",
    "group",
    ({ actor, resource }) =>
      actor.holds("group.update", resource) ||
      actor.ownsGroup(resource) ||
      (!actor.onBehalfOf && actor.holds("group.playing_time.manage", resource)),
  ),
  // Which team scored, never who: team managers too, and whoever the club
  // gives it to.
  definePolicy(
    "group.match_score.record",
    "group",
    ({ actor, resource }) => !actor.onBehalfOf && actor.holds("group.match_score.record", resource),
  ),
  // Whoever may use some tool; the service answers with those tools only.
  definePolicy(
    "activity.match.use",
    "activity",
    ({ actor, resource }) =>
      !actor.onBehalfOf && resource.groups.some((g) => matchToolsOf(actor, g).length > 0),
  ),
  definePolicy(
    "club.match_formats.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.match_formats.manage", resource.clubId) ||
        MATCH_TOOL_PERMISSIONS.some(
          (p) => actor.holds(p, resource.clubId) || actor.holdsInAnyGroup(p, resource.clubId),
        )),
  ),
  definePolicy(
    "club.match_formats.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.match_formats.manage", resource.clubId),
  ),
  // Activity profiles (P3.23): everyone in the club reads what a group can be.
  definePolicy("club.activity_profiles.read", "club", ({ actor, resource }) =>
    actor.hasClubRelationship(resource.clubId),
  ),
  // Badges (P3.23 part C): the group's leaders and owners give them; a
  // person's are read by them, the person and the person's guardians.
  // Club budgets (P3.10, ADR 0076). A group's budget follows its cash desk:
  // its keepers fill in its lines, its readers follow it up, and a section's
  // also below it. A collection holds no money: its sum is for those who
  // read every group's.
  definePolicy(
    "club.budget.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.budget.read", resource.clubId) ||
        actor.holds("club.budget.manage", resource.clubId)),
  ),
  definePolicy(
    "club.budget.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.budget.manage", resource.clubId),
  ),
  definePolicy(
    "group.budget.read",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.budget.read", resource.clubId) ||
        actor.holds("club.budget.manage", resource.clubId) ||
        actor.holds("club.cash_desks.read", resource.clubId) ||
        actor.holds("club.cash_desks.manage", resource.clubId) ||
        (resource.groupKind !== "collection" &&
          (actor.holds("group.cash_desk.read", resource) ||
            actor.holds("group.cash_desk.manage", resource)))),
  ),
  definePolicy(
    "group.budget.manage",
    "group",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      resource.groupKind !== "collection" &&
      (actor.holds("club.budget.manage", resource.clubId) ||
        actor.holds("club.cash_desks.manage", resource.clubId) ||
        actor.holds("group.cash_desk.manage", resource)),
  ),
  definePolicy(
    "group.badges.award",
    "group",
    ({ actor, resource }) => !actor.onBehalfOf && canGiveBadges(actor, resource),
  ),
  definePolicy("person.badges.read", "person", ({ actor, resource }) => {
    const { personId, clubId, inClub, groups } = resource;
    if (!clubId) return false;
    if (actor.isSelf(personId) || actor.isGuardianOf(personId, "act_on_behalf")) return true;
    return (
      inClub !== null &&
      groups.some((g) =>
        canGiveBadges(actor, {
          clubId,
          groupId: g.groupId,
          ancestorIds: g.ancestorIds,
          leadingAncestorIds: g.leadingAncestorIds,
        }),
      )
    );
  }),
  // Public club pages (P3.11, ADR 0077): the club's page; a team's page, by
  // its leaders and owners. Marking a thing needs one of them; the service
  // asks `canMarkPublic` about the groups of the thing itself.
  definePolicy(
    "club.public_pages.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.public_pages.manage", resource.clubId),
  ),
  definePolicy("group.public_page.manage", "group", ({ actor, resource }) =>
    canManagePublicPage(actor, resource),
  ),
  definePolicy(
    "club.public_marks.set",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.public_pages.manage", resource.clubId) ||
        actor.holdsInAnyGroup("group.public_page.manage", resource.clubId) ||
        actor.holds("group.public_page.manage", resource.clubId) ||
        actor.ownsAnyGroup(resource.clubId)),
  ),
  // Posts on the public page (part B): published by the club's and the
  // team's publishers; written by them, whoever keeps the score and the
  // team's members. One post: never approved by its writer (the service says
  // so with its own message), taken away by its writer, a guardian or a
  // publisher.
  definePolicy(
    "club.public_posts.publish",
    "club",
    ({ actor, resource }) => publishesAs(actor, resource.clubId, null) !== null,
  ),
  definePolicy(
    "group.public_posts.publish",
    "group",
    ({ actor, resource }) => publishesAs(actor, resource.clubId, resource) !== null,
  ),
  definePolicy("group.public_posts.write", "group", ({ actor, resource }) =>
    canWritePublicPosts(actor, resource),
  ),
  definePolicy("public_post.read", "public_post", ({ actor, resource }) =>
    canReadPublicPost(actor, resource),
  ),
  definePolicy("public_post.write", "public_post", ({ actor, resource }) =>
    canEditPublicPost(actor, resource),
  ),
  definePolicy("public_post.approve", "public_post", ({ actor, resource }) =>
    publishesPost(actor, resource),
  ),
  definePolicy(
    "public_post.withdraw",
    "public_post",
    ({ actor, resource }) => publishesPost(actor, resource) || ownsPost(actor, resource),
  ),
  // Facility booking (P3.15, ADR 0079): deciding is a permission of its own;
  // planning a group's activities asks, and never decides.
  definePolicy(
    "club.facilities.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.facilities.manage", resource.clubId),
  ),
  definePolicy(
    "club.bookings.decide",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.bookings.decide", resource.clubId),
  ),
  definePolicy("club.bookings.read", "club", ({ actor, resource }) =>
    canReadBookings(actor, resource.clubId),
  ),
  definePolicy(
    "club.bookings.rent",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.isClubMember(resource.clubId) || actor.holds("club.bookings.decide", resource.clubId)),
  ),
  definePolicy("booking_request.read", "booking_request", ({ actor, resource }) =>
    canReadBookingRequest(actor, resource),
  ),
  definePolicy(
    "booking_request.decide",
    "booking_request",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.bookings.decide", resource.clubId),
  ),
  definePolicy(
    "booking_request.cancel",
    "booking_request",
    ({ actor, resource }) =>
      isBookingRenter(actor, resource) ||
      (!actor.onBehalfOf && actor.holds("club.bookings.decide", resource.clubId)),
  ),
  // The training library (P3.13, ADR 0078): whoever plans some group's
  // activities reads and writes; never members, players or guardians.
  definePolicy("club.training_library.read", "club", ({ actor, resource }) =>
    usesTrainingLibrary(actor, resource.clubId),
  ),
  definePolicy("club.training_library.contribute", "club", ({ actor, resource }) =>
    usesTrainingLibrary(actor, resource.clubId),
  ),
  definePolicy(
    "club.training_library.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.training_library.manage", resource.clubId),
  ),
  // Sharing outside the club: held in the club, or in one of its groups, and
  // then for the whole library, since its items are the club's.
  definePolicy(
    "club.training_library.share",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.training_library.share", resource.clubId) ||
        actor.holdsInAnyGroup("club.training_library.share", resource.clubId)),
  ),
  // An activity's or a series' plan: whoever manages one of its groups'
  // activities, also when it is held with a group they do not lead.
  definePolicy(
    "activity.training_plans.manage",
    "activity",
    ({ actor, resource }) =>
      !actor.onBehalfOf && resource.groups.some((g) => canManageGroupActivities(actor, g)),
  ),
  definePolicy(
    "club.activity_profiles.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.activity_profiles.manage", resource.clubId),
  ),
  definePolicy("group.cash_desk.read", "cash_desk", ({ actor, resource }) =>
    canReadCashDesk(actor, resource),
  ),
  definePolicy("group.cash_desk.manage", "cash_desk", ({ actor, resource }) =>
    canManageCashDesk(actor, resource),
  ),
  definePolicy(
    "club.cash_desks.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.cash_desks.read", resource.clubId) ||
        actor.holds("club.cash_desks.manage", resource.clubId)),
  ),
  definePolicy(
    "club.cash_desks.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.cash_desks.manage", resource.clubId),
  ),
  definePolicy(
    "cash_desk.summary.read",
    "cash_desk",
    ({ actor, resource }) =>
      (resource.sharesSummary &&
        (actor.holds("group.participate", resource.group) ||
          actor.isGuardianOfGroupMember(resource.group.groupId, "act_on_behalf"))) ||
      canReadCashDesk(actor, resource),
  ),
  definePolicy(
    "club.background_checks.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.background_checks.manage", resource.clubId),
  ),
  // P2.9 (ADR 0054): programmes and templates. Club templates and
  // programmes in every group: club managers; a group's: those who plan its
  // activities. Laying out checks every mapped group in the controller.
  definePolicy(
    "club.programmes.manage",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.programmes.manage", resource.clubId),
  ),
  definePolicy(
    "club.programmes.use",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.programmes.manage", resource.clubId) ||
        actor.managesAnyGroupActivities(resource.clubId)),
  ),
  definePolicy("programme.read", "programme", ({ actor, resource }) =>
    canReadProgramme(actor, resource),
  ),
  definePolicy(
    "programme.manage",
    "programme",
    ({ actor, resource }) => !actor.onBehalfOf && canManageProgramme(actor, resource),
  ),
  definePolicy(
    "programme_template.manage",
    "programme_template",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.programmes.manage", resource.clubId) ||
        (resource.group !== null && canManageGroupActivities(actor, resource.group))),
  ),
  definePolicy(
    "programme_template.use",
    "programme_template",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.programmes.manage", resource.clubId) ||
        (resource.group === null
          ? actor.managesAnyGroupActivities(resource.clubId)
          : canManageGroupActivities(actor, resource.group))),
  ),
  // P2.8: the overview, for those who follow up and those who tick off.
  definePolicy(
    "club.background_checks.read",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf &&
      (actor.holds("club.background_checks.manage", resource.clubId) ||
        actor.holds("club.background_checks.verify", resource.clubId)),
  ),
  // P2.8: the service refuses one's own record (background_check_own).
  definePolicy(
    "club.background_checks.verify",
    "club",
    ({ actor, resource }) =>
      !actor.onBehalfOf && actor.holds("club.background_checks.verify", resource.clubId),
  ),
  // The operator console (P3.26): the first page for every operator, showing
  // what their capabilities cover.
  definePolicy("ops.overview.read", "platform", ({ actor }) => actor.isOperator(), { mfa: true }),
  operatorPolicy("ops.clubs.read", "platform"),
  operatorPolicy("ops.clubs.manage", "club"),
  operatorPolicy("ops.sessions.end", "platform"),
  operatorPolicy("ops.jobs.read", "platform"),
  operatorPolicy("ops.jobs.manage", "platform"),
  operatorPolicy("ops.database.read", "platform"),
  operatorPolicy("ops.operators.read", "platform"),
  operatorPolicy("ops.operators.manage", "platform"),
  operatorPolicy("ops.messages.read", "platform"),
  operatorPolicy("ops.messages.send", "platform"),
  operatorPolicy("ops.test_users.manage", "platform"),
  // Support (P3.26 part D). Writing to the support needs no second factor,
  // so that whoever has lost theirs can ask; giving access does.
  definePolicy("club.support.manage", "club", holdsInClub("club.support.manage")),
  definePolicy("club.support.access", "club", holdsInClub("club.support.manage"), { mfa: true }),
  operatorPolicy("ops.support.read", "platform"),
  operatorPolicy("ops.support.handle", "platform"),
  operatorPolicy("ops.suspensions.confirm", "platform"),
];

const byPermission = new Map<Permission, Policy>(POLICIES.map((p) => [p.permission, p]));

export function policyFor(permission: Permission): Policy | undefined {
  return byPermission.get(permission);
}

/**
 * Whether the actor holds a permission on a resource (its one policy), for
 * hints in a response such as which links to show. MFA requirements are not
 * applied here; the endpoints still enforce them.
 */
export function permits<K extends ResourceKind>(
  actor: Actor,
  permission: Permission,
  resource: Resources[K],
): boolean {
  const policy = policyFor(permission);
  return policy?.resource === resource.kind && (policy as Policy<K>).allows({ actor, resource });
}

/**
 * The club-level permissions (policies on the club resource) the actor holds
 * in a club, for navigation hints (GET /me/clubs). MFA requirements are not
 * applied here; the endpoints still enforce them.
 */
export function clubPermissions(actor: Actor, clubId: string): Permission[] {
  const resource: ClubResource = { kind: "club", clubId };
  return POLICIES.filter(
    (p): p is Policy<"club"> =>
      p.resource === "club" && (p as Policy<"club">).allows({ actor, resource }),
  ).map((p) => p.permission);
}

/** What the actor may do in a group, for showing functions; the API still checks each request. */
export function groupPermissions(actor: Actor, resource: Resources["group"]): Permission[] {
  return POLICIES.filter(
    (p): p is Policy<"group"> =>
      p.resource === "group" && (p as Policy<"group">).allows({ actor, resource }),
  ).map((p) => p.permission);
}

/** Permissions without exactly one policy (the startup check refuses to start). */
export function policyGaps(): string[] {
  const gaps: string[] = PERMISSIONS.filter(
    (p) => POLICIES.filter((policy) => policy.permission === p).length !== 1,
  );
  return gaps;
}
