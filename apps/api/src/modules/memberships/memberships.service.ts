// SPDX-License-Identifier: AGPL-3.0-only
// Club memberships and group memberships with functions. Memberships end by
// setting valid_to; they are never deleted (needed for LOK-stöd, annual
// reports and history).

import { ageOn, getCountryPack } from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  isUniqueViolation,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type AuditAction,
  type GroupFunction,
  GroupFunctionSchema,
  type MemberFields,
  type MembershipType,
  MembershipTypeSchema,
  type ProfileField,
  type ProfileFieldValues,
  type PutMemberFieldsInput,
  PutMemberFieldsSchema,
  type UpdateMembershipInput,
  UpdateMembershipSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { ActivityProfilesService } from "../activity-profiles/index.ts";
import type { ClubProfilesService, ProfileInit } from "../club-profiles/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { GroupsService, OwnerChangeAllowedBy } from "../groups/index.ts";
import type { RolesService } from "../roles/index.ts";
import * as repo from "./memberships.repository.ts";

export type ClubMembership = repo.ClubMembershipRow;
export type GroupMembership = repo.GroupMembershipRow;
export type { GroupMember } from "./memberships.repository.ts";

export interface MyClubsAndGroups {
  clubs: {
    clubId: string;
    membershipId: string;
    status: ClubMembership["status"];
    name: string;
    country: string;
  }[];
  groups: {
    clubId: string;
    groupId: string;
    function: GroupFunction;
    name: string;
    kind: string;
  }[];
}

export class MembershipsService {
  private readonly db: Database;
  private readonly clubs: ClubsService;
  private readonly profiles: ClubProfilesService;
  private readonly groups: GroupsService;
  private readonly activityProfiles: ActivityProfilesService;
  private readonly roles: RolesService;

  constructor(
    db: Database,
    deps: {
      clubs: ClubsService;
      profiles: ClubProfilesService;
      groups: GroupsService;
      activityProfiles: ActivityProfilesService;
      roles: RolesService;
    },
  ) {
    this.db = db;
    this.clubs = deps.clubs;
    this.profiles = deps.profiles;
    this.groups = deps.groups;
    this.activityProfiles = deps.activityProfiles;
    this.roles = deps.roles;
  }

  /**
   * Immediate self-service join (the person, or a guardian for a child) of a
   * club with join_policy = open (ADR 0018). Other clubs decide on a join
   * request (joining module, P1.1) or invite; this refuses them.
   */
  joinClub(
    context: TenantContext,
    personId: string,
    options: { membershipType?: MembershipType } = {},
  ): Promise<ClubMembership> {
    return this.db.withTenant(context, (tx) =>
      this.joinOpenClubInTx(tx, context, personId, options.membershipType),
    );
  }

  async joinOpenClubInTx(
    tx: Tx,
    context: TenantContext,
    personId: string,
    membershipType?: MembershipType,
  ): Promise<ClubMembership> {
    const club = await this.clubs.getClubInTx(tx, context.clubId);
    if (club.joinPolicy !== "open" || club.status !== "active") {
      throw new DomainError("join_not_allowed");
    }
    return this.createMembershipInTx(tx, context, personId, "active", membershipType);
  }

  /** Administrative add (club manager or registrar; P0.7 authorizes): active immediately. */
  addMember(
    context: TenantContext,
    personId: string,
    options: { membershipType?: MembershipType } = {},
  ): Promise<ClubMembership> {
    return this.db.withTenant(context, (tx) =>
      this.addMemberInTx(tx, context, personId, options.membershipType),
    );
  }

  /**
   * `validFrom`: a start in the past (adding and importing members, P1.3b);
   * `profile`: values of the club profile if it is created now.
   */
  addMemberInTx(
    tx: Tx,
    context: TenantContext,
    personId: string,
    membershipType?: MembershipType,
    options: {
      validFrom?: Date;
      profile?: ProfileInit;
      newPerson?: boolean;
      /**
       * The member becomes an administrator in the same transaction (the
       * club's creator, an administrator's invitation): allowed also when
       * the club needs administrators (P1.15 A3).
       */
      administrator?: boolean;
    } = {},
  ): Promise<ClubMembership> {
    return this.createMembershipInTx(tx, context, personId, "active", membershipType, options);
  }

