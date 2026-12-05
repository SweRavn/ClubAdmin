// SPDX-License-Identifier: AGPL-3.0-only
// SIE 4 over REST (P3.5 decision 11): a year's file for the auditor and
// other systems, and an import with a dry run. Both are the club's whole
// finances: club.accounting.close with a second factor.
import {
  ClubParamsSchema,
  type SieImportInput,
  type SieImportReport,
  SieImportReportSchema,
  SieImportSchema,
  z,
} from "@clubadmin/shared";
import { Body, Controller, Param, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { RequireMfa } from "../identity/index.ts";
import { SieService } from "./sie.service.ts";

const BASE = "clubs/:clubId/accounting";
/** The file's bytes (PC8, not UTF-8). */
const SIE_FILE = z
  .custom<Buffer>((value) => Buffer.isBuffer(value))
  .openapi({ type: "string", format: "binary" });
const YearParamsSchema = ClubParamsSchema.extend({ fiscalYearId: z.uuid() });

@Controller()
export class SieController {
  private readonly sie: SieService;

  constructor(sie: SieService) {
    this.sie = sie;
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/fiscal-years/:fiscalYearId/sie`,
    summary: "The year as a SIE 4 file (PC8): chart, balances, result and vouchers",
    tags: ["accounting"],
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: YearParamsSchema },
    response: SIE_FILE,
    responseType: "text/plain",
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async export(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const file = await this.sie.export(tenantContext(authz, params.clubId), params.fiscalYearId);
    void reply.header("content-type", "text/plain; charset=IBM437");
    void reply.header("content-disposition", `attachment; filename="${file.fileName}"`);
    void reply.header("cache-control", "no-store");
    return file.bytes;
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/sie-import`,
    summary: "Import a SIE 4 file into an empty open year (a dry run reports first)",
    tags: ["accounting"],
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: ClubParamsSchema, body: SieImportSchema },
    response: SieImportReportSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async import(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: SieImportInput,
  ): Promise<SieImportReport> {
    return this.sie.import(tenantContext(authz, params.clubId), body);
  }
}
