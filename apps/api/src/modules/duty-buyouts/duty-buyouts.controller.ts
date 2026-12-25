// SPDX-License-Identifier: AGPL-3.0-only
// Buying out volunteer duties (P3.9): the family's "Köp loss" and the
// planners' list and marking by hand. Players through the PersonPresenter
// (ADR 0022).

import {
  ClubParamsSchema,
  type CreateDutyBuyoutInput,
  CreateDutyBuyoutSchema,
  type DutyBuyout,
  type DutyBuyoutPage,
  DutyBuyoutPageSchema,
  DutyBuyoutParamsSchema,
  type DutyBuyoutQuery,
  DutyBuyoutQuerySchema,
  DutyBuyoutSchema,
  GroupDutyShiftParamsSchema,
  type MarkDutyBuyoutInput,
  MarkDutyBuyoutSchema,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { type BuyoutRow, toBuyoutSummary } from "../duties/index.ts";
import { EntitlementsService, RequiresEntitlement } from "../entitlements/index.ts";
import { PeopleService } from "../people/index.ts";
import { DutyBuyoutsService } from "./duty-buyouts.service.ts";

const TAGS = ["duties"];

@Controller()
export class DutyBuyoutsController {
  private readonly buyouts: DutyBuyoutsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly entitlements: EntitlementsService;

  constructor(
    buyouts: DutyBuyoutsService,
    people: PeopleService,
    presenter: PersonPresenter,
    entitlements: EntitlementsService,
  ) {
    this.entitlements = entitlements;
    this.buyouts = buyouts;
    this.people = people;
    this.presenter = presenter;
  }

  /** The caller and the children they may act for. */
  private family(authz: RequestAuthorization): Set<string> {
    const { actor } = authz;
    return new Set([
      actor.personId,
      ...(actor.onBehalfOf
        ? []
        : actor.relationships.wards
            .filter((w) => w.rights.includes("act_on_behalf"))
            .map((w) => w.personId)),
    ]);
  }

  private async present(
    authz: RequestAuthorization,
    clubId: string,
    rows: readonly BuyoutRow[],
  ): Promise<DutyBuyout[]> {
    if (rows.length === 0) return [];
    const people = await this.people.summaries(tenantContext(authz, clubId), [
      ...new Set(rows.map((r) => r.countsForPersonId)),
    ]);
    const shown = new Map(
      (await this.presenter.present(authz, clubId, people)).map((p) => [p.id, p]),
    );
    return rows.map((r) => ({
      ...toBuyoutSummary(r),
      player: shown.get(r.countsForPersonId) ?? null,
    }));
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/duty-buyouts",
    summary: "Buy out shares of a player's quota or a planned shift: opens a payment request",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: ClubParamsSchema, body: CreateDutyBuyoutSchema },
    response: DutyBuyoutSchema,
    status: 201,
  })
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: CreateDutyBuyoutInput,
  ): Promise<DutyBuyout> {
    // No resource to authorize on (a parent buys for a child), so checked here.
    await this.entitlements.enforce({
      clubId: params.clubId,
      method: "POST",
      feature: "payments",
      clubAccess: "default",
    });
    const row = await this.buyouts.buyOut(
      tenantContext(authz, params.clubId),
      this.family(authz),
      body,
    );
    return (await this.present(authz, params.clubId, [row]))[0]!;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/duty-buyouts/:buyoutId/cancellation",
    summary: "Cancels an open buy-out and its request: the family or the group's planners",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: DutyBuyoutParamsSchema },
    response: DutyBuyoutSchema,
    status: 200,
  })
  async cancel(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; buyoutId: string },
  ): Promise<DutyBuyout> {
    const { actor } = authz;
    const family = this.family(authz);
    const row = await this.buyouts.cancel(
      tenantContext(authz, params.clubId),
      params.buyoutId,
      (b) =>
        family.has(b.countsForPersonId) ||
        (!actor.onBehalfOf &&
          (actor.holds("group.duties.manage", { clubId: b.clubId, groupId: b.groupId }) ||
            actor.holds("club.duties.manage", b.clubId))),
    );
    return (await this.present(authz, params.clubId, [row]))[0]!;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/groups/:groupId/duty-buyouts",
    summary: "A group's buy-outs in a season, newest first",
    tags: TAGS,
    access: { permission: "group.duties.manage", resource: "group" },
    request: { params: GroupDutyShiftParamsSchema, query: DutyBuyoutQuerySchema },
    response: DutyBuyoutPageSchema,
  })
  @RequiresEntitlement("payments")
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; groupId: string },
    @Query() query: DutyBuyoutQuery,
  ): Promise<DutyBuyoutPage> {
    const page = await this.buyouts.page(
      tenantContext(authz, params.clubId),
      params.groupId,
      query,
    );
    return {
      items: await this.present(authz, params.clubId, page.items),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/groups/:groupId/duty-buyouts",
    summary: "Marks shares or a planned shift bought out, paid in cash or to the bank",
    tags: TAGS,
    access: { permission: "group.duties.manage", resource: "group" },
    request: { params: GroupDutyShiftParamsSchema, body: MarkDutyBuyoutSchema },
    response: DutyBuyoutSchema,
    status: 201,
  })
  @RequiresEntitlement("payments")
  async mark(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; groupId: string },
    @Body() body: MarkDutyBuyoutInput,
  ): Promise<DutyBuyout> {
    const row = await this.buyouts.mark(tenantContext(authz, params.clubId), params.groupId, body);
    return (await this.present(authz, params.clubId, [row]))[0]!;
  }
}
