// SPDX-License-Identifier: AGPL-3.0-only
// Who may switch the app to the test server (S.4, ADR 0086), for operators
// with `operators`. No answer holds a person's name or address.

import {
  type AddTestServerUserInput,
  AddTestServerUserSchema,
  OkSchema,
  type OperatorReasonBody,
  OperatorReasonBodySchema,
  type PageQuery,
  PageQuerySchema,
  TEST_SERVER_USER_TRIES_PER_HOUR,
  type TestServerUserPage,
  TestServerUserPageSchema,
  TestServerUserParamsSchema,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { TestServerService } from "./test-server.service.ts";

const TAGS = ["ops"];
const OK = { ok: true } as const;
const MANAGE = { permission: "ops.test_users.manage", resource: "platform" } as const;

@Controller()
export class TestServerController {
  private readonly testServer: TestServerService;

  constructor(testServer: TestServerService) {
    this.testServer = testServer;
  }

  @Endpoint({
    method: "GET",
    path: "ops/test-users",
    summary: "Who may switch the app to the test server, newest first",
    tags: TAGS,
    access: MANAGE,
    request: { query: PageQuerySchema },
    response: TestServerUserPageSchema,
  })
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<TestServerUserPage> {
    return this.testServer.list(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/test-users",
    summary: "Let an adult switch the app to the test server, by exact login address",
    tags: TAGS,
    access: MANAGE,
    request: { body: AddTestServerUserSchema },
    response: OkSchema,
    status: 200,
    rateLimit: { max: TEST_SERVER_USER_TRIES_PER_HOUR, timeWindowMs: 3_600_000 },
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async add(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AddTestServerUserInput,
  ): Promise<{ ok: true }> {
    await this.testServer.add(operatorActor(authz.context), body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/test-users/:testUserId/end",
    summary: "Take the right to the test server back",
    tags: TAGS,
    access: MANAGE,
    request: { params: TestServerUserParamsSchema, body: OperatorReasonBodySchema },
    response: OkSchema,
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async end(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("testUserId") testUserId: string,
    @Body() body: OperatorReasonBody,
  ): Promise<{ ok: true }> {
    await this.testServer.end(operatorActor(authz.context), testUserId, body.reason);
    return OK;
  }
}
