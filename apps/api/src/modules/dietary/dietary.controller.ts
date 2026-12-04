// SPDX-License-Identifier: AGPL-3.0-only
// Dietary choices and allergies (P3.4, ADR 0062): mine and my wards' needs;
// a group's list for its leaders and a food-serving event's for its
// organisers, with the counts and an MFA-gated, audited CSV export. People
// only through the person presenter (protected people counted, not named);
// the needs never in logs.
import { enumKey, negotiateLocale, translate } from "@clubadmin/i18n";
import {
  type DietaryList,
  type DietaryListQuery,
  DietaryListQuerySchema,
  DietaryListSchema,
  type DietaryNeeds,
  DietaryNeedsSchema,
  EventParamsSchema,
  GroupParamsSchema,
  type MyDietary,
  MyDietarySchema,
  type PersonSummary,
  type SetDietaryNeedsInput,
  SetDietaryNeedsSchema,
  z,
} from "@clubadmin/shared";
import { Body, Controller, Param, Query, Req, Res } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import { type DietaryListView, DietaryService, type DietaryView } from "./dietary.service.ts";

const TAGS = ["dietary"];
const PersonParamsSchema = z.object({ personId: z.uuid() });

const toNeeds = (n: DietaryView): DietaryNeeds => ({
  choices: n.choices,
  severe: n.severe,
  note: n.note,
  consentedAt: n.consentedAt.toISOString(),
  updatedAt: n.updatedAt.toISOString(),
});

