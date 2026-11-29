// SPDX-License-Identifier: AGPL-3.0-only
// Clothing sizes and jersey numbers (P2.11, ADR 0058): mine and my wards'
// sizes; a group's and the club's lists and CSV exports for leaders and the
// kit manager. People only through the person presenter (protected members
// counted, not named); sizes never in logs.
import {
  type ClothingSizes,
  ClothingSizesSchema,
  ClubParamsSchema,
  GroupParamsSchema,
  type MySizes,
  MySizesSchema,
  type PersonSummary,
  type SetClothingSizesInput,
  SetClothingSizesSchema,
  SizesExportQuerySchema,
  type SizesList,
  type SizesListQuery,
  SizesListQuerySchema,
  SizesListSchema,
  z,
} from "@clubadmin/shared";
import { Body, Controller, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { type KitListView, type SizesRow, SizesService } from "./sizes.service.ts";

const TAGS = ["sizes"];
const PersonParamsSchema = z.object({ personId: z.uuid() });
/** An export: at most this many people (a club's whole membership in one file). */
const EXPORT_MAX = 5000;

const toSizes = (s: SizesRow | null): ClothingSizes => ({
  top: s?.top ?? null,
  bottom: s?.bottom ?? null,
  shoe: s?.shoe ?? null,
  confirmedAt: s?.confirmedAt?.toISOString() ?? null,
});

/** A CSV cell: quoted when needed; text never read as a formula. */
function csvCell(value: string): string {
  const numeric = /^-?\d+(\.\d+)?$/.test(value);
  const safe = !numeric && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

@Controller()
export class SizesController {
  private readonly sizes: SizesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(sizes: SizesService, people: PeopleService, presenter: PersonPresenter) {
    this.sizes = sizes;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "GET",
    path: "me/sizes",
    summary: "My and my wards' clothing sizes, and whether the twice-yearly check is due",
    tags: TAGS,
    access: { authenticated: true },
    request: {},
    response: MySizesSchema,
  })
  async mySizes(@CurrentAuthorization() authz: RequestAuthorization): Promise<MySizes> {
    const view = await this.sizes.mySizes(authz.context);
    const shown = new Map(
      (
        await this.presenter.present(
          authz,
          null,
          await this.people.summaries(
            authz.context,
            view.items.map((i) => i.personId),
          ),
        )
      ).map((p) => [p.id, p]),
    );
    return {
      items: view.items.flatMap((i) => {
        const person = shown.get(i.personId);
        return person
          ? [{ person, sizes: toSizes(i.sizes), dueForCheck: i.dueForCheck, canEdit: true }]
          : [];
      }),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "me/sizes/:personId",
    summary: "Set my or my ward's clothing sizes (also confirms them)",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonParamsSchema, body: SetClothingSizesSchema },
    response: ClothingSizesSchema,
  })
  async setSizes(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonParamsSchema>,
    @Body() body: SetClothingSizesInput,
  ): Promise<ClothingSizes> {
    return toSizes(await this.sizes.setSizes(authz.context, params.personId, body));
  }

  @Endpoint({
    method: "POST",
    path: "me/sizes/:personId/confirm",
    summary: "The sizes are still right (the twice-yearly check)",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonParamsSchema },
    response: ClothingSizesSchema,
    status: 200,
  })
  async confirmSizes(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonParamsSchema>,
  ): Promise<ClothingSizes> {
    return toSizes(await this.sizes.confirmSizes(authz.context, params.personId));
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/sizes",
    summary: "The group's participants with their clothing sizes and jersey numbers",
    tags: TAGS,
    access: { permission: "group.sizes.read", resource: "group" },
    request: { params: GroupParamsSchema, query: SizesListQuerySchema },
    response: SizesListSchema,
  })
  async groupSizes(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SizesListQuery,
  ): Promise<SizesList> {
    const group = resourceOf(authz, "group");
    const view = await this.sizes.kitList(
      tenantContext(authz, group.clubId),
      { groupId: group.groupId, members: "group" },
      query,
    );
    return this.toList(authz, group.clubId, view, true);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/sizes",
    summary: "Every active member's clothing sizes (one group's with groupId), for ordering kit",
    tags: TAGS,
    access: { permission: "club.sizes.read", resource: "club" },
    request: { params: ClubParamsSchema, query: SizesListQuerySchema },
    response: SizesListSchema,
  })
  async clubSizes(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SizesListQuery,
  ): Promise<SizesList> {
    const club = resourceOf(authz, "club");
    const view = await this.sizes.kitList(
      tenantContext(authz, club.clubId),
      query.groupId
        ? { groupId: query.groupId, members: "club" }
        : { groupId: null, members: "club" },
      query,
    );
    return this.toList(authz, club.clubId, view, Boolean(query.groupId));
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/sizes/export",
    summary: "The group's sizes and jersey numbers as CSV",
    tags: TAGS,
    access: { permission: "group.sizes.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: z.string(),
    responseType: "text/csv",
  })
  async exportGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    const view = await this.sizes.kitList(
      context,
      { groupId: group.groupId, members: "group" },
      { limit: EXPORT_MAX },
    );
    await this.sizes.recordExport(context, { groupId: group.groupId });
    return this.csv(authz, group.clubId, view, true, reply, `sizes-${group.groupId}`);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/sizes/export",
    summary: "Every active member's sizes (one group's with groupId) as CSV",
    tags: TAGS,
    access: { permission: "club.sizes.read", resource: "club" },
    request: { params: ClubParamsSchema, query: SizesExportQuerySchema },
    response: z.string(),
    responseType: "text/csv",
  })
  async exportClub(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof SizesExportQuerySchema>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const club = resourceOf(authz, "club");
    const context = tenantContext(authz, club.clubId);
    const groupId = query.groupId ?? null;
    const view = await this.sizes.kitList(
      context,
      groupId ? { groupId, members: "club" } : { groupId: null, members: "club" },
      { limit: EXPORT_MAX },
    );
    await this.sizes.recordExport(context, { groupId });
    return this.csv(authz, club.clubId, view, Boolean(groupId), reply, `sizes-${club.clubId}`);
  }

  /** The people the caller may see, by ID (in the club). */
  private async shown(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly string[],
  ): Promise<Map<string, PersonSummary>> {
    if (ids.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), ids);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  private async toList(
    authz: RequestAuthorization,
    clubId: string,
    view: KitListView,
    withNumbers: boolean,
  ): Promise<SizesList> {
    const shown = await this.shown(
      authz,
      clubId,
      view.items.map((i) => i.personId),
    );
    const items = view.items.flatMap((i) => {
      const person = shown.get(i.personId);
      if (!person) return [];
      return [
        {
          person,
          sizes: toSizes(i.sizes),
          ...(withNumbers
            ? {
                jerseyNumber: i.jerseyNumber,
                ...(i.membershipId ? { membershipId: i.membershipId } : {}),
              }
            : {}),
        },
      ];
    });
    return { items, hiddenCount: view.items.length - items.length, nextCursor: view.nextCursor };
  }

  private async csv(
    authz: RequestAuthorization,
    clubId: string,
    view: KitListView,
    withNumbers: boolean,
    reply: FastifyReply,
    name: string,
  ): Promise<string> {
    const list = await this.toList(authz, clubId, view, withNumbers);
    const rows: string[][] = [
      ["name", ...(withNumbers ? ["jersey_number"] : []), "top", "bottom", "shoe", "confirmed"],
      ...list.items
        .map((i) => [
          i.person.displayName,
          ...(withNumbers
            ? [
                i.jerseyNumber === null || i.jerseyNumber === undefined
                  ? ""
                  : String(i.jerseyNumber),
              ]
            : []),
          i.sizes.top ?? "",
          i.sizes.bottom ?? "",
          i.sizes.shoe ?? "",
          i.sizes.confirmedAt?.slice(0, 10) ?? "",
        ])
        .sort((a, b) => a[0]!.localeCompare(b[0]!)),
    ];
    void reply.header("content-type", "text/csv; charset=utf-8");
    void reply.header("content-disposition", `attachment; filename="${name}.csv"`);
    void reply.header("cache-control", "no-store");
    return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }
}
