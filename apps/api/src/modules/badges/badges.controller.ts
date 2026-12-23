// SPDX-License-Identifier: AGPL-3.0-only
// The club's badges, a group's and a person's (P3.23 part C, ADR 0073).

import {
  type Badge,
  BadgeAwardParamsSchema,
  type BadgeList,
  BadgeListSchema,
  BadgeSchema,
  ClubBadgeParamsSchema,
  ClubParamsSchema,
  ClubQuerySchema,
  type CreateBadgeInput,
  CreateBadgeSchema,
  type GiveBadgeInput,
  GiveBadgeSchema,
  type GroupBadges,
  GroupBadgesSchema,
  GroupParamsSchema,
  type PersonBadges,
  PersonBadgesSchema,
  PersonParamsSchema,
  type UpdateBadgeInput,
  UpdateBadgeSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  permits,
  PersonPresenter,
  PersonVisibility,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { BadgesService, type GroupBadgesView } from "./badges.service.ts";

const TAGS = ["badges"];

@Controller()
export class BadgesController {
  private readonly badges: BadgesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly visibility: PersonVisibility;

  constructor(
    badges: BadgesService,
    people: PeopleService,
    presenter: PersonPresenter,
    visibility: PersonVisibility,
  ) {
    this.badges = badges;
    this.people = people;
    this.presenter = presenter;
    this.visibility = visibility;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/badges",
    summary: "The club's badges by name; those who manage them see the archived ones too",
    tags: TAGS,
    access: { permission: "club.activity_profiles.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: BadgeListSchema,
  })
  async list(@CurrentAuthorization() authz: RequestAuthorization): Promise<BadgeList> {
    const club = resourceOf(authz, "club");
    const canManage = permits(authz.actor, "club.activity_profiles.manage", club);
    return {
      items: await this.badges.list(tenantContext(authz, club.clubId), { archived: canManage }),
      canManage,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/badges",
    summary: "Add a badge to the club's list",
    tags: TAGS,
    access: { permission: "club.activity_profiles.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateBadgeSchema },
    response: BadgeSchema,
    status: 201,
  })
  create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateBadgeInput,
  ): Promise<Badge> {
    return this.badges.create(tenantContext(authz, resourceOf(authz, "club").clubId), body);
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/badges/:badgeId",
    summary: "Change a badge, or take it out of the list (those who have it keep it)",
    tags: TAGS,
    access: { permission: "club.activity_profiles.manage", resource: "club" },
    request: { params: ClubBadgeParamsSchema, body: UpdateBadgeSchema },
    response: BadgeSchema,
  })
  update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubBadgeParamsSchema>,
    @Body() body: UpdateBadgeInput,
  ): Promise<Badge> {
    return this.badges.update(
      tenantContext(authz, resourceOf(authz, "club").clubId),
      params.badgeId,
      body,
    );
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/badge-awards",
    summary: "Who in the group has which badges, for those who give them",
    tags: TAGS,
    access: { permission: "group.badges.award", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupBadgesSchema,
    bulkRead: true,
  })
  async group(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupBadges> {
    const group = resourceOf(authz, "group");
    return this.respond(authz, await this.badges.group(this.context(authz), group.groupId));
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/badge-awards",
    summary: "Give a badge to several members at once; those who have it keep theirs",
    tags: TAGS,
    access: { permission: "group.badges.award", resource: "group" },
    request: { params: GroupParamsSchema, body: GiveBadgeSchema },
    response: GroupBadgesSchema,
  })
  async give(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: GiveBadgeInput,
  ): Promise<GroupBadges> {
    const group = resourceOf(authz, "group");
    return this.respond(authz, await this.badges.give(this.context(authz), group.groupId, body));
  }

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId/badge-awards/:awardId",
    summary: "Take back a badge that was given by mistake",
    tags: TAGS,
    access: { permission: "group.badges.award", resource: "group" },
    request: { params: BadgeAwardParamsSchema },
    response: z.null(),
    status: 204,
  })
  async takeBack(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof BadgeAwardParamsSchema>,
  ): Promise<null> {
    const group = resourceOf(authz, "group");
    await this.badges.takeBack(this.context(authz), group.groupId, params.awardId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "people/:personId/badges",
    summary: "A person's badges in a club: for them, their guardians and their groups' leaders",
    tags: TAGS,
    access: { permission: "person.badges.read", resource: "person" },
    request: { params: PersonParamsSchema, query: ClubQuerySchema },
    response: PersonBadgesSchema,
  })
  async person(@CurrentAuthorization() authz: RequestAuthorization): Promise<PersonBadges> {
    const { personId, clubId } = resourceOf(authz, "person");
    const rows = await this.badges.person(tenantContext(authz, clubId!), personId);
    return { items: rows.map(({ id, badge, awardedOn }) => ({ id, badge, awardedOn })) };
  }

  private context(authz: RequestAuthorization) {
    const group = resourceOf(authz, "group");
    return tenantContext(authz, group.clubId, {
      viewerPrivileged: this.visibility.privilegedForGroup(authz.actor, group),
    });
  }

  private async respond(authz: RequestAuthorization, view: GroupBadgesView): Promise<GroupBadges> {
    const group = resourceOf(authz, "group");
    const people = await this.people.summaries(this.context(authz), view.personIds);
    const shown = await this.presenter.present(authz, group.clubId, people, { group });
    return {
      badges: view.badges,
      people: shown.map((person) => ({
        person,
        awards: view.awards
          .filter((a) => a.personId === person.id)
          .map(({ id, badge, awardedOn }) => ({ id, badgeId: badge.id, awardedOn })),
      })),
      hidden: view.personIds.length - shown.length,
      offered: view.offered,
    };
  }
}