/** A CSV cell: quoted when needed; text never read as a formula. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

@Controller()
export class DietaryController {
  private readonly dietary: DietaryService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(dietary: DietaryService, people: PeopleService, presenter: PersonPresenter) {
    this.dietary = dietary;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "GET",
    path: "me/dietary",
    summary: "My and my wards' dietary needs and allergies",
    tags: TAGS,
    access: { authenticated: true },
    request: {},
    response: MyDietarySchema,
  })
  async mine(@CurrentAuthorization() authz: RequestAuthorization): Promise<MyDietary> {
    const view = await this.dietary.mine(authz.context);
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
          ? [
              {
                person,
                needs: i.needs ? toNeeds(i.needs) : null,
                canEdit: i.canEdit,
                canWithdraw: i.canWithdraw,
              },
            ]
          : [];
      }),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "me/dietary/:personId",
    summary: "Set my or my ward's dietary needs, with the explicit consent",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonParamsSchema, body: SetDietaryNeedsSchema },
    response: DietaryNeedsSchema,
  })
  async set(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonParamsSchema>,
    @Body() body: SetDietaryNeedsInput,
  ): Promise<DietaryNeeds> {
    return toNeeds(await this.dietary.set(authz.context, params.personId, body));
  }

  @Endpoint({
    method: "DELETE",
    path: "me/dietary/:personId",
    summary: "Withdraw the consent: my or my ward's dietary needs are deleted",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonParamsSchema },
    response: z.null(),
    status: 204,
  })
  async withdraw(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonParamsSchema>,
  ): Promise<null> {
    await this.dietary.withdraw(authz.context, params.personId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/dietary",
    summary: "The group's participants' dietary needs and the counts per choice",
    tags: TAGS,
    access: { permission: "group.dietary.read", resource: "group" },
    request: { params: GroupParamsSchema, query: DietaryListQuerySchema },
    response: DietaryListSchema,
  })
  async group(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: DietaryListQuery,
  ): Promise<DietaryList> {
    const group = resourceOf(authz, "group");
    const view = await this.dietary.groupList(tenantContext(authz, group.clubId), group.groupId);
    return this.toList(authz, group.clubId, view, query);
  }

  @RequireMfa()
  @Endpoint({
    method: "GET",
    path: "groups/:groupId/dietary/export",
    summary: "The group's dietary needs as CSV (MFA, audited)",
    tags: TAGS,
    access: { permission: "group.dietary.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: z.string(),
    responseType: "text/csv",
  })
  async exportGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    const view = await this.dietary.groupList(context, group.groupId);
    await this.dietary.recordExport(context, {
      resourceType: "group",
      resourceId: group.groupId,
    });
    return this.csv(authz, group.clubId, view, request, reply, `dietary-${group.groupId}`);
  }

  @Endpoint({
    method: "GET",
    path: "events/:eventId/dietary",
    summary: "A food-serving event's participants' dietary needs and the counts (organisers)",
    tags: TAGS,
    access: { permission: "event.manage", resource: "event" },
    request: { params: EventParamsSchema, query: DietaryListQuerySchema },
    response: DietaryListSchema,
  })
  async event(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof EventParamsSchema>,
    @Query() query: DietaryListQuery,
  ): Promise<DietaryList> {
    const event = resourceOf(authz, "event");
    const view = await this.dietary.eventList(tenantContext(authz, event.clubId), params.eventId);
    return this.toList(authz, event.clubId, view, query);
  }

  @RequireMfa()
  @Endpoint({
    method: "GET",
    path: "events/:eventId/dietary/export",
    summary: "A food-serving event's kitchen list as CSV (organisers, MFA, audited)",
    tags: TAGS,
    access: { permission: "event.manage", resource: "event" },
    request: { params: EventParamsSchema },
    response: z.string(),
    responseType: "text/csv",
  })
  async exportEvent(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof EventParamsSchema>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const event = resourceOf(authz, "event");
    const context = tenantContext(authz, event.clubId);
    const view = await this.dietary.eventList(context, params.eventId);
    await this.dietary.recordExport(context, {
      resourceType: "event",
      resourceId: params.eventId,
    });
    return this.csv(authz, event.clubId, view, request, reply, `dietary-${params.eventId}`);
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
    view: DietaryListView,
    query: DietaryListQuery,
  ): Promise<DietaryList> {
    const after = query.cursor
      ? view.entries.filter((e) => e.personId > query.cursor!)
      : view.entries;
    const page = after.slice(0, query.limit);
    const shown = await this.shown(
      authz,
      clubId,
      page.map((e) => e.personId),
    );
    const items = page.flatMap((e) => {
      const person = shown.get(e.personId);
      return person ? [{ person, needs: toNeeds(e.needs) }] : [];
    });
    return {
      items,
      counts: view.counts,
      participants: view.participants,
      withNeeds: view.entries.length,
      hiddenCount: page.length - items.length,
      nextCursor: after.length > query.limit ? page.at(-1)!.personId : null,
    };
  }

  private async csv(
    authz: RequestAuthorization,
    clubId: string,
    view: DietaryListView,
    request: FastifyRequest,
    reply: FastifyReply,
    name: string,
  ): Promise<string> {
    const locale = negotiateLocale(request.headers["accept-language"]);
    const label = (choice: string) => translate(locale, enumKey("dietary.choices", choice));
    const shown = await this.shown(
      authz,
      clubId,
      view.entries.map((e) => e.personId),
    );
    const rows: string[][] = [];
    let hasProtected = false;
    for (const entry of view.entries) {
      const person = shown.get(entry.personId);
      if (!person) continue;
      hasProtected ||= person.protected;
      rows.push([
        person.displayName,
        entry.needs.choices.map(label).join("; "),
        entry.needs.severe.map(label).join("; "),
        entry.needs.note ?? "",
      ]);
    }
    rows.sort((a, b) => a[0]!.localeCompare(b[0]!, locale));
    const header = (["name", "choices", "severe", "note"] as const).map((k) =>
      translate(locale, `dietary.csv.${k}`),
    );
    const lines = [header, ...rows];
    if (hasProtected) lines.unshift(["# contains protected persons: do not share"]);
    void reply.header("content-type", "text/csv; charset=utf-8");
    void reply.header("content-disposition", `attachment; filename="${name}.csv"`);
    void reply.header("cache-control", "no-store");
    return lines.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }
}
