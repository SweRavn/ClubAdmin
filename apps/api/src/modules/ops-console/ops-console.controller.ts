// SPDX-License-Identifier: AGPL-3.0-only
// The operator console's API (P3.26 part B, ADR 0084): each endpoint belongs
// to one capability, needs a second factor, and the serious actions a recent
// login. No answer holds a member's name, address or birth date.

import {
  type AppointOperatorInput,
  AppointOperatorSchema,
  ClubParamsSchema,
  type EndSessionsInput,
  EndSessionsSchema,
  type FailedJobsAction,
  FailedJobsActionSchema,
  type InviteManagerInput,
  InviteManagerSchema,
  OkSchema,
  OPERATOR_CAPABILITIES,
  type OperatorActionPage,
  OperatorActionPageSchema,
  type OperatorList,
  OperatorListSchema,
  type OperatorNote,
  OperatorNoteBodySchema,
  OperatorParamsSchema,
  type OperatorReasonBody,
  OperatorReasonBodySchema,
  type OpsApplets,
  OpsAppletsSchema,
  type OpsClub,
  OpsClubInvitationParamsSchema,
  type OpsClubPage,
  OpsClubPageSchema,
  OpsClubSchema,
  type OpsClubsQuery,
  OpsClubsQuerySchema,
  OpsCountSchema,
  type OpsDatabaseReport,
  OpsDatabaseReportQuerySchema,
  OpsDatabaseReportSchema,
  type OpsJobs,
  OpsJobsSchema,
  type OpsOverview,
  OpsOverviewSchema,
  type PageQuery,
  PageQuerySchema,
  type RetryMessagesInput,
  RetryMessagesSchema,
  type SetOperatorCapabilitiesInput,
  SetOperatorCapabilitiesSchema,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  operatorTenant,
  type RequestAuthorization,
  resourceOf,
} from "../authorization/index.ts";
import { OpsConsoleService } from "./ops-console.service.ts";

const TAGS = ["ops"];
const OK = { ok: true } as const;

@Controller()
export class OpsConsoleController {
  private readonly ops: OpsConsoleService;

  constructor(ops: OpsConsoleService) {
    this.ops = ops;
  }

