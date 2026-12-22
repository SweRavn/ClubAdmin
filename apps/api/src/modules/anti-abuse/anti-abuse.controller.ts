// SPDX-License-Identifier: AGPL-3.0-only
// The operators' suspicious address ranges (S.1 part B, ADR 0018).
import {
  type CreateSuspiciousNetworkInput,
  CreateSuspiciousNetworkSchema,
  OkSchema,
  type PageQuery,
  PageQuerySchema,
  type SuspiciousNetwork,
  type SuspiciousNetworkPage,
  SuspiciousNetworkPageSchema,
  SuspiciousNetworkParamsSchema,
  SuspiciousNetworkSchema,
} from "@clubadmin/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import type { SuspiciousNetworkRow } from "./anti-abuse.repository.ts";
import { AntiAbuseService } from "./anti-abuse.service.ts";

const TAGS = ["ops"];
const ACCESS = { permission: "ops.anti_abuse.manage", resource: "platform" } as const;

const toNetwork = (row: SuspiciousNetworkRow): SuspiciousNetwork => ({
  id: row.id,
  network: row.network,
  note: row.note,
  expiresAt: row.expiresAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
});

@Controller()
export class AntiAbuseController {
  private readonly antiAbuse: AntiAbuseService;

  constructor(antiAbuse: AntiAbuseService) {
    this.antiAbuse = antiAbuse;
  }

  @Endpoint({
    method: "GET",
    path: "ops/suspicious-networks",
    summary: "The address ranges whose sign-up and joining requests always meet a challenge",
    tags: TAGS,
    access: ACCESS,
    request: { query: PageQuerySchema },
    response: SuspiciousNetworkPageSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<SuspiciousNetworkPage> {
    const page = await this.antiAbuse.networks(operatorActor(authz.context), query);
    return { items: page.rows.map(toNetwork), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "ops/suspicious-networks",
    summary: "Add an address range (it ends by itself)",
    tags: TAGS,
    access: ACCESS,
    request: { body: CreateSuspiciousNetworkSchema },
    response: SuspiciousNetworkSchema,
  })
  async add(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateSuspiciousNetworkInput,
  ): Promise<SuspiciousNetwork> {
    return toNetwork(await this.antiAbuse.addNetwork(operatorActor(authz.context), body));
  }

  @Endpoint({
    method: "DELETE",
    path: "ops/suspicious-networks/:networkId",
    summary: "Remove an address range",
    tags: TAGS,
    access: ACCESS,
    request: { params: SuspiciousNetworkParamsSchema },
    response: OkSchema,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("networkId") networkId: string,
  ): Promise<{ ok: true }> {
    await this.antiAbuse.removeNetwork(operatorActor(authz.context), networkId);
    return { ok: true };
  }
}
