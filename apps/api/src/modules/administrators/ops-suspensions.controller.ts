// SPDX-License-Identifier: AGPL-3.0-only
// The operators' part of the two-person rule (P1.15 A3, ADR 0018, ADR 0084):
// in a club with two administrators or fewer an operator may be the second
// person. They see which club, why (a code) and until when; never who asked
// or who it is about: that they hear from the club itself.
import {
  OkSchema,
  type OperatorNote,
  OperatorNoteBodySchema,
  type OpsSuspensionList,
  OpsSuspensionListSchema,
  OpsSuspensionParamsSchema,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  operatorTenant,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { SessionsService } from "../identity/index.ts";
import { AdministratorsService } from "./administrators.service.ts";

const ACCESS = { permission: "ops.suspensions.confirm", resource: "platform" } as const;

@Controller()
export class OpsSuspensionsController {
  private readonly administrators: AdministratorsService;
  private readonly sessions: SessionsService;

  constructor(administrators: AdministratorsService, sessions: SessionsService) {
    this.administrators = administrators;
    this.sessions = sessions;
  }

  @Endpoint({
    method: "GET",
    path: "ops/administrator-suspensions",
    summary: "Suspensions of an administrator that wait for an operator: the club, never who",
    tags: ["ops"],
    access: ACCESS,
    response: OpsSuspensionListSchema,
  })
  async list(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsSuspensionList> {
    return { items: await this.administrators.forOperators(operatorActor(authz.context)) };
  }

  @Endpoint({
    method: "POST",
    path: "ops/clubs/:clubId/administrator-suspensions/:suspensionId/confirm",
    summary: "Confirm a suspension as the second person: the administrator's roles end at once",
    tags: ["ops"],
    access: ACCESS,
    request: { params: OpsSuspensionParamsSchema, body: OperatorNoteBodySchema },
    response: OkSchema,
    status: 200,
    clubAccess: "exempt",
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async confirm(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("clubId") clubId: string,
    @Param("suspensionId") suspensionId: string,
    @Body() body: OperatorNote,
  ): Promise<{ ok: true }> {
    const { suspension, idpSubject } = await this.administrators.confirm(
      operatorTenant(authz.context, clubId),
      suspensionId,
      body,
    );
    // A compromised login loses every session, here and at the identity provider.
    if (suspension.reason === "compromised") {
      await this.sessions.revokeEverywhere(suspension.targetPersonId, idpSubject);
    }
    return { ok: true };
  }
}