  @Endpoint({
    method: "GET",
    path: "ops/overview",
    summary:
      "What waits for a decision, what is wrong and what runs, for the caller's capabilities",
    tags: TAGS,
    access: { permission: "ops.overview.read", resource: "platform" },
    response: OpsOverviewSchema,
  })
  overview(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsOverview> {
    return this.ops.overview(
      operatorActor(authz.context),
      OPERATOR_CAPABILITIES.filter((c) => authz.actor.hasCapability(c)),
    );
  }

  // --- Clubs --------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/clubs",
    summary: "Clubs with their state and last night's numbers, newest first (operators)",
    tags: TAGS,
    access: { permission: "ops.clubs.read", resource: "platform" },
    request: { query: OpsClubsQuerySchema },
    response: OpsClubPageSchema,
  })
  clubs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsClubsQuery,
  ): Promise<OpsClubPage> {
    return this.ops.clubs(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "GET",
    path: "ops/clubs/:clubId",
    summary: "A club's state, numbers and the operators' latest actions (no member data)",
    tags: TAGS,
    access: { permission: "ops.clubs.read", resource: "platform" },
    request: { params: ClubParamsSchema },
    response: OpsClubSchema,
    clubAccess: "exempt",
  })
  club(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("clubId") clubId: string,
  ): Promise<OpsClub> {
    return this.ops.club(operatorTenant(authz.context, clubId));
  }

  @Endpoint({
    method: "POST",
    path: "ops/clubs/:clubId/manager-invitations",
    summary: "Invite a manager to a club whose only one is gone, after its board's written request",
    tags: TAGS,
    access: { permission: "ops.clubs.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: InviteManagerSchema },
    response: OkSchema,
    status: 200,
    clubAccess: "exempt",
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async inviteManager(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: InviteManagerInput,
  ): Promise<{ ok: true }> {
    const { clubId } = resourceOf(authz, "club");
    await this.ops.inviteManager(operatorTenant(authz.context, clubId), body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/clubs/:clubId/manager-invitations/:invitationId/resend",
    summary: "Send an unanswered manager invitation's email once more, to the same address",
    tags: TAGS,
    access: { permission: "ops.clubs.manage", resource: "club" },
    request: { params: OpsClubInvitationParamsSchema, body: OperatorNoteBodySchema },
    response: OkSchema,
    status: 200,
    clubAccess: "exempt",
  })
  async resendInvitation(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("invitationId") invitationId: string,
    @Body() body: OperatorNote,
  ): Promise<{ ok: true }> {
    const { clubId } = resourceOf(authz, "club");
    await this.ops.resendInvitation(operatorTenant(authz.context, clubId), invitationId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/sessions/end",
    summary: "Log a person out everywhere by login address (the same answer for an unknown one)",
    tags: TAGS,
    access: { permission: "ops.sessions.end", resource: "platform" },
    request: { body: EndSessionsSchema },
    response: OkSchema,
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async endSessions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: EndSessionsInput,
  ): Promise<{ ok: true }> {
    await this.ops.endSessions(operatorActor(authz.context), body);
    return OK;
  }

  // --- Jobs ---------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/jobs",
    summary: "Scheduled jobs with their last run; failed jobs and messages by cause, no payloads",
    tags: TAGS,
    access: { permission: "ops.jobs.read", resource: "platform" },
    response: OpsJobsSchema,
  })
  jobs(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsJobs> {
    return this.ops.jobs(operatorActor(authz.context));
  }

  @Endpoint({
    method: "POST",
    path: "ops/jobs/retry",
    summary: "Run a group of failed jobs again",
    tags: TAGS,
    access: { permission: "ops.jobs.manage", resource: "platform" },
    request: { body: FailedJobsActionSchema },
    response: OpsCountSchema,
    status: 200,
  })
  retryJobs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: FailedJobsAction,
  ): Promise<{ count: number }> {
    return this.ops.retryJobs(operatorActor(authz.context), body);
  }

  @Endpoint({
    method: "POST",
    path: "ops/jobs/drop",
    summary: "Take a group of failed jobs off the queue for good",
    tags: TAGS,
    access: { permission: "ops.jobs.manage", resource: "platform" },
    request: { body: FailedJobsActionSchema },
    response: OpsCountSchema,
    status: 200,
  })
  dropJobs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: FailedJobsAction,
  ): Promise<{ count: number }> {
    return this.ops.dropJobs(operatorActor(authz.context), body);
  }

  @Endpoint({
    method: "POST",
    path: "ops/messages/retry",
    summary: "Send the last week's failed emails or pushes again",
    tags: TAGS,
    access: { permission: "ops.jobs.manage", resource: "platform" },
    request: { body: RetryMessagesSchema },
    response: OpsCountSchema,
    status: 200,
  })
  retryMessages(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: RetryMessagesInput,
  ): Promise<{ count: number }> {
    return this.ops.retryMessages(operatorActor(authz.context), body);
  }

  @Endpoint({
    method: "GET",
    path: "ops/applets",
    summary: "The catalogue's applets with how many clubs use them and how often they fail",
    tags: TAGS,
    access: { permission: "ops.applets.review", resource: "platform" },
    request: { query: PageQuerySchema },
    response: OpsAppletsSchema,
  })
  applets(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<OpsApplets> {
    return this.ops.applets(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "GET",
    path: "ops/database-report",
    summary: "The dearest statements (without values), unused indexes and large tables read whole",
    tags: TAGS,
    access: { permission: "ops.database.read", resource: "platform" },
    request: { query: OpsDatabaseReportQuerySchema },
    response: OpsDatabaseReportSchema,
  })
  databaseReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: { days: number },
  ): Promise<OpsDatabaseReport> {
    return this.ops.databaseReport(operatorActor(authz.context), query.days);
  }

  // --- Operators ----------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/operators",
    summary: "The platform's operators and what each may do",
    tags: TAGS,
    access: { permission: "ops.operators.read", resource: "platform" },
    response: OperatorListSchema,
  })
  operators(@CurrentAuthorization() authz: RequestAuthorization): Promise<OperatorList> {
    return this.ops.operators(operatorActor(authz.context));
  }

  @Endpoint({
    method: "GET",
    path: "ops/operator-actions",
    summary: "What operators have done and why, newest first",
    tags: TAGS,
    access: { permission: "ops.operators.read", resource: "platform" },
    request: { query: PageQuerySchema },
    response: OperatorActionPageSchema,
  })
  actions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<OperatorActionPage> {
    return this.ops.actions(operatorActor(authz.context), query.cursor);
  }

  @Endpoint({
    method: "POST",
    path: "ops/operators",
    summary: "Appoint an operator by login address; a volunteer gets support only",
    tags: TAGS,
    access: { permission: "ops.operators.manage", resource: "platform" },
    request: { body: AppointOperatorSchema },
    response: OkSchema,
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async appoint(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AppointOperatorInput,
  ): Promise<{ ok: true }> {
    await this.ops.appoint(operatorActor(authz.context), body);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "ops/operators/:operatorId/capabilities",
    summary: "Change what an operator may do (the last holder of `operators` keeps it)",
    tags: TAGS,
    access: { permission: "ops.operators.manage", resource: "platform" },
    request: { params: OperatorParamsSchema, body: SetOperatorCapabilitiesSchema },
    response: OkSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async setCapabilities(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("operatorId") operatorId: string,
    @Body() body: SetOperatorCapabilitiesInput,
  ): Promise<{ ok: true }> {
    await this.ops.setCapabilities(operatorActor(authz.context), operatorId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/operators/:operatorId/end",
    summary: "End an operator's access to the console",
    tags: TAGS,
    access: { permission: "ops.operators.manage", resource: "platform" },
    request: { params: OperatorParamsSchema, body: OperatorReasonBodySchema },
    response: OkSchema,
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async endOperator(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("operatorId") operatorId: string,
    @Body() body: OperatorReasonBody,
  ): Promise<{ ok: true }> {
    await this.ops.endOperator(operatorActor(authz.context), operatorId, body.reason);
    return OK;
  }
}
