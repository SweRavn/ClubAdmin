// SPDX-License-Identifier: AGPL-3.0-only
// A group's parts (P3.23, ADR 0073): read by those who read its members,
// divided by those who manage them.

import {
  GroupParamsSchema,
  type GroupParts,
  GroupPartsSchema,
  type PutGroupPartsInput,
  PutGroupPartsSchema,
} from "@laganda/shared";
import { Body, Controller } from "@nestjs/common";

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
import { GroupPartsService, type GroupPartsView } from "./group-parts.service.ts";

@Controller()
export class GroupPartsController {
  private readonly parts: GroupPartsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly visibility: PersonVisibility;

  constructor(
    parts: GroupPartsService,
    people: PeopleService,
    presenter: PersonPresenter,
    visibility: PersonVisibility,
  ) {
    this.parts = parts;
    this.people = people;
    this.presenter = presenter;
    this.visibility = visibility;
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/parts",
    summary: "The group's parts (patrols, voices, lines) and who is in them",
    tags: ["groups"],
    access: { permission: "group.members.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupPartsSchema,
    bulkRead: true,
  })
  async getParts(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupParts> {
    const group = resourceOf(authz, "group");
    return this.respond(authz, await this.parts.parts(this.context(authz), group.groupId));
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/parts",
    summary: "Divide the group: every part in order; members who are not mentioned stay",
    tags: ["groups"],
    access: { permission: "group.members.manage", resource: "group" },
    request: { params: GroupParamsSchema, body: PutGroupPartsSchema },
    response: GroupPartsSchema,
  })
  async putParts(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutGroupPartsInput,
  ): Promise<GroupParts> {
    const group = resourceOf(authz, "group");
    return this.respond(authz, await this.parts.put(this.context(authz), group.groupId, body));
  }

  private context(authz: RequestAuthorization) {
    const group = resourceOf(authz, "group");
    return tenantContext(authz, group.clubId, {
      viewerPrivileged: this.visibility.privilegedForGroup(authz.actor, group),
    });
  }

  /** Those the reader may not see are counted in their part and nothing more. */
  private async respond(authz: RequestAuthorization, view: GroupPartsView): Promise<GroupParts> {
    const group = resourceOf(authz, "group");
    const ids = [...view.parts.flatMap((p) => p.members), ...view.others].map((m) => m.personId);
    const people = await this.people.summaries(this.context(authz), ids);
    const shown = await this.presenter.present(authz, group.clubId, people, { group });
    /** In the order of the names, as the people were read. */
    const visible = (members: GroupPartsView["others"]) => {
      const byPerson = new Map(members.map((m) => [m.personId, m.membershipId]));
      return shown.flatMap((person) => {
        const membershipId = byPerson.get(person.id);
        return membershipId ? [{ membershipId, person }] : [];
      });
    };
    return {
      parts: view.parts.map((p) => ({
        id: p.id,
        name: p.name,
        members: visible(p.members),
        count: p.members.length,
      })),
      others: visible(view.others),
      canManage: permits(authz.actor, "group.members.manage", group),
    };
  }
}
