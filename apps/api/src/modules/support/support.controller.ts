// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D, ADR 0084, part D): the club's side under
// clubs/:clubId/support-cases, the operators' under ops/support. A club's
// restricted state never stops it from asking for help or taking access
// back. Nothing here is kept by a browser or a proxy (no-store).

import {
  ClubParamsSchema,
  type CreateSupportCaseInput,
  CreateSupportCaseSchema,
  OkSchema,
  type OperatorNote,
  OperatorNoteBodySchema,
  type OpsSupportCase,
  type OpsSupportCasePage,
  OpsSupportCasePageSchema,
  OpsSupportCaseParamsSchema,
  OpsSupportCaseSchema,
  type OpsSupportCasesQuery,
  OpsSupportCasesQuerySchema,
  type OpsSupportReplyInput,
  OpsSupportReplySchema,
  type PageQuery,
  PageQuerySchema,
  type SupportAccessInput,
  SupportAccessInputSchema,
  type SupportCase,
  type SupportCasePage,
  SupportCasePageSchema,
  SupportCaseParamsSchema,
  SupportCaseSchema,
  type SupportGroupsView,
  SupportGroupsViewSchema,
  type SupportMembersView,
  SupportMembersViewSchema,
  type SupportMessageInput,
  SupportMessageInputSchema,
  type SupportRolesView,
  SupportRolesViewSchema,
  type SupportSettingsView,
  SupportSettingsViewSchema,
  SupportViewQuerySchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  RegisterPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { SupportService } from "./support.service.ts";

const TAGS = ["support"];
const OPS_TAGS = ["ops"];
const OK = { ok: true } as const;
const CLUB = { permission: "club.support.manage", resource: "club" } as const;
const READ = { permission: "ops.support.read", resource: "platform" } as const;
const HANDLE = { permission: "ops.support.handle", resource: "platform" } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;

@Controller()
export class SupportController {
  private readonly support: SupportService;
  private readonly register: RegisterPresenter;

  constructor(support: SupportService, register: RegisterPresenter) {
    this.support = support;
    this.register = register;
  }

  private own(authz: RequestAuthorization) {
    return tenantContext(authz, resourceOf(authz, "club").clubId);
  }

  // --- The club -----------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/support-cases",
    summary: "The club's cases with the support, newest first",
    tags: TAGS,
    access: CLUB,
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: SupportCasePageSchema,
    clubAccess: "exempt",
  })
  @Header(...NO_STORE)
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<SupportCasePage> {
    return this.support.list(this.own(authz), query);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/support-cases",
    summary: "Write to the support; of the page it is about only its kind is kept, without IDs",
    tags: TAGS,
    access: CLUB,
    request: { params: ClubParamsSchema, body: CreateSupportCaseSchema },
    response: z.object({ id: z.uuid() }),
    status: 201,
    clubAccess: "exempt",
  })
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateSupportCaseInput,
  ): Promise<{ id: string }> {
    return { id: await this.support.create(this.own(authz), body) };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/support-cases/:caseId",
    summary: "A case with its messages, the access given and what the support opened with it",
    tags: TAGS,
    access: CLUB,
    request: { params: SupportCaseParamsSchema },
    response: SupportCaseSchema,
    clubAccess: "exempt",
  })
  @Header(...NO_STORE)
  one(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
  ): Promise<SupportCase> {
    return this.support.case(this.own(authz), caseId);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/support-cases/:caseId/messages",
    summary: "Answer the support",
    tags: TAGS,
    access: CLUB,
    request: { params: SupportCaseParamsSchema, body: SupportMessageInputSchema },
    response: OkSchema,
    status: 201,
    clubAccess: "exempt",
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Body() body: SupportMessageInput,
  ): Promise<{ ok: true }> {
    await this.support.answerFromClub(this.own(authz), caseId, body.body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/support-cases/:caseId/close",
    summary: "Close a case; access given in it ends",
    tags: TAGS,
    access: CLUB,
    request: { params: SupportCaseParamsSchema },
    response: OkSchema,
    status: 200,
    clubAccess: "exempt",
  })
  async close(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
  ): Promise<{ ok: true }> {
    await this.support.closeFromClub(this.own(authz), caseId);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/support-cases/:caseId/access",
    summary:
      "Let the one who handles the case read the club's settings, groups, roles and member names for 1, 24 or 72 hours",
    tags: TAGS,
    access: { permission: "club.support.access", resource: "club" },
    request: { params: SupportCaseParamsSchema, body: SupportAccessInputSchema },
    response: OkSchema,
    clubAccess: "exempt",
  })
  async giveAccess(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Body() body: SupportAccessInput,
  ): Promise<{ ok: true }> {
    await this.support.giveAccess(this.own(authz), caseId, body.hours);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/support-cases/:caseId/access",
    summary: "Take the support's access back at once",
    tags: TAGS,
    access: CLUB,
    request: { params: SupportCaseParamsSchema },
    response: OkSchema,
    clubAccess: "exempt",
  })
  async takeAccessBack(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
  ): Promise<{ ok: true }> {
    await this.support.takeAccessBack(this.own(authz), caseId);
    return OK;
  }

  // --- The operators --------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/support/cases",
    summary: "Support cases that are not closed, the oldest first; or the closed ones",
    tags: OPS_TAGS,
    access: READ,
    request: { query: OpsSupportCasesQuerySchema },
    response: OpsSupportCasePageSchema,
  })
  @Header(...NO_STORE)
  opsList(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsSupportCasesQuery,
  ): Promise<OpsSupportCasePage> {
    return this.support.opsList(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "GET",
    path: "ops/support/cases/:caseId",
    summary: "A case with its messages and the operators' notes; never who in the club wrote",
    tags: OPS_TAGS,
    access: READ,
    request: { params: OpsSupportCaseParamsSchema },
    response: OpsSupportCaseSchema,
  })
  @Header(...NO_STORE)
  opsCase(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
  ): Promise<OpsSupportCase> {
    return this.support.opsCase(operatorActor(authz.context), caseId);
  }

  @Endpoint({
    method: "POST",
    path: "ops/support/cases/:caseId/take",
    summary: "Handle a case, or take it over; access given to another operator does not follow",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema, body: OperatorNoteBodySchema },
    response: OkSchema,
    status: 200,
  })
  async take(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Body() body: OperatorNote,
  ): Promise<{ ok: true }> {
    await this.support.take(operatorActor(authz.context), caseId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/support/cases/:caseId/messages",
    summary: "Answer the club",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema, body: OpsSupportReplySchema },
    response: OkSchema,
    status: 201,
  })
  async opsAnswer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Body() body: OpsSupportReplyInput,
  ): Promise<{ ok: true }> {
    await this.support.answer(operatorActor(authz.context), caseId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/support/cases/:caseId/notes",
    summary: "Write a note that only operators see",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema, body: SupportMessageInputSchema },
    response: OkSchema,
    status: 201,
  })
  async note(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Body() body: SupportMessageInput,
  ): Promise<{ ok: true }> {
    await this.support.note(operatorActor(authz.context), caseId, body.body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/support/cases/:caseId/close",
    summary: "Close a case one handles; access given in it ends",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema, body: OperatorNoteBodySchema },
    response: OkSchema,
    status: 200,
  })
  async opsClose(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Body() body: OperatorNote,
  ): Promise<{ ok: true }> {
    await this.support.close(operatorActor(authz.context), caseId, body);
    return OK;
  }

  // --- What the club's access opens: read only, each time in the club's log ---------------------

  @Endpoint({
    method: "GET",
    path: "ops/support/cases/:caseId/access/settings",
    summary: "With the club's access: its settings, without contact details or address",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema },
    response: SupportSettingsViewSchema,
  })
  @Header(...NO_STORE)
  settings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
  ): Promise<SupportSettingsView> {
    return this.support.settings(operatorActor(authz.context), caseId);
  }

  @Endpoint({
    method: "GET",
    path: "ops/support/cases/:caseId/access/groups",
    summary: "With the club's access: its groups by name, without who is in them",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema, query: SupportViewQuerySchema },
    response: SupportGroupsViewSchema,
  })
  @Header(...NO_STORE)
  groups(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Query() query: { cursor?: string },
  ): Promise<SupportGroupsView> {
    return this.support.groups(operatorActor(authz.context), caseId, query.cursor);
  }

  @Endpoint({
    method: "GET",
    path: "ops/support/cases/:caseId/access/roles",
    summary: "With the club's access: its roles, what they may do and how many hold them",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema },
    response: SupportRolesViewSchema,
  })
  @Header(...NO_STORE)
  roles(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
  ): Promise<SupportRolesView> {
    return this.support.roles(operatorActor(authz.context), caseId);
  }

  @Endpoint({
    method: "GET",
    path: "ops/support/cases/:caseId/access/members",
    summary:
      "With the club's access: members' names, numbers, membership and groups; never protected identities, contact details or birth dates",
    tags: OPS_TAGS,
    access: HANDLE,
    request: { params: OpsSupportCaseParamsSchema, query: SupportViewQuerySchema },
    response: SupportMembersViewSchema,
  })
  @Header(...NO_STORE)
  async members(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("caseId") caseId: string,
    @Query() query: { cursor?: string },
  ): Promise<SupportMembersView> {
    const operator = operatorActor(authz.context);
    const page = await this.support.members(operator, caseId, query.cursor);
    const people = new Map(page.people.map((p) => [p.id, p]));
    const shown = await this.register.present(authz, page.clubId, "limited", page.items, people);
    const status = new Map(page.items.map((r) => [r.personId, r.status]));
    return {
      // Whoever the operator is in private (a guardian, the club's registrar):
      // here nobody with a protected identity is shown.
      items: shown
        .filter((m) => !m.person.protected)
        .map((m) => ({
          name: m.person.displayName,
          memberNumber: m.memberNumber,
          status: status.get(m.person.id)!,
          membershipType: m.membershipType,
          groups: m.groups.map((g) => g.name),
        })),
      nextCursor: page.nextCursor,
    };
  }
}