  /** The start of a calendar day in the club's time zone; null for a day in the future. */
  async startOfDayInTx(tx: Tx, clubId: string, date: string): Promise<Date | null> {
    const club = await this.clubs.getClubInTx(tx, clubId);
    return repo.startOfDay(tx, date, club.timeZone);
  }

  /**
   * Ends the person's membership (leaving the club), with their group
   * memberships, group ownerships and club roles. The last club manager
   * cannot leave (last_club_manager).
   */
  leaveClub(context: TenantContext, personId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const membership = await repo.findOpenMembership(tx, context.clubId, personId);
      if (!membership) throw new DomainError("not_a_member");
      await this.endMembershipInTx(tx, context, membership, new Date());
    });
  }

  /**
   * The person leaves the club themselves (P1.8a): the privacy module has
   * checked that they hold no assignments; ends the membership and group
   * memberships. Returns false if they had no open membership.
   */
  async leaveClubInTx(tx: Tx, context: TenantContext, personId: string): Promise<boolean> {
    const membership = await repo.findOpenMembership(tx, context.clubId, personId);
    if (!membership) return false;
    await this.endMembershipInTx(tx, context, membership, new Date());
    return true;
  }

  /** The person's open membership in the club, if any (status and since when). */
  async openMembershipInTx(
    tx: Tx,
    clubId: string,
    personId: string,
  ): Promise<ClubMembership | null> {
    return repo.findOpenMembership(tx, clubId, personId);
  }

  /** The person's leader functions (not plain membership) in the club's groups, open. */
  leaderFunctionsOfPersonInTx(
    tx: Tx,
    clubId: string,
    personId: string,
  ): Promise<{ id: string; groupId: string; function: GroupFunction }[]> {
    return repo.leaderFunctionsOfPerson(tx, clubId, personId);
  }

  /**
   * Ends one of the person's group memberships (a leader function) by its ID
   * (stepping down, P1.8a); false if it is not theirs or not open.
   */
  async endGroupMembershipOfPersonInTx(
    tx: Tx,
    context: TenantContext,
    personId: string,
    groupMembershipId: string,
  ): Promise<boolean> {
    const row = await repo.findGroupMembership(tx, groupMembershipId);
    if (!row || row.validTo || row.personId !== personId || row.clubId !== context.clubId) {
      return false;
    }
    await repo.endGroupMembership(tx, row.id);
    await audit.record(tx, {
      action: "group.membership.ended",
      resourceType: "group_membership",
      resourceId: row.id,
      changedFields: ["valid_to"],
    });
    await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
    return true;
  }

  /**
   * The member register's membership changes (P1.2, club.members.manage):
   * pause, resume, end (optionally on an earlier date; groups, group
   * ownerships and club roles end now) or change the membership type. Ending
   * the last club manager's membership is refused (last_club_manager).
   */
  updateMembership(
    context: TenantContext,
    personId: string,
    input: UpdateMembershipInput,
  ): Promise<ClubMembership> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateMembershipSchema, input);
      const membership = await repo.findOpenMembership(tx, context.clubId, personId);
      // Not (or no longer) a member: as good as missing for the register.
      if (!membership || membership.status === "applied") throw new DomainError("not_found");

      if (data.membershipType && data.membershipType !== membership.membershipType) {
        await repo.updateMembership(tx, membership.id, { membershipType: data.membershipType });
        await audit.record(tx, {
          action: "membership.type.changed",
          resourceType: "club_membership",
          resourceId: membership.id,
          changedFields: ["membership_type"],
        });
      }
      const target = data.status;
      if (target === "left") {
        const club = await this.clubs.getClubInTx(tx, context.clubId);
        const at = await repo.endOfDay(tx, data.endedOn ?? null, club.timeZone);
        if (!at || at <= membership.validFrom) throw new DomainError("invalid_end_date");
        await this.endMembershipInTx(tx, context, membership, at);
      } else if (target && target !== membership.status) {
        const action: AuditAction =
          target === "paused" ? "membership.paused" : "membership.resumed";
        await repo.updateMembership(tx, membership.id, { status: target });
        await audit.record(tx, {
          action,
          resourceType: "club_membership",
          resourceId: membership.id,
          changedFields: ["status"],
        });
        await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
      } else if (data.membershipType && data.membershipType !== membership.membershipType) {
        await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
      }
      return (await repo.findMembership(tx, membership.id))!;
    });
  }

  private async endMembershipInTx(
    tx: Tx,
    context: TenantContext,
    membership: ClubMembership,
    at: Date,
  ): Promise<void> {
    const { personId } = membership;
    await this.roles.endAllRolesInTx(tx, context, personId);
    const ended = await repo.endGroupMembershipsOfPerson(tx, context.clubId, personId);
    await this.groups.endOwnershipsOfPersonInTx(tx, context, personId);
    await repo.updateMembership(tx, membership.id, { status: "left", validTo: at });
    await audit.record(tx, {
      action: "membership.ended",
      resourceType: "club_membership",
      resourceId: membership.id,
      changedFields: ["status", "valid_to"],
    });
    for (const id of ended) {
      await audit.record(tx, {
        action: "group.membership.ended",
        resourceType: "group_membership",
        resourceId: id,
      });
    }
    await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
  }

  /** Adds a person to a group with a function. The person must be an active (or paused) club member. */
  addToGroup(
    context: TenantContext,
    groupId: string,
    personId: string,
    fn: GroupFunction = "member",
  ): Promise<GroupMembership> {
    return this.db.withTenant(context, (tx) =>
      this.addToGroupInTx(tx, context, groupId, personId, fn),
    );
  }

  async addToGroupInTx(
    tx: Tx,
    context: TenantContext,
    groupId: string,
    personId: string,
    fn: GroupFunction = "member",
    /**
     * `checked`: the caller just added the person to the club and checked the
     * group (imports, P1.3b). `queueBypassReason`: why a member is added past
     * people waiting (P1.10b).
     */
    options: { checked?: boolean; queueBypassReason?: string; roleId?: string } = {},
  ): Promise<GroupMembership> {
    {
      parseInput(GroupFunctionSchema, fn);
      if (!options.checked) {
        const group = await this.groups.getGroupInTx(tx, groupId);
        if (group.archivedAt) throw new DomainError("group_archived");
        const membership = await repo.findOpenMembership(tx, context.clubId, personId);
        if (!membership || (membership.status !== "active" && membership.status !== "paused")) {
          throw new DomainError("not_a_member");
        }
      }
      let row: GroupMembership;
      try {
        row = await repo.insertGroupMembership(tx, {
          clubId: context.clubId,
          groupId,
          personId,
          function: fn,
          // The role wins over the function (the trigger fills the function, P1.15 A2).
          ...(options.roleId ? { roleId: options.roleId } : {}),
          queueBypassReason: options.queueBypassReason ?? null,
        });
      } catch (error) {
        if (isUniqueViolation(error, "group_memberships_open_unique"))
          throw new DomainError("already_in_group");
        throw error;
      }
      await audit.record(tx, {
        action: "group.membership.created",
        resourceType: "group_membership",
        resourceId: row.id,
        changedFields: ["function", ...(options.queueBypassReason ? ["queue_bypass_reason"] : [])],
      });
      await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
      await outbox.publish(tx, "group.member.added", {
        clubId: context.clubId,
        groupId,
        personId,
        membershipId: row.id,
      });
      return row;
    }
  }

  endGroupMembership(context: TenantContext, groupMembershipId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findGroupMembership(tx, groupMembershipId);
      if (!row) throw new DomainError("not_found");
      if (row.validTo) return;
      await repo.endGroupMembership(tx, row.id);
      await audit.record(tx, {
        action: "group.membership.ended",
        resourceType: "group_membership",
        resourceId: row.id,
        changedFields: ["valid_to"],
      });
      await outbox.publish(tx, "membership.changed", {
        clubId: context.clubId,
        personId: row.personId,
      });
    });
  }

  // --- Group administration (P1.10a) --------------------------------------------------

  /**
   * Adds a club member to a group with a function, by an owner or club
   * manager. A `member` in a full group needs `overCapacity` (audited); the
   * group row is locked for the count. A `member` added while people wait
   * needs `queueBypassReason` (P1.10b; stored, audited and listed for club
   * managers). Archived groups refuse.
   */
  addGroupMember(
    context: TenantContext,
    groupId: string,
    personId: string,
    fn: GroupFunction,
    options: {
      overCapacity?: boolean;
      queueBypassReason?: string;
      /** A club group role (P1.15 A2), with whether it takes part (places count). */
      role?: { id: string; participates: boolean };
    } = {},
  ): Promise<GroupMembership> {
    return this.db.withTenant(context, async (tx) => {
      const group = await this.groups.lockGroupInTx(tx, groupId);
      if (group.archivedAt) throw new DomainError("group_archived");
      const takesPlace = options.role ? options.role.participates : fn === "member";
      const place = takesPlace ? await this.requirePlaceInTx(tx, groupId, personId, options) : null;
      const row = await this.addToGroupInTx(tx, context, groupId, personId, fn, {
        ...(place?.bypass ? { queueBypassReason: place.bypass } : {}),
        ...(options.role ? { roleId: options.role.id } : {}),
      });
      if (place) await this.settlePlaceInTx(tx, context, row.id, place);
      return row;
    });
  }

  /** A place in the group for one more: free, or over its capacity; past the queue with a reason. */
  private async requirePlaceInTx(
    tx: Tx,
    groupId: string,
    personId: string,
    options: { overCapacity?: boolean; queueBypassReason?: string },
  ) {
    const own = await this.groups.waitlist.lockOpenEntryOfInTx(tx, groupId, personId);
    // An offer or accepted entry of the person already holds their place.
    const holdsPlace = own !== null && own.status !== "waiting";
    const { capacity, occupied } = await this.groups.capacityInTx(tx, groupId);
    const over = !holdsPlace && capacity !== null && occupied >= capacity;
    if (over && !options.overCapacity) throw new DomainError("group_full");
    // Someone waiting other than the person themselves: a reason.
    const waiting = await this.groups.waitlist.waitingCountInTx(tx, groupId);
    let bypass: string | undefined;
    if (waiting - (own?.status === "waiting" ? 1 : 0) > 0) {
      bypass = options.queueBypassReason?.trim();
      if (!bypass) throw new DomainError("queue_bypass_reason_required");
    }
    return { own, over, bypass };
  }

  private async settlePlaceInTx(
    tx: Tx,
    context: TenantContext,
    membershipId: string,
    place: Awaited<ReturnType<MembershipsService["requirePlaceInTx"]>>,
  ): Promise<void> {
    // The person's own entry is settled: they are in the group now.
    if (place.own) {
      await this.groups.waitlist.admitInTx(tx, context, place.own, {
        outOfOrderReason: null,
        overCapacity: false,
      });
    }
    if (place.over) {
      await audit.record(tx, {
        action: "group.membership.created",
        resourceType: "group_membership",
        resourceId: membershipId,
        changedFields: ["over_capacity"],
      });
    }
  }

  /**
   * Another role for a member of the group (P3.33): the old role ends and the
   * new one starts at once, so that the person is never outside the group.
   * Their other roles in it, and their number and details where the new role
   * takes part, stay. Someone who starts to take part needs a place, as when
   * they are added.
   */
  changeGroupRole(
    context: TenantContext,
    groupId: string,
    membershipId: string,
    role: { id: string; participates: boolean; guest: boolean },
    options: { overCapacity?: boolean; queueBypassReason?: string } = {},
  ): Promise<GroupMembership> {
    return this.db.withTenant(context, async (tx) => {
      const group = await this.groups.lockGroupInTx(tx, groupId);
      if (group.archivedAt) throw new DomainError("group_archived");
      const old = await repo.findGroupMembership(tx, membershipId);
      if (!old || old.groupId !== groupId || old.validTo) throw new DomainError("not_found");
      if (old.roleId === role.id) return old;
      const { personId } = old;
      const place =
        role.participates && !role.guest && !(old.participates && !old.guest)
          ? await this.requirePlaceInTx(tx, groupId, personId, options)
          : null;
      await repo.endGroupMembership(tx, old.id);
      let row: GroupMembership;
      try {
        row = await repo.insertGroupMembership(tx, {
          clubId: context.clubId,
          groupId,
          personId,
          roleId: role.id,
          queueBypassReason: place?.bypass ?? null,
          ...(role.participates
            ? { jerseyNumber: old.jerseyNumber, profileFields: old.profileFields }
            : {}),
        });
      } catch (error) {
        if (isUniqueViolation(error, "group_memberships_open_unique"))
          throw new DomainError("already_in_group");
        throw error;
      }
      await audit.record(tx, {
        action: "group.membership.ended",
        resourceType: "group_membership",
        resourceId: old.id,
        changedFields: ["valid_to"],
      });
      await audit.record(tx, {
        action: "group.membership.created",
        resourceType: "group_membership",
        resourceId: row.id,
        changedFields: ["role_id", ...(place?.bypass ? ["queue_bypass_reason"] : [])],
      });
      if (place) await this.settlePlaceInTx(tx, context, row.id, place);
      await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
      // They were in the group already: only a new leader is news (automations, P3.10).
      if (row.leads && !old.leads) {
        await outbox.publish(tx, "group.member.added", {
          clubId: context.clubId,
          groupId,
          personId,
          membershipId: row.id,
        });
      }
      return row;
    });
  }

  /** Ends one function in the group (the membership must belong to it). */
  endMembershipInGroup(
    context: TenantContext,
    groupId: string,
    membershipId: string,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findGroupMembership(tx, membershipId);
      if (!row || row.groupId !== groupId) throw new DomainError("not_found");
      if (row.validTo) return;
      await repo.endGroupMembership(tx, row.id);
      await audit.record(tx, {
        action: "group.membership.ended",
        resourceType: "group_membership",
        resourceId: row.id,
        changedFields: ["valid_to"],
      });
      await outbox.publish(tx, "membership.changed", {
        clubId: context.clubId,
        personId: row.personId,
      });
    });
  }

  /**
   * Club members an owner may add (P1.10a): active or paused, matching a
   * name or member number, not holding the function in the group. Protected
   * members only when the transaction is privileged (club managers and
   * registrars).
   */
  groupCandidates(
    context: TenantContext,
    groupId: string,
    query: {
      q: string;
      function?: GroupFunction | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{ items: repo.CandidateRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const { rows, cursorFound } = await repo.groupCandidates(tx, context.clubId, groupId, {
        q: query.q,
        function: query.function ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      if (!cursorFound) throw new DomainError("invalid_cursor");
      const items = rows.slice(0, query.limit);
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.personId : null };
    });
  }

  /** What archiving the group ends and closes (the confirmation dialog). */
  archivePreview(
    context: TenantContext,
    groupId: string,
  ): Promise<{ members: number; leaders: number; waitlist: number; activeChildren: number }> {
    return this.db.withTenant(context, async (tx) => ({
      ...(await repo.openMembershipCounts(tx, groupId)),
      ...(await this.groups.archiveFactsInTx(tx, groupId)),
    }));
  }

  /**
   * Archives a group with the people in it (P1.10a, decision 3): in one
   * transaction the group is archived (refused with active child groups),
   * every open membership of it ends (players and leaders; they stay club
   * members) and its waiting list closes (`group_archived`, the applicants
   * are told). Ownerships stay, so owners still see the archived group.
   */
  archiveGroup(
    context: TenantContext,
    groupId: string,
  ): Promise<{ members: number; leaders: number; waitlist: number }> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await this.groups.archiveGroupInTx(tx, groupId))) {
        return { members: 0, leaders: 0, waitlist: 0 };
      }
      const ended = await repo.endOpenMembershipsOfGroup(tx, groupId);
      for (const row of ended) {
        await audit.record(tx, {
          action: "group.membership.ended",
          resourceType: "group_membership",
          resourceId: row.id,
          changedFields: ["valid_to"],
        });
      }
      for (const personId of new Set(ended.map((r) => r.personId))) {
        await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
      }
      const waitlist = await this.groups.closeWaitlistOfGroupInTx(
        tx,
        context,
        groupId,
        "group_archived",
      );
      return {
        members: ended.filter((r) => r.participates).length,
        leaders: ended.filter((r) => r.leads).length,
        waitlist,
      };
    });
  }

  /**
   * Appoints a group owner (P1.10a, decision 4): an active or paused member
   * of the club who has reached the country pack's adult age and has a login
   * (`owner_not_eligible` otherwise). The groups service checks who may
   * appoint (club managers; owners with the co-owner setting).
   */
  addGroupOwner(
    context: TenantContext,
    groupId: string,
    personId: string,
    allowedBy: OwnerChangeAllowedBy,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const facts = await repo.ownerFacts(tx, context.clubId, personId);
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const adultAge = getCountryPack(club.country).ageRules.adultAge;
      const eligible =
        facts !== null &&
        (facts.status === "active" || facts.status === "paused") &&
        facts.hasLogin &&
        facts.birthDate !== null &&
        ageOn(facts.birthDate) >= adultAge;
      if (!eligible) throw new DomainError("owner_not_eligible");
      await this.groups.addOwnerInTx(tx, context, groupId, personId, allowedBy);
    });
  }

  /** Whether the person takes part in the group now (applying, P1.10b). */
  takesPartInGroupInTx(tx: Tx, groupId: string, personId: string): Promise<boolean> {
    return repo.takesPartInGroup(tx, groupId, personId);
  }

  /** Active members of a group with their functions (IDs only; names go through PersonVisibility, P0.7). */
  groupMembers(context: TenantContext, groupId: string): Promise<repo.GroupMember[]> {
    return this.db.withTenant(context, (tx) => repo.groupMembersQuery(tx, context.clubId, groupId));
  }

  /**
   * A page of the group's roster (IDs and functions; names go through the
   * PersonPresenter). Protected members are left out by the database unless
   * the context is viewerPrivileged (set by the authorization module).
   */
  groupMembersPage(
    context: TenantContext,
    groupId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{
    items: {
      personId: string;
      functions: GroupFunction[];
      memberships: { id: string; function: GroupFunction }[];
      guest: boolean;
      fields: ProfileFieldValues | null;
    }[];
    /** The definitions of the fields someone on the page has a value in (P3.23). */
    fields: ProfileField[];
    nextCursor: string | null;
    totalCount: number;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const result = await repo.groupMembersPage(tx, context.clubId, groupId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      if (!result.cursorFound) throw new DomainError("invalid_cursor");
      const items = result.items.slice(0, page.limit);
      return {
        items,
        fields: items.some((i) => i.fields)
          ? await this.activityProfiles.fieldsInTx(tx, [groupId])
          : [],
        nextCursor: result.items.length > page.limit ? items.at(-1)!.personId : null,
        totalCount: result.totalCount,
      };
    });
  }

  /**
   * A page of the people a section or collection reaches (P3.20), one item
   * per person and group below or in it; `cursor` is the last item's
   * membership ID.
   */
  reachedMembersPage(
    context: TenantContext,
    groupId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: repo.ReachedMemberRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const result = await repo.reachedMembersPage(tx, context.clubId, groupId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      if (!result.cursorFound) throw new DomainError("invalid_cursor");
      const items = result.items.slice(0, page.limit);
      return {
        items,
        nextCursor: result.items.length > page.limit ? items.at(-1)!.membershipId : null,
      };
    });
  }

  /** The person's (or ward's) clubs and groups across clubs, through the own-relationships policies. */
  myClubsAndGroups(context: ActorContext, personId: string): Promise<MyClubsAndGroups> {
    return this.db.withActor(context, async (tx) => {
      const memberships = await repo.clubsOfPersonQuery(tx, personId);
      const groupMemberships = await repo.groupsOfPersonQuery(tx, personId);
      const clubs = new Map(
        (
          await this.clubs.findClubsInTx(
            tx,
            memberships.map((m) => m.clubId),
          )
        ).map((c) => [c.id, c]),
      );
      const groups = new Map(
        (
          await this.groups.findGroupsInTx(tx, [...new Set(groupMemberships.map((g) => g.groupId))])
        ).map((g) => [g.id, g]),
      );
      return {
        clubs: memberships.flatMap((m) => {
          const club = clubs.get(m.clubId);
          return club ? [{ ...m, name: club.name, country: club.country }] : [];
        }),
        groups: groupMemberships.flatMap((m) => {
          const group = groups.get(m.groupId);
          return group && !group.archivedAt ? [{ ...m, name: group.name, kind: group.kind }] : [];
        }),
      };
    });
  }

  /** Active members of a club, without an actor (development tooling). */
  activeMembersSystem(jobName: string, clubId: string): Promise<string[]> {
    return this.db.withSystem(jobName, { clubId }, (tx) => repo.activeMemberIds(tx, clubId));
  }

  /** Whether the person has an open membership (any status) in the club. */
  async hasOpenMembershipInTx(tx: Tx, clubId: string, personId: string): Promise<boolean> {
    return (await repo.findOpenMembership(tx, clubId, personId)) !== null;
  }

  /** Whether the person is an active (or paused) member of the club. */
  /** Which of these people are active members of the club (P2.10: who may be called up). */
  activeMembersInTx(tx: Tx, clubId: string, personIds: readonly string[]): Promise<Set<string>> {
    return repo.activeMembers(tx, clubId, personIds);
  }

  /** A page of the people whose kit is listed (P2.11), in the caller's transaction. */
  kitRosterInTx(
    tx: Tx,
    clubId: string,
    scope: Parameters<typeof repo.kitRoster>[2],
    page: { cursor: string | null; limit: number },
  ): Promise<repo.KitRosterRow[]> {
    return repo.kitRoster(tx, clubId, scope, page);
  }

  /**
   * A team member's jersey number (P2.11): unique among the group's open
   * memberships (`jersey_number_taken`); only memberships that take part.
   */
  setJerseyNumber(
    context: TenantContext,
    groupId: string,
    membershipId: string,
    jerseyNumber: number | null,
  ): Promise<{ id: string; jerseyNumber: number | null }> {
    return this.db.withTenant(context, async (tx) => {
      let row;
      try {
        row = await repo.setJerseyNumber(tx, groupId, membershipId, jerseyNumber);
      } catch (error) {
        if (isUniqueViolation(error, "group_memberships_jersey_number_unique")) {
          throw new DomainError("jersey_number_taken");
        }
        throw error;
      }
      if (!row) throw new DomainError("not_found");
      if (row.previous !== jerseyNumber) {
        await audit.record(tx, {
          action: "group.jersey_number.set",
          resourceType: "group_membership",
          resourceId: membershipId,
          changedFields: ["jersey_number"],
        });
      }
      return { id: row.id, jerseyNumber };
    });
  }

  /** The profile's details about a member of the group (P3.23). */
  setMemberFields(
    context: TenantContext,
    groupId: string,
    membershipId: string,
    input: PutMemberFieldsInput,
  ): Promise<MemberFields> {
    const { fields } = parseInput(PutMemberFieldsSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const stored = await repo.lockMemberFields(tx, groupId, membershipId);
      if (!stored) throw new DomainError("not_found");
      const next = await this.activityProfiles.mergeFieldsInTx(
        tx,
        [groupId],
        "member",
        stored,
        fields,
      );
      const changed = Object.keys(fields).filter((k) => next[k] !== stored[k]);
      if (changed.length > 0) {
        await repo.setMemberFields(tx, membershipId, next);
        await audit.record(tx, {
          action: "group.member_fields.changed",
          resourceType: "group_membership",
          resourceId: membershipId,
          changedFields: ["profile_fields"],
        });
      }
      return { membershipId, fields: next };
    });
  }

  /** Active members of the club found by name (ad hoc guests, P2.10). */
  activeMembersMatchingInTx(tx: Tx, clubId: string, q: string, limit: number): Promise<string[]> {
    return repo.activeMembersMatching(tx, clubId, q, limit);
  }

  async isMemberInTx(tx: Tx, clubId: string, personId: string): Promise<boolean> {
    const membership = await repo.findOpenMembership(tx, clubId, personId);
    return membership?.status === "active" || membership?.status === "paused";
  }

  /** Clubs where the person has an open membership (as visible to the transaction). */
  async clubIdsOfPersonInTx(tx: Tx, personId: string): Promise<string[]> {
    return (await repo.clubsOfPersonQuery(tx, personId)).map((c) => c.clubId);
  }

  /**
   * The language of the person's club, the oldest of several, or null
   * without a club: what an invitation about them is written in (the
   * worker's emails follow the same rule, mail.ts).
   */
  async clubLocaleInTx(tx: Tx, personId: string): Promise<string | null> {
    const [first] = await this.clubIdsOfPersonInTx(tx, personId);
    return first ? ((await this.clubs.findClubsInTx(tx, [first]))[0]?.defaultLocale ?? null) : null;
  }

  /** Per person, the clubs where they have an open membership (one statement). */
  async clubIdsOfPeopleInTx(tx: Tx, personIds: readonly string[]): Promise<Map<string, string[]>> {
    const byPerson = new Map<string, string[]>(personIds.map((id) => [id, []]));
    if (personIds.length === 0) return byPerson;
    for (const row of await repo.clubsOfPeopleQuery(tx, personIds)) {
      byPerson.get(row.personId)?.push(row.clubId);
    }
    return byPerson;
  }

  private async createMembershipInTx(
    tx: Tx,
    context: TenantContext,
    personId: string,
    status: "active",
    membershipType: MembershipType = "active",
    /** `newPerson`: created in this transaction (no membership or profile to look for). */
    options: {
      validFrom?: Date;
      profile?: ProfileInit;
      newPerson?: boolean;
      administrator?: boolean;
    } = {},
  ): Promise<ClubMembership> {
    parseInput(MembershipTypeSchema, membershipType);
    // A club with fewer than two administrators adds no members (P1.15 A3).
    if (!options.administrator && (await this.clubs.needsAdministratorsInTx(tx, context.clubId)))
      throw new DomainError("club_needs_administrators");
    if (!options.newPerson && (await repo.findOpenMembership(tx, context.clubId, personId)))
      throw new DomainError("already_member");
    await this.profiles.ensureProfileInTx(tx, context, personId, options.profile, {
      isNew: options.newPerson === true,
    });
    let membership: ClubMembership;
    try {
      membership = await repo.insertMembership(tx, {
        clubId: context.clubId,
        personId,
        status,
        membershipType,
        ...(options.validFrom ? { validFrom: options.validFrom } : {}),
      });
    } catch (error) {
      if (isUniqueViolation(error, "club_memberships_open_unique"))
        throw new DomainError("already_member");
      throw error;
    }
    await audit.record(tx, {
      action: "membership.created",
      resourceType: "club_membership",
      resourceId: membership.id,
      changedFields: ["status", "membership_type"],
    });
    await outbox.publish(tx, "membership.changed", { clubId: context.clubId, personId });
    await outbox.publish(tx, "member.joined", {
      clubId: context.clubId,
      personId,
      membershipId: membership.id,
    });
    return membership;
  }
}
