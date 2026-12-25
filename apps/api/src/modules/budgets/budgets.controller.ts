// SPDX-License-Identifier: AGPL-3.0-only
// Club budgets (P3.10): the treasurer's budgets, versions, lines, papers,
// categories and settings; the follow-up for those who read the club's
// budgets; a group's lines and follow-up for those who keep or read its
// cash desk. Behind `finance` (budgets on accounts also need `accounting`,
// checked where they are made). Budgets show no people but who made,
// proposed and recorded a version, through the PersonPresenter (ADR 0022).

import {
  type AdoptBudgetInput,
  AdoptBudgetSchema,
  type Budget,
  type BudgetCategory,
  type BudgetCategoryList,
  BudgetCategoryListSchema,
  BudgetCategorySchema,
  type BudgetFollowUp,
  type BudgetFollowUpQuery,
  BudgetFollowUpQuerySchema,
  BudgetFollowUpSchema,
  type BudgetLinePage,
  BudgetLinePageSchema,
  type BudgetPage,
  BudgetPageSchema,
  type BudgetPaper,
  type BudgetPaperList,
  BudgetPaperListSchema,
  BudgetSchema,
  type BudgetSettings,
  BudgetSettingsSchema,
  type BudgetSheet,
  type BudgetSheetQuery,
  BudgetSheetQuerySchema,
  BudgetSheetSchema,
  type BudgetVersion,
  type BudgetVersionList,
  BudgetVersionListSchema,
  BudgetVersionSchema,
  ClubParamsSchema,
  type CreateBudgetCategoryInput,
  CreateBudgetCategorySchema,
  type CreateBudgetInput,
  CreateBudgetSchema,
  type CreateBudgetVersionInput,
  CreateBudgetVersionSchema,
  type GroupBudget,
  type GroupBudgetLines,
  GroupBudgetLinesSchema,
  GroupBudgetSchema,
  GroupParamsSchema,
  type LockBudgetGroupInput,
  LockBudgetGroupSchema,
  type PageQuery,
  PageQuerySchema,
  type ProposeBudgetInput,
  ProposeBudgetSchema,
  type PutBudgetLinesInput,
  PutBudgetLinesSchema,
  type PutGroupBudgetLinesInput,
  PutGroupBudgetLinesSchema,
  type RequestBudgetPapersInput,
  RequestBudgetPapersSchema,
  type SavedBudgetLines,
  SavedBudgetLinesSchema,
  type UpdateBudgetCategoryInput,
  UpdateBudgetCategorySchema,
  type UpdateBudgetInput,
  UpdateBudgetSchema,
  type UpdateBudgetSettingsInput,
  UpdateBudgetSettingsSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  AuthorizationService,
  CurrentAuthorization,
  permits,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import type * as repo from "./budgets.repository.ts";
import { BudgetsService } from "./budgets.service.ts";

const TAGS = ["budgets"];

const BudgetParamsSchema = z.object({ clubId: z.uuid(), budgetId: z.uuid() });
const VersionParamsSchema = z.object({ clubId: z.uuid(), versionId: z.uuid() });
const CategoryParamsSchema = z.object({ clubId: z.uuid(), categoryId: z.uuid() });
const GroupVersionParamsSchema = GroupParamsSchema.extend({ versionId: z.uuid() });
type ClubParams = z.infer<typeof ClubParamsSchema>;
type BudgetParams = z.infer<typeof BudgetParamsSchema>;
type VersionParams = z.infer<typeof VersionParamsSchema>;
type CategoryParams = z.infer<typeof CategoryParamsSchema>;
type GroupVersionParams = z.infer<typeof GroupVersionParamsSchema>;

const toBudget = (b: repo.BudgetRow): Budget => ({
  id: b.id,
  name: b.name,
  startsOn: b.startsOn,
  endsOn: b.endsOn,
  currency: b.currency,
  mode: b.mode,
  outcomeFrom: b.outcomeFrom,
  method: b.method,
  fiscalYearId: b.fiscalYearId,
  versions: b.versions,
  createdAt: b.createdAt.toISOString(),
});

const toCategory = (c: repo.CategoryRow): BudgetCategory => ({
  id: c.id,
  kind: c.kind,
  names: c.names,
  sources: c.sources,
  accountNumbers: c.accountNumbers,
  active: c.active,
  sortOrder: c.sortOrder,
});

const meetingOf = (r: { eventId: string | null; activityId: string | null }) =>
  r.eventId
    ? { kind: "event" as const, id: r.eventId }
    : r.activityId
      ? { kind: "activity" as const, id: r.activityId }
      : null;

const toPaper = (p: repo.PaperRow): BudgetPaper => ({
  id: p.id,
  kind: p.kind,
  documentId: p.documentId,
  documentName: p.documentName,
  meeting: meetingOf(p),
  requestedAt: p.createdAt.toISOString(),
  renderedAt: p.renderedAt?.toISOString() ?? null,
});

@Controller()
export class BudgetsController {
  private readonly budgets: BudgetsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly authorization: AuthorizationService;

  constructor(
    budgets: BudgetsService,
    people: PeopleService,
    presenter: PersonPresenter,
    authorization: AuthorizationService,
  ) {
    this.authorization = authorization;
    this.budgets = budgets;
    this.people = people;
    this.presenter = presenter;
  }

  private async toVersions(
    authz: RequestAuthorization,
    clubId: string,
    rows: readonly repo.VersionRow[],
  ): Promise<BudgetVersion[]> {
    const ids = [
      ...new Set(
        rows
          .flatMap((v) => [v.createdByPersonId, v.proposedByPersonId, v.adoptionRecordedByPersonId])
          .filter((id): id is string => id !== null),
      ),
    ];
    const shown =
      ids.length > 0
        ? await this.presenter.present(
            authz,
            clubId,
            await this.people.summaries(tenantContext(authz, clubId), ids),
          )
        : [];
    const people = new Map(shown.map((p) => [p.id, p]));
    const person = (id: string | null) => (id ? (people.get(id) ?? null) : null);
    return rows.map((v) => ({
      id: v.id,
      budgetId: v.budgetId,
      number: v.number,
      status: v.status,
      adoptedOn: v.adoptedOn,
      note: v.note,
      proposedAt: v.proposedAt?.toISOString() ?? null,
      adoptedByBody: v.adoptedByBody,
      meeting: meetingOf(v),
      decisionId: v.decisionId,
      createdBy: person(v.createdByPersonId),
      proposedBy: person(v.proposedByPersonId),
      adoptionRecordedBy: person(v.adoptionRecordedByPersonId),
      createdAt: v.createdAt.toISOString(),
    }));
  }

  private async toVersion(
    authz: RequestAuthorization,
    clubId: string,
    row: repo.VersionRow,
  ): Promise<BudgetVersion> {
    return (await this.toVersions(authz, clubId, [row]))[0]!;
  }

  // --- Budgets -----------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budgets",
    summary: "The club's budgets with their versions, newest first",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: BudgetPageSchema,
  })
  @RequiresEntitlement("finance")
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubParams,
    @Query() query: PageQuery,
  ): Promise<BudgetPage> {
    const page = await this.budgets.budgets(tenantContext(authz, params.clubId), query);
    return { items: page.items.map(toBudget), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/budgets",
    summary:
      "Create a budget with a first draft: empty, from last year's outcome or from another version",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateBudgetSchema },
    response: BudgetSchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubParams,
    @Body() body: CreateBudgetInput,
  ): Promise<Budget> {
    return toBudget(await this.budgets.createBudget(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budgets/:budgetId",
    summary: "A budget with its versions",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: BudgetParamsSchema },
    response: BudgetSchema,
  })
  @RequiresEntitlement("finance")
  async get(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BudgetParams,
  ): Promise<Budget> {
    return toBudget(
      await this.budgets.budget(tenantContext(authz, params.clubId), params.budgetId),
    );
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/budgets/:budgetId",
    summary: "Change a budget's name or method; its period while its first version is a draft",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: BudgetParamsSchema, body: UpdateBudgetSchema },
    response: BudgetSchema,
  })
  @RequiresEntitlement("finance")
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BudgetParams,
    @Body() body: UpdateBudgetInput,
  ): Promise<Budget> {
    return toBudget(
      await this.budgets.updateBudget(tenantContext(authz, params.clubId), params.budgetId, body),
    );
  }

  // --- Versions ----------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budgets/:budgetId/versions",
    summary: "A budget's versions: who proposed them, which body adopted them and when",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: BudgetParamsSchema },
    response: BudgetVersionListSchema,
  })
  @RequiresEntitlement("finance")
  async versions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BudgetParams,
  ): Promise<BudgetVersionList> {
    const rows = await this.budgets.versions(tenantContext(authz, params.clubId), params.budgetId);
    return { items: await this.toVersions(authz, params.clubId, rows) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/budgets/:budgetId/versions",
    summary: "A new draft with the latest version's lines (one draft at a time)",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: BudgetParamsSchema, body: CreateBudgetVersionSchema },
    response: BudgetVersionSchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async createVersion(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BudgetParams,
    @Body() body: CreateBudgetVersionInput,
  ): Promise<BudgetVersion> {
    const row = await this.budgets.createVersion(
      tenantContext(authz, params.clubId),
      params.budgetId,
      body,
    );
    return this.toVersion(authz, params.clubId, row);
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/budget-versions/:versionId",
    summary: "Delete a draft (and the budget, when it is its only version)",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: VersionParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("finance")
  async deleteVersion(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
  ): Promise<null> {
    await this.budgets.deleteVersion(tenantContext(authz, params.clubId), params.versionId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/budget-versions/:versionId/proposal",
    summary: "Propose a draft: its lines are fixed, a proposal it replaces is superseded",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: VersionParamsSchema, body: ProposeBudgetSchema },
    response: BudgetVersionSchema,
    status: 200,
  })
  @RequiresEntitlement("finance")
  async propose(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Body() body: ProposeBudgetInput,
  ): Promise<BudgetVersion> {
    const row = await this.budgets.propose(
      tenantContext(authz, params.clubId),
      params.versionId,
      body,
    );
    return this.toVersion(authz, params.clubId, row);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/budget-versions/:versionId/adoption",
    summary: "Record that the club's body adopted a proposal (the version never changes again)",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: VersionParamsSchema, body: AdoptBudgetSchema },
    response: BudgetVersionSchema,
    status: 200,
  })
  @RequiresEntitlement("finance")
  @RequireMfa()
  async adopt(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Body() body: AdoptBudgetInput,
  ): Promise<BudgetVersion> {
    // Writing the decision edits the meeting's agenda.
    if (body.decision && body.meeting)
      await this.authorization.requireMeetingEdit(authz, body.meeting);
    const row = await this.budgets.adopt(
      tenantContext(authz, params.clubId),
      params.versionId,
      body,
    );
    return this.toVersion(authz, params.clubId, row);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budget-versions/:versionId/sheet",
    summary:
      "A version as its editor shows it: the tree of groups and cost centres with their sums, and one unit's lines",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: VersionParamsSchema, query: BudgetSheetQuerySchema },
    response: BudgetSheetSchema,
  })
  @RequiresEntitlement("finance")
  async sheet(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Query() query: BudgetSheetQuery,
  ): Promise<BudgetSheet> {
    const view = await this.budgets.sheet(
      tenantContext(authz, params.clubId),
      params.versionId,
      query.unit ?? null,
    );
    const { id, number, status, adoptedOn } = view.version;
    return { ...view, budget: toBudget(view.budget), version: { id, number, status, adoptedOn } };
  }

  // --- Lines ---------------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budget-versions/:versionId/lines",
    summary: "A version's lines (keyset)",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: VersionParamsSchema, query: PageQuerySchema },
    response: BudgetLinePageSchema,
  })
  @RequiresEntitlement("finance")
  async lines(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Query() query: PageQuery,
  ): Promise<BudgetLinePage> {
    return this.budgets.lines(tenantContext(authz, params.clubId), params.versionId, query);
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/budget-versions/:versionId/lines",
    summary: "Save lines of a draft (at most 500; a line without an amount is removed)",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: VersionParamsSchema, body: PutBudgetLinesSchema },
    response: SavedBudgetLinesSchema,
  })
  @RequiresEntitlement("finance")
  async putLines(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Body() body: PutBudgetLinesInput,
  ): Promise<SavedBudgetLines> {
    return this.budgets.putLines(tenantContext(authz, params.clubId), params.versionId, body);
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/budget-versions/:versionId/group-lock",
    summary: "Accept a group's lines in a draft (its keepers no longer change them), or open them",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: VersionParamsSchema, body: LockBudgetGroupSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("finance")
  async lockGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Body() body: LockBudgetGroupInput,
  ): Promise<null> {
    await this.budgets.lockGroup(tenantContext(authz, params.clubId), params.versionId, body);
    return null;
  }

  // --- Follow-up and papers -------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budget-versions/:versionId/follow-up",
    summary:
      "A version against the outcome, for the club, a group or a cost centre with everything below it",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: VersionParamsSchema, query: BudgetFollowUpQuerySchema },
    response: BudgetFollowUpSchema,
  })
  @RequiresEntitlement("finance")
  async followUp(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Query() query: BudgetFollowUpQuery,
  ): Promise<BudgetFollowUp> {
    return this.budgets.followUp(tenantContext(authz, params.clubId), params.versionId, query);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budget-versions/:versionId/papers",
    summary: "The papers made of a version",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: VersionParamsSchema },
    response: BudgetPaperListSchema,
  })
  @RequiresEntitlement("finance")
  async papers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
  ): Promise<BudgetPaperList> {
    const rows = await this.budgets.papers(tenantContext(authz, params.clubId), params.versionId);
    return { items: rows.map(toPaper) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/budget-versions/:versionId/papers",
    summary:
      "Make papers for a meeting (PDFs, made shortly after) and attach them to its agenda items",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: VersionParamsSchema, body: RequestBudgetPapersSchema },
    response: BudgetPaperListSchema,
    status: 202,
  })
  @RequiresEntitlement("finance")
  async requestPapers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: VersionParams,
    @Body() body: RequestBudgetPapersInput,
  ): Promise<BudgetPaperList> {
    const rows = await this.budgets.requestPapers(
      tenantContext(authz, params.clubId),
      params.versionId,
      body,
    );
    return { items: rows.map(toPaper) };
  }

  // --- Categories and settings -------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budget-categories",
    summary: "The club's budget categories and what they collect",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: BudgetCategoryListSchema,
  })
  @RequiresEntitlement("finance")
  async categories(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubParams,
  ): Promise<BudgetCategoryList> {
    const rows = await this.budgets.categories(tenantContext(authz, params.clubId));
    return { items: rows.map(toCategory) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/budget-categories",
    summary: "Add a budget category (each source and account in one active category)",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateBudgetCategorySchema },
    response: BudgetCategorySchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async createCategory(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubParams,
    @Body() body: CreateBudgetCategoryInput,
  ): Promise<BudgetCategory> {
    return toCategory(await this.budgets.createCategory(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/budget-categories/:categoryId",
    summary: "Change or deactivate a budget category",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: CategoryParamsSchema, body: UpdateBudgetCategorySchema },
    response: BudgetCategorySchema,
  })
  @RequiresEntitlement("finance")
  async updateCategory(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: CategoryParams,
    @Body() body: UpdateBudgetCategoryInput,
  ): Promise<BudgetCategory> {
    return toCategory(
      await this.budgets.updateCategory(
        tenantContext(authz, params.clubId),
        params.categoryId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/budget-settings",
    summary: "Who adopts the club's budget",
    tags: TAGS,
    access: { permission: "club.budget.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: BudgetSettingsSchema,
  })
  @RequiresEntitlement("finance")
  async settings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubParams,
  ): Promise<BudgetSettings> {
    return this.budgets.settings(tenantContext(authz, params.clubId));
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/budget-settings",
    summary: "Change who adopts the club's budget",
    tags: TAGS,
    access: { permission: "club.budget.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: UpdateBudgetSettingsSchema },
    response: BudgetSettingsSchema,
  })
  @RequiresEntitlement("finance")
  async updateSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubParams,
    @Body() body: UpdateBudgetSettingsInput,
  ): Promise<BudgetSettings> {
    return this.budgets.updateSettings(tenantContext(authz, params.clubId), body);
  }

  // --- A group -------------------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/budget",
    summary:
      "The adopted budget of a group and those below it against the outcome, and the drafts to fill in",
    tags: TAGS,
    access: { permission: "group.budget.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupBudgetSchema,
  })
  @RequiresEntitlement("finance")
  async groupBudget(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupBudget> {
    const group = resourceOf(authz, "group");
    const canManage = permits(authz.actor, "group.budget.manage", group);
    const view = await this.budgets.groupBudget(
      tenantContext(authz, group.clubId),
      group.groupId,
      canManage,
    );
    return { ...view, canManage };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/budget-versions/:versionId/lines",
    summary:
      "The lines of a group and those below it, with the accounts or categories to choose from",
    tags: TAGS,
    access: { permission: "group.budget.manage", resource: "group" },
    request: { params: GroupVersionParamsSchema },
    response: GroupBudgetLinesSchema,
  })
  @RequiresEntitlement("finance")
  async groupLines(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: GroupVersionParams,
  ): Promise<GroupBudgetLines> {
    const { clubId, groupId } = resourceOf(authz, "group");
    const view = await this.budgets.groupLines(
      tenantContext(authz, clubId),
      groupId,
      params.versionId,
    );
    const { id, number, status, adoptedOn } = view.version;
    return {
      budget: toBudget(view.budget),
      version: { id, number, status, adoptedOn },
      items: view.items,
      groups: view.groups,
      lines: view.lines,
    };
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/budget-versions/:versionId/lines",
    summary:
      "Save lines of a group and those below it in a draft, until the treasurer accepts them",
    tags: TAGS,
    access: { permission: "group.budget.manage", resource: "group" },
    request: { params: GroupVersionParamsSchema, body: PutGroupBudgetLinesSchema },
    response: SavedBudgetLinesSchema,
  })
  @RequiresEntitlement("finance")
  async putGroupLines(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: GroupVersionParams,
    @Body() body: PutGroupBudgetLinesInput,
  ): Promise<SavedBudgetLines> {
    const { clubId, groupId } = resourceOf(authz, "group");
    return this.budgets.putGroupLines(
      tenantContext(authz, clubId),
      groupId,
      params.versionId,
      body,
    );
  }
}
