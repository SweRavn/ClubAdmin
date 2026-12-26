// SPDX-License-Identifier: AGPL-3.0-only
import {
  ClubParamsSchema,
  type CollectionResponse,
  type CollectionRule,
  CollectionSchema,
  type CreateGroupInput,
  CreateGroupSchema,
  type CreateSeasonInput,
  CreateSeasonSchema,
  fieldValues,
  type GroupDetail,
  GroupDetailSchema,
  type GroupList,
  GroupListSchema,
  GroupOwnerParamsSchema,
  GroupParamsSchema,
  type GroupProfile,
  GroupProfileSchema,
  type GroupResponse,
  GroupSchema,
  type GroupSeasonList,
  GroupSeasonListSchema,
  GroupSeasonParamsSchema,
  type GroupSeasonResponse,
  GroupSeasonSchema,
  type GroupTree,
  GroupTreeSchema,
  type MoveGroupInput,
  MoveGroupSchema,
  type MyGroupPermissions,
  MyGroupPermissionsQuerySchema,
  MyGroupPermissionsSchema,
  type PageQuery,
  PageQuerySchema,
  type PutCollectionInput,
  PutCollectionSchema,
  type PutGroupSeasonInput,
  PutGroupSeasonSchema,
  type PutProfileChoiceInput,
  PutProfileChoiceSchema,
  readableFields,
  type SeasonList,
  SeasonListSchema,
  type SeasonResponse,
  SeasonSchema,
  type UpdateGroupInput,
  UpdateGroupSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import { toGroupProfile } from "../activity-profiles/index.ts";
import {
  AuthorizationService,
  canPlaceGroupUnder,
  CurrentAuthorization,
  groupPermissions,
  permits,
  PersonPresenter,
  PersonVisibility,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { PeopleService } from "../people/index.ts";
import {
  type CollectionView,
  GroupsService,
  type GroupWithSport,
  type Season,
} from "./groups.service.ts";

function toSeasonResponse(season: Season): SeasonResponse {
  return {
    id: season.id,
    name: season.name,
    startsOn: season.startsOn,
    endsOn: season.endsOn,
  };
}

export function toGroupResponse(group: GroupWithSport): GroupResponse {
  return {
    id: group.id,
    clubId: group.clubId,
    parentGroupId: group.parentGroupId,
    kind: group.kind,
    name: group.name,
    sport: group.sport,
    birthYearFrom: group.birthYearFrom,
    birthYearTo: group.birthYearTo,
    genderCategory: group.genderCategory,
    level: group.level,
    capacity: group.capacity,
    admissionMode: group.admissionMode,
    archived: group.archivedAt !== null,
    adapted: group.adapted,
    guestsInChannel: group.guestsInChannel,
  };
}

function toCollectionResponse(view: CollectionView): CollectionResponse {
  const r = view.rule;
  const rule: CollectionRule | null = r
    ? {
        ...(r.kinds ? { kinds: r.kinds.filter((k) => k !== "collection") } : {}),
        ...(r.sport !== null ? { sport: r.sport } : {}),
        ...(r.genderCategory !== null ? { genderCategory: r.genderCategory } : {}),
        ...(r.birthYearFrom !== null ? { birthYearFrom: r.birthYearFrom } : {}),
        ...(r.birthYearTo !== null ? { birthYearTo: r.birthYearTo } : {}),
        ...(r.level !== null ? { level: r.level } : {}),
      }
    : null;
  return { groupIds: view.groupIds, rule, groups: view.groups, saved: view.saved };
}

@Controller()
export class GroupsController {
  private readonly groups: GroupsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly visibility: PersonVisibility;
  private readonly authorization: AuthorizationService;
  private readonly entitlements: EntitlementsService;

  constructor(
    groups: GroupsService,
    people: PeopleService,
    presenter: PersonPresenter,
    visibility: PersonVisibility,
    authorization: AuthorizationService,
    entitlements: EntitlementsService,
  ) {
    this.groups = groups;
    this.people = people;
    this.presenter = presenter;
    this.visibility = visibility;
    this.authorization = authorization;
    this.entitlements = entitlements;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/groups",
    summary: "The club's groups by name (archived ones for managers and registrars)",
    tags: ["groups"],
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: GroupListSchema,
  })
  async listGroups(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<GroupList> {
    const { clubId } = resourceOf(authz, "club");
    const page = await this.groups.listGroups(tenantContext(authz, clubId), {
      cursor: query.cursor,
      limit: query.limit,
      includeArchived: authz.actor.holds("club.groups.archived.read", clubId),
    });
    return { items: page.items.map(toGroupResponse), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "GET",
    path: "me/group-permissions",
    summary: "What I may do in each open group of a club, by the groups' names (menus and search)",
    tags: ["groups"],
    access: { authenticated: true },
    request: { query: MyGroupPermissionsQuerySchema },
    response: MyGroupPermissionsSchema,
  })
  async myGroupPermissions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof MyGroupPermissionsQuerySchema>,
  ): Promise<MyGroupPermissions> {
    if (!authz.actor.hasClubRelationship(query.clubId)) throw new DomainError("not_found");
    const context = tenantContext(authz, query.clubId);
    const page = await this.groups.groupsWithTools(context, query);
    const resources = await this.authorization.groupResourcesOf(
      authz.context,
      page.items.map((g) => g.id),
    );
    return {
      items: page.items.flatMap((g) => {
        const resource = resources.get(g.id);
        return resource
          ? [
              {
                groupId: g.id,
                name: g.name,
                kind: g.kind,
                permissions: groupPermissions(authz.actor, resource),
                tools: g.tools,
              },
            ]
          : [];
      }),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId",
    summary: "A group with its owners (people the caller may not see are left out)",
    tags: ["groups"],
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupDetailSchema,
  })
  async getGroup(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupDetail> {
    const resource = resourceOf(authz, "group");
    const context = tenantContext(authz, resource.clubId, {
      viewerPrivileged: this.visibility.privilegedForGroup(authz.actor, resource),
    });
    const canManage =
      authz.actor.holds("group.update", resource) || authz.actor.ownsGroup(resource);
    const { group, ownerIds, capacity, deletable, waitingCount, profile } =
      await this.groups.getGroupWithOwners(context, resource.groupId, { manage: canManage });
    // Without the feature there is nothing to link to (the snapshot the guard has read).
    const finance = await this.entitlements.has(resource.clubId, "finance");
    const automations = await this.entitlements.has(resource.clubId, "automations");
    const owners = await this.presenter.present(
      authz,
      resource.clubId,
      await this.people.summaries(context, ownerIds),
      { group: resource },
    );
    return {
      ...toGroupResponse({ ...group, sport: profile.sport }),
      profile: toGroupProfile(profile),
      fieldValues: fieldValues(
        readableFields(
          profile.content.fields,
          "group",
          group.profileFields,
          canManage || authz.actor.holds("group.lead", resource),
        ),
      ),
      owners,
      canManage,
      canManageMembers: permits(authz.actor, "group.members.manage", resource),
      canManageOwners: permits(authz.actor, "group.owners.manage", resource),
      canManageWaitlist: permits(authz.actor, "group.waitlist.manage", resource),
      canReadSizes: permits(authz.actor, "group.sizes.read", resource),
      canReadDietary: permits(authz.actor, "group.dietary.read", resource),
      canReadFees: permits(authz.actor, "group.fees.read", resource),
      // The team cash desk (P3.8): whether the group has one, its page says.
      canReadCashDesk:
        !authz.actor.onBehalfOf &&
        (authz.actor.holds("group.cash_desk.read", resource) ||
          authz.actor.holds("group.cash_desk.manage", resource) ||
          authz.actor.holds("club.cash_desks.read", resource.clubId) ||
          authz.actor.holds("club.cash_desks.manage", resource.clubId)),
      canManageCashDesk:
        !authz.actor.onBehalfOf &&
        (authz.actor.holds("group.cash_desk.manage", resource) ||
          authz.actor.holds("club.cash_desks.manage", resource.clubId)),
      canReadBudget: finance && permits(authz.actor, "group.budget.read", resource),
      canManagePublicPage: permits(authz.actor, "group.public_page.manage", resource),
      canManageAutomations:
        automations && permits(authz.actor, "group.automations.manage", resource),
      canManageBudget: finance && permits(authz.actor, "group.budget.manage", resource),
      canManagePlayingTime:
        profile.tools.includes("playing_time") &&
        permits(authz.actor, "group.playing_time.manage", resource),
      canGiveBadges:
        profile.tools.includes("badges") && permits(authz.actor, "group.badges.award", resource),
      canSetJerseyNumbers: permits(authz.actor, "group.jersey_numbers.manage", resource),
      // Sections and collections (P3.20).
      canMove: group.kind !== "collection" && permits(authz.actor, "group.move", resource),
      canReadReachedMembers:
        (group.kind === "section" || group.kind === "collection") &&
        permits(authz.actor, "group.reached_members.read", resource),
      canReadMoneySummary:
        (group.kind === "section" || group.kind === "collection") &&
        permits(authz.actor, "group.money_summary.read", resource),
      waitingCount,
      ...(canManage && capacity
        ? {
            deletable,
            effectiveCapacity: capacity.capacity,
            occupied: capacity.occupied,
            waitlistVisiblePublicly: group.waitlistVisiblePublicly,
            offerReplyDays: group.offerReplyDays,
            waitlistAutoOffer: group.waitlistAutoOffer,
          }
        : {}),
    };
  }

  // --- Administration (P1.6b) -------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/groups",
    summary: "Create a group (club managers; owners of a group create child groups of it)",
    tags: ["groups"],
    access: { permission: "club.groups.create", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateGroupSchema },
    response: GroupSchema,
  })
  async createGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateGroupInput,
  ): Promise<GroupResponse> {
    const { clubId } = resourceOf(authz, "club");
    await this.requireParentOwned(authz, clubId, body.parentGroupId ?? null);
    return toGroupResponse(await this.groups.createGroup(tenantContext(authz, clubId), body));
  }

  @Endpoint({
    method: "PATCH",
    path: "groups/:groupId",
    summary: "Change a group: name, kind, details, admission, parent (no cycles)",
    tags: ["groups"],
    access: { permission: "group.update", resource: "group" },
    request: { params: GroupParamsSchema, body: UpdateGroupSchema },
    response: GroupSchema,
  })
  async updateGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateGroupInput,
  ): Promise<GroupResponse> {
    const resource = resourceOf(authz, "group");
    if (body.parentGroupId !== undefined) {
      await this.requireParentOwned(authz, resource.clubId, body.parentGroupId);
      // A new parent is a move (P3.20): also allowed from where it is now.
      const currentParent = resource.ancestorIds[0] ?? null;
      if (body.parentGroupId !== currentParent && !permits(authz.actor, "group.move", resource)) {
        throw new DomainError("group_not_managed");
      }
    }
    return toGroupResponse(
      await this.groups.updateGroup(tenantContext(authz, resource.clubId), resource.groupId, body),
    );
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/restore",
    summary: "Restore an archived group (club managers)",
    tags: ["groups"],
    access: { permission: "group.update", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupSchema,
    status: 200,
  })
  async restoreGroup(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupResponse> {
    const resource = resourceOf(authz, "group");
    // Restoring: club-wide holders of group.update only (club managers), not owners.
    if (!authz.actor.holds("group.update", resource.clubId)) throw new DomainError("not_allowed");
    return toGroupResponse(
      await this.groups.restoreGroup(tenantContext(authz, resource.clubId), resource.groupId),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId",
    summary: "Delete a group that was never used (otherwise archive it: group_in_use)",
    tags: ["groups"],
    access: { permission: "group.update", resource: "group" },
    request: { params: GroupParamsSchema },
    response: z.null(),
    status: 204,
  })
  async deleteGroup(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    const resource = resourceOf(authz, "group");
    await this.groups.deleteGroup(tenantContext(authz, resource.clubId), resource.groupId);
    return null;
  }

  // --- Sections and collections (P3.20, ADR 0069) -----------------------------------------

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/move",
    summary:
      "Move a group with everything below it under another group or to the top (at most five levels)",
    tags: ["groups"],
    access: { permission: "group.move", resource: "group" },
    request: { params: GroupParamsSchema, body: MoveGroupSchema },
    response: GroupSchema,
    status: 200,
  })
  async moveGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: MoveGroupInput,
  ): Promise<GroupResponse> {
    const resource = resourceOf(authz, "group");
    // Allowed where it is now (the policy) and where it goes.
    let parent = null;
    if (body.parentGroupId !== null) {
      [parent] = await this.authorization.groupRefs(authz, resource.clubId, [body.parentGroupId]);
      if (!parent) throw new DomainError("group_parent_invalid");
    }
    if (!canPlaceGroupUnder(authz.actor, resource.clubId, parent ?? null)) {
      throw new DomainError("group_not_managed");
    }
    return toGroupResponse(
      await this.groups.moveGroup(tenantContext(authz, resource.clubId), resource.groupId, body),
    );
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/tree",
    summary:
      "The groups below a group (a collection: its groups and those below them), by level and name",
    tags: ["groups"],
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema, query: PageQuerySchema },
    response: GroupTreeSchema,
  })
  async groupTree(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<GroupTree> {
    const resource = resourceOf(authz, "group");
    return this.groups.groupTree(tenantContext(authz, resource.clubId), resource.groupId, {
      cursor: query.cursor,
      limit: query.limit,
    });
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/collection",
    summary: "A collection's picks or rule and the groups they give (409 for other kinds)",
    tags: ["groups"],
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: CollectionSchema,
  })
  async getCollection(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<CollectionResponse> {
    const resource = resourceOf(authz, "group");
    return toCollectionResponse(
      await this.groups.collection(tenantContext(authz, resource.clubId), resource.groupId),
    );
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/collection",
    summary:
      "Set a collection's picked groups or rule (never both); with preview nothing is stored",
    tags: ["groups"],
    access: { permission: "group.update", resource: "group" },
    request: { params: GroupParamsSchema, body: PutCollectionSchema },
    response: CollectionSchema,
  })
  async putCollection(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutCollectionInput,
  ): Promise<CollectionResponse> {
    const resource = resourceOf(authz, "group");
    return toCollectionResponse(
      await this.groups.putCollection(
        tenantContext(authz, resource.clubId),
        resource.groupId,
        body,
      ),
    );
  }

  // --- Activity profile (P3.23, ADR 0073) ------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/profile",
    summary: "What the group is: words, kinds, details and tools, and where that comes from",
    tags: ["groups"],
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupProfileSchema,
  })
  async getProfile(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupProfile> {
    const resource = resourceOf(authz, "group");
    return toGroupProfile(
      await this.groups.profileOf(tenantContext(authz, resource.clubId), resource.groupId),
    );
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/profile",
    summary: "Choose the group's activity profile (null: as the group above it, or the club)",
    tags: ["groups"],
    access: { permission: "group.update", resource: "group" },
    request: { params: GroupParamsSchema, body: PutProfileChoiceSchema },
    response: GroupProfileSchema,
  })
  async putProfile(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutProfileChoiceInput,
  ): Promise<GroupProfile> {
    const resource = resourceOf(authz, "group");
    return toGroupProfile(
      await this.groups.setProfile(tenantContext(authz, resource.clubId), resource.groupId, body),
    );
  }

  // --- Owners and seasons (P1.10a) -----------------------------------------------------

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId/owners/:personId",
    summary: "End a group ownership (club managers; owners where the club allows co-owners)",
    tags: ["groups"],
    access: { permission: "group.owners.manage", resource: "group" },
    request: { params: GroupOwnerParamsSchema },
    response: z.null(),
    status: 204,
  })
  async removeOwner(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupOwnerParamsSchema>,
  ): Promise<null> {
    const resource = resourceOf(authz, "group");
    await this.groups.removeOwner(
      tenantContext(authz, resource.clubId),
      resource.groupId,
      params.personId,
      authz.actor.holds("group.owners.manage", resource.clubId) ? "club_manager" : "group_owner",
    );
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/seasons",
    summary: "The club's seasons, newest first",
    tags: ["groups"],
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: SeasonListSchema,
  })
  async listSeasons(@CurrentAuthorization() authz: RequestAuthorization): Promise<SeasonList> {
    const { clubId } = resourceOf(authz, "club");
    const items = await this.groups.listSeasons(tenantContext(authz, clubId));
    return { items: items.map(toSeasonResponse) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/seasons",
    summary: "Add a season (club managers, with a second factor)",
    tags: ["groups"],
    access: { permission: "club.settings.update", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateSeasonSchema },
    response: SeasonSchema,
    status: 201,
  })
  async createSeason(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateSeasonInput,
  ): Promise<SeasonResponse> {
    const { clubId } = resourceOf(authz, "club");
    return toSeasonResponse(await this.groups.createSeason(tenantContext(authz, clubId), body));
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/seasons",
    summary: "The group's places and notes per season (those who edit the group)",
    tags: ["groups"],
    access: { permission: "group.update", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupSeasonListSchema,
  })
  async groupSeasons(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<GroupSeasonList> {
    const resource = resourceOf(authz, "group");
    return {
      items: await this.groups.groupSeasons(
        tenantContext(authz, resource.clubId),
        resource.groupId,
      ),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/seasons/:seasonId",
    summary: "Set the group's places and notes for a season (idempotent)",
    tags: ["groups"],
    access: { permission: "group.update", resource: "group" },
    request: { params: GroupSeasonParamsSchema, body: PutGroupSeasonSchema },
    response: GroupSeasonSchema,
  })
  async putGroupSeason(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupSeasonParamsSchema>,
    @Body() body: PutGroupSeasonInput,
  ): Promise<GroupSeasonResponse> {
    const resource = resourceOf(authz, "group");
    const settings = { capacity: body.capacity, notes: body.notes ?? null };
    await this.groups.setGroupSeason(
      tenantContext(authz, resource.clubId),
      resource.groupId,
      params.seasonId,
      settings,
    );
    return { seasonId: params.seasonId, ...settings };
  }

  /**
   * Club managers place groups anywhere in the club; others only under a group
   * they own (or one of its children). Moving to the top level is for club
   * managers.
   */
  private async requireParentOwned(
    authz: RequestAuthorization,
    clubId: string,
    parentGroupId: string | null,
  ): Promise<void> {
    if (authz.actor.holds("club.groups.create", clubId)) return;
    if (parentGroupId === null) throw new DomainError("group_not_managed");
    const [parent] = await this.authorization.groupRefs(authz, clubId, [parentGroupId]);
    if (!parent) throw new DomainError("group_parent_invalid");
    if (!authz.actor.ownsGroup(parent)) throw new DomainError("group_not_managed");
  }
}
