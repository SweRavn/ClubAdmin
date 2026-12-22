// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation (P3.22): the sport formats and formations of a club
// and its teams, and a match's record, events and players. The answers hold
// only the tools the caller may use; people only through the PersonPresenter
// (ADR 0022): a player the caller may not see is there without a name.

import {
  ActivityParamsSchema,
  ClubParamsSchema,
  type CreateMatchFormatInput,
  type CreateMatchFormationInput,
  CreateMatchFormationSchema,
  CreateMatchFormatSchema,
  GroupParamsSchema,
  type MatchDocumentation,
  MatchDocumentationSchema,
  type MatchFormat,
  type MatchFormation,
  MatchFormationSchema,
  type MatchFormatList,
  MatchFormatListSchema,
  MatchFormatSchema,
  type MatchFormatsQuery,
  MatchFormatsQuerySchema,
  type RecordMatchEventsInput,
  type RecordMatchEventsResult,
  RecordMatchEventsResultSchema,
  RecordMatchEventsSchema,
  type SetMatchInput,
  SetMatchSchema,
  type UpdateMatchFormatInput,
  type UpdateMatchFormationInput,
  UpdateMatchFormationSchema,
  UpdateMatchFormatSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  matchToolsOf,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { MatchesService, type ToolsByGroup } from "./matches.service.ts";

const TAGS = ["matches"];

const FormatParamsSchema = z.object({ clubId: z.uuid(), formatId: z.uuid() });
const FormationParamsSchema = z.object({ clubId: z.uuid(), formationId: z.uuid() });
const GroupFormationParamsSchema = z.object({ groupId: z.uuid(), formationId: z.uuid() });

/** The caller's tools in each of the activity's groups. */
const toolsByGroup = (authz: RequestAuthorization): ToolsByGroup =>
  new Map(
    resourceOf(authz, "activity").groups.map((g) => [g.groupId, matchToolsOf(authz.actor, g)]),
  );

@Controller()
export class MatchesController {
  private readonly matches: MatchesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(matches: MatchesService, people: PeopleService, presenter: PersonPresenter) {
    this.matches = matches;
    this.people = people;
    this.presenter = presenter;
  }

  // --- Formats and formations -----------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/match-formats",
    summary: "Sport formats with their formations: shipped ones, the club's and one's teams' own",
    tags: TAGS,
    access: { permission: "club.match_formats.read", resource: "club" },
    request: { params: ClubParamsSchema, query: MatchFormatsQuerySchema },
    response: MatchFormatListSchema,
  })
  async listFormats(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MatchFormatsQuery,
  ): Promise<MatchFormatList> {
    const { clubId } = resourceOf(authz, "club");
    const { actor } = authz;
    const all =
      actor.holds("club.match_formats.manage", clubId) ||
      actor.holds("group.playing_time.manage", clubId);
    const items = await this.matches.formats(tenantContext(authz, clubId), {
      groupIds: all ? null : actor.groupsHolding("group.playing_time.manage", clubId),
      archived: query.archived,
    });
    return { items };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/match-formats",
    summary: "Add a sport format of the club's own",
    tags: TAGS,
    access: { permission: "club.match_formats.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateMatchFormatSchema },
    response: MatchFormatSchema,
  })
  createFormat(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateMatchFormatInput,
  ): Promise<MatchFormat> {
    const { clubId } = resourceOf(authz, "club");
    return this.matches.createFormat(tenantContext(authz, clubId), body);
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/match-formats/:formatId",
    summary: "Change or archive a sport format; matches keep their copy",
    tags: TAGS,
    access: { permission: "club.match_formats.manage", resource: "club" },
    request: { params: FormatParamsSchema, body: UpdateMatchFormatSchema },
    response: MatchFormatSchema,
  })
  updateFormat(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof FormatParamsSchema>,
    @Body() body: UpdateMatchFormatInput,
  ): Promise<MatchFormat> {
    const { clubId } = resourceOf(authz, "club");
    return this.matches.updateFormat(tenantContext(authz, clubId), params.formatId, body);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/match-formations",
    summary: "Add a formation that every team of the club can choose",
    tags: TAGS,
    access: { permission: "club.match_formats.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateMatchFormationSchema },
    response: MatchFormationSchema,
  })
  createClubFormation(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateMatchFormationInput,
  ): Promise<MatchFormation> {
    const { clubId } = resourceOf(authz, "club");
    return this.matches.createFormation(tenantContext(authz, clubId), null, body);
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/match-formations/:formationId",
    summary: "Change or archive one of the club's formations",
    tags: TAGS,
    access: { permission: "club.match_formats.manage", resource: "club" },
    request: { params: FormationParamsSchema, body: UpdateMatchFormationSchema },
    response: MatchFormationSchema,
  })
  updateClubFormation(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof FormationParamsSchema>,
    @Body() body: UpdateMatchFormationInput,
  ): Promise<MatchFormation> {
    const { clubId } = resourceOf(authz, "club");
    return this.matches.updateFormation(
      tenantContext(authz, clubId),
      null,
      params.formationId,
      body,
    );
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/match-formations",
    summary: "Add a formation of the team's own",
    tags: TAGS,
    access: { permission: "group.playing_time.manage", resource: "group" },
    request: { params: GroupParamsSchema, body: CreateMatchFormationSchema },
    response: MatchFormationSchema,
  })
  createGroupFormation(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateMatchFormationInput,
  ): Promise<MatchFormation> {
    const group = resourceOf(authz, "group");
    return this.matches.createFormation(tenantContext(authz, group.clubId), group.groupId, body);
  }

  @Endpoint({
    method: "PATCH",
    path: "groups/:groupId/match-formations/:formationId",
    summary: "Change or archive one of the team's formations",
    tags: TAGS,
    access: { permission: "group.playing_time.manage", resource: "group" },
    request: { params: GroupFormationParamsSchema, body: UpdateMatchFormationSchema },
    response: MatchFormationSchema,
  })
  updateGroupFormation(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupFormationParamsSchema>,
    @Body() body: UpdateMatchFormationInput,
  ): Promise<MatchFormation> {
    const group = resourceOf(authz, "group");
    return this.matches.updateFormation(
      tenantContext(authz, group.clubId),
      group.groupId,
      params.formationId,
      body,
    );
  }

  // --- The match --------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/match",
    summary: "A match's documentation: its format, events and players, for the caller's tools",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: ActivityParamsSchema },
    response: MatchDocumentationSchema,
  })
  getMatch(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
  ): Promise<MatchDocumentation> {
    return this.toMatch(authz, params.activityId);
  }

  @Endpoint({
    method: "PUT",
    path: "activities/:activityId/match",
    summary: "Choose the match's format and formation, until it starts",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: ActivityParamsSchema, body: SetMatchSchema },
    response: MatchDocumentationSchema,
  })
  async setMatch(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
    @Body() body: SetMatchInput,
  ): Promise<MatchDocumentation> {
    const { clubId } = resourceOf(authz, "activity");
    await this.matches.setMatch(
      tenantContext(authz, clubId),
      params.activityId,
      toolsByGroup(authz),
      body,
    );
    return this.toMatch(authz, params.activityId);
  }

  @Endpoint({
    method: "POST",
    path: "activities/:activityId/match/events",
    summary: "Record a device's events (sent again: known; what cannot be used: refused with why)",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: ActivityParamsSchema, body: RecordMatchEventsSchema },
    response: RecordMatchEventsResultSchema,
    status: 200,
  })
  recordEvents(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
    @Body() body: RecordMatchEventsInput,
  ): Promise<RecordMatchEventsResult> {
    const { clubId } = resourceOf(authz, "activity");
    return this.matches.recordEvents(
      tenantContext(authz, clubId),
      params.activityId,
      toolsByGroup(authz),
      body,
    );
  }

  private async toMatch(
    authz: RequestAuthorization,
    activityId: string,
  ): Promise<MatchDocumentation> {
    const { clubId } = resourceOf(authz, "activity");
    const context = tenantContext(authz, clubId);
    const view = await this.matches.match(context, activityId, toolsByGroup(authz));
    const rows =
      view.players.length === 0
        ? []
        : await this.people.summaries(
            context,
            view.players.map((p) => p.personId),
          );
    const shown = new Map(
      (await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]),
    );
    return {
      activityId,
      groupId: view.groupId,
      tools: view.tools,
      record: view.record && {
        format: view.record.format,
        formation: view.record.formation,
        status: view.record.status,
        startedAt: view.record.startedAt?.toISOString() ?? null,
        finishedAt: view.record.finishedAt?.toISOString() ?? null,
      },
      events: view.events.map((e) => ({
        ...e,
        occurredAt: e.occurredAt.toISOString(),
        madeAt: e.madeAt.toISOString(),
      })),
      players: view.players.map((p) => ({ ...p, person: shown.get(p.personId) ?? null })),
      previous: view.previous,
      serverTime: view.serverTime.toISOString(),
    };
  }
}
