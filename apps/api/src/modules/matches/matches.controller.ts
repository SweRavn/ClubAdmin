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
  type GroupMatchFormats,
  GroupMatchFormatsSchema,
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
  type MatchNote,
  type MatchNoteAudio,
  MatchNoteAudioSchema,
  type MatchNoteList,
  MatchNoteListSchema,
  MatchNoteParamsSchema,
  type MatchRuleNote,
  MatchRuleNoteSchema,
  MatchRulesParamsSchema,
  type PersonSummary,
  type PlayingTimeQuery,
  PlayingTimeQuerySchema,
  type PlayingTimeSummary,
  PlayingTimeSummarySchema,
  type PutMatchNoteInput,
  type PutMatchNoteResult,
  PutMatchNoteResultSchema,
  PutMatchNoteSchema,
  type PutMatchRuleNoteInput,
  PutMatchRuleNoteSchema,
  type RecordMatchEventsInput,
  type RecordMatchEventsResult,
  RecordMatchEventsResultSchema,
  RecordMatchEventsSchema,
  type SetGroupMatchFormatsInput,
  SetGroupMatchFormatsSchema,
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
  permits,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { MatchNotesService, type NoteView } from "./match-notes.service.ts";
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
  private readonly matchNotes: MatchNotesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    matches: MatchesService,
    matchNotes: MatchNotesService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.matches = matches;
    this.matchNotes = matchNotes;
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

  // --- The forms a team plays, and the club's notes on the rules (P3.24) ---------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/match-formats",
    summary: "The forms of its sport the group plays, with the club's notes on their rules",
    tags: TAGS,
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupMatchFormatsSchema,
  })
  async groupFormats(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<GroupMatchFormats> {
    const group = resourceOf(authz, "group");
    return {
      ...(await this.matches.groupFormats(tenantContext(authz, group.clubId), group.groupId)),
      canManage: permits(authz.actor, "group.match_formats.choose", group),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/match-formats",
    summary: "Choose the forms the group plays, or (none) those of the group above it",
    tags: TAGS,
    access: { permission: "group.match_formats.choose", resource: "group" },
    request: { params: GroupParamsSchema, body: SetGroupMatchFormatsSchema },
    response: GroupMatchFormatsSchema,
  })
  async setGroupFormats(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: SetGroupMatchFormatsInput,
  ): Promise<GroupMatchFormats> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    return {
      ...(await this.matches.setGroupFormats(context, group.groupId, body)),
      canManage: true,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/match-formats/:format/rules",
    summary: "The club's own notes on a form's rules",
    tags: TAGS,
    access: { permission: "club.activity_profiles.read", resource: "club" },
    request: { params: MatchRulesParamsSchema },
    response: MatchRuleNoteSchema,
  })
  async ruleNote(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchRulesParamsSchema>,
  ): Promise<MatchRuleNote> {
    const club = resourceOf(authz, "club");
    return {
      note: await this.matches.ruleNote(tenantContext(authz, club.clubId), params.format),
      canManage: permits(authz.actor, "club.match_formats.manage", club),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/match-formats/:format/rules",
    summary: "Write the club's own notes on a form's rules, or take them away",
    tags: TAGS,
    access: { permission: "club.match_formats.manage", resource: "club" },
    request: { params: MatchRulesParamsSchema, body: PutMatchRuleNoteSchema },
    response: MatchRuleNoteSchema,
  })
  async setRuleNote(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchRulesParamsSchema>,
    @Body() body: PutMatchRuleNoteInput,
  ): Promise<MatchRuleNote> {
    const { clubId } = resourceOf(authz, "club");
    const context = tenantContext(authz, clubId);
    return { note: await this.matches.setRuleNote(context, params.format, body), canManage: true };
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

  // --- Notes ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/match/notes",
    summary: "The caller's notes at a match and those shared with the team's coaches",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: ActivityParamsSchema },
    response: MatchNoteListSchema,
  })
  async listNotes(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
  ): Promise<MatchNoteList> {
    const { clubId } = resourceOf(authz, "activity");
    const notes = await this.matchNotes.notes(
      tenantContext(authz, clubId),
      params.activityId,
      toolsByGroup(authz),
    );
    return { items: await this.toNotes(authz, notes) };
  }

  @Endpoint({
    method: "PUT",
    path: "activities/:activityId/match/notes/:noteId",
    summary: "Make or change one's own note; with a recording, where to upload it",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: MatchNoteParamsSchema, body: PutMatchNoteSchema },
    response: PutMatchNoteResultSchema,
  })
  async putNote(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchNoteParamsSchema>,
    @Body() body: PutMatchNoteInput,
  ): Promise<PutMatchNoteResult> {
    const { clubId } = resourceOf(authz, "activity");
    const { note, upload } = await this.matchNotes.put(
      tenantContext(authz, clubId),
      params.activityId,
      toolsByGroup(authz),
      params.noteId,
      body,
    );
    const [shown] = await this.toNotes(authz, [note]);
    return { note: shown!, upload };
  }

  @Endpoint({
    method: "POST",
    path: "activities/:activityId/match/notes/:noteId/uploaded",
    summary: "The note's recording is uploaded; it is scanned before it can be heard",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: MatchNoteParamsSchema },
    response: z.null(),
    status: 204,
  })
  async noteUploaded(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchNoteParamsSchema>,
  ): Promise<null> {
    const { clubId } = resourceOf(authz, "activity");
    await this.matchNotes.uploaded(
      tenantContext(authz, clubId),
      params.activityId,
      toolsByGroup(authz),
      params.noteId,
    );
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/match/notes/:noteId/audio",
    summary: "A link to a note's recording that lasts a few minutes",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: MatchNoteParamsSchema },
    response: MatchNoteAudioSchema,
  })
  async noteAudio(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchNoteParamsSchema>,
  ): Promise<MatchNoteAudio> {
    const { clubId } = resourceOf(authz, "activity");
    const { url, expiresAt } = await this.matchNotes.listen(
      tenantContext(authz, clubId),
      params.activityId,
      toolsByGroup(authz),
      params.noteId,
    );
    return { url, expiresAt: expiresAt.toISOString() };
  }

  @Endpoint({
    method: "DELETE",
    path: "activities/:activityId/match/notes/:noteId",
    summary: "Delete one's own note and its recording",
    tags: TAGS,
    access: { permission: "activity.match.use", resource: "activity" },
    request: { params: MatchNoteParamsSchema },
    response: z.null(),
    status: 204,
  })
  async deleteNote(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchNoteParamsSchema>,
  ): Promise<null> {
    const { clubId } = resourceOf(authz, "activity");
    await this.matchNotes.remove(
      tenantContext(authz, clubId),
      params.activityId,
      toolsByGroup(authz),
      params.noteId,
    );
    return null;
  }

  /** Whose note it is only for others' notes: one's own need no name. */
  private async toNotes(
    authz: RequestAuthorization,
    notes: readonly NoteView[],
  ): Promise<MatchNote[]> {
    const { clubId } = resourceOf(authz, "activity");
    const shown = await this.present(
      authz,
      clubId,
      notes.filter((n) => !n.mine).map((n) => n.authorPersonId),
    );
    return notes.map((n) => ({
      id: n.id,
      mine: n.mine,
      author: n.mine ? null : (shown.get(n.authorPersonId) ?? null),
      shared: n.shared,
      text: n.text,
      occurredAt: n.occurredAt.toISOString(),
      audio: n.audio && { status: n.audio.status, seconds: n.audio.seconds },
    }));
  }

  // --- The season -------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/playing-time",
    summary: "A team's playing time over a season, least played first",
    tags: TAGS,
    access: { permission: "group.playing_time.manage", resource: "group" },
    request: { params: GroupParamsSchema, query: PlayingTimeQuerySchema },
    response: PlayingTimeSummarySchema,
  })
  async playingTime(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PlayingTimeQuery,
  ): Promise<PlayingTimeSummary> {
    const { clubId, groupId } = resourceOf(authz, "group");
    const view = await this.matches.playingTimeOf(tenantContext(authz, clubId), groupId, query);
    const shown = await this.present(
      authz,
      clubId,
      view.items.map((i) => i.personId),
    );
    return {
      ...view,
      items: view.items.map((i) => ({ ...i, person: shown.get(i.personId) ?? null })),
    };
  }

  /** The people the caller may see, by ID. */
  private async present(
    authz: RequestAuthorization,
    clubId: string,
    personIds: readonly string[],
  ): Promise<Map<string, PersonSummary>> {
    const ids = [...new Set(personIds)];
    const rows =
      ids.length === 0 ? [] : await this.people.summaries(tenantContext(authz, clubId), ids);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  private async toMatch(
    authz: RequestAuthorization,
    activityId: string,
  ): Promise<MatchDocumentation> {
    const { clubId } = resourceOf(authz, "activity");
    const context = tenantContext(authz, clubId);
    const view = await this.matches.match(context, activityId, toolsByGroup(authz));
    const shown = await this.present(
      authz,
      clubId,
      view.players.map((p) => p.personId),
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
      teamFormats: view.teamFormats,
      serverTime: view.serverTime.toISOString(),
    };
  }
}
