// SPDX-License-Identifier: AGPL-3.0-only
// Adoption and reopening of fiscal years over REST (P3.5 decisions 15 and
// 16). Recording an adoption and asking for or withdrawing a reopening:
// club.accounting.close with a second factor (asking also signs, so it
// needs a recent login). Signing or refusing: club.accounting.sign_reopening
// with a recent second factor. People only through the presenter.
import {
  type AdoptFiscalYearInput,
  AdoptFiscalYearSchema,
  ClubParamsSchema,
  type CreateReopeningInput,
  CreateReopeningSchema,
  type FiscalYearAdoption,
  type FiscalYearAdoptionList,
  FiscalYearAdoptionListSchema,
  FiscalYearAdoptionSchema,
  type MyReopeningRequestList,
  MyReopeningRequestListSchema,
  type PersonSummary,
  type Reopening,
  type ReopeningList,
  ReopeningListSchema,
  ReopeningSchema,
  type ReopeningSignerList,
  ReopeningSignerListSchema,
  type SignReopeningInput,
  SignReopeningSchema,
  z,
} from "@clubadmin/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { RecentAuth, RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import type { AdoptionRow } from "./year-adoption.repository.ts";
import { type ReopeningView, YearAdoptionService } from "./year-adoption.service.ts";

const BASE = "clubs/:clubId/accounting";
const TAGS = ["accounting"];
/** Signing needs a login with a second factor this recent (as documents, ADR 0049). */
const SIGNING_RECENT_MINUTES = 10;
const YearParamsSchema = ClubParamsSchema.extend({ fiscalYearId: z.uuid() });
const ReopeningParamsSchema = ClubParamsSchema.extend({ reopeningId: z.uuid() });

@Controller()
export class YearAdoptionController {
  private readonly adoption: YearAdoptionService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(adoption: YearAdoptionService, people: PeopleService, presenter: PersonPresenter) {
    this.adoption = adoption;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/fiscal-years/:fiscalYearId/adoptions`,
    summary: "A year's adoptions (the current one and those superseded by a reopening)",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: YearParamsSchema },
    response: FiscalYearAdoptionListSchema,
  })
  @RequiresEntitlement("accounting")
  async adoptions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
  ): Promise<FiscalYearAdoptionList> {
    const rows = await this.adoption.adoptions(
      tenantContext(authz, params.clubId),
      params.fiscalYearId,
    );
    const persons = await this.persons(
      authz,
      params.clubId,
      rows.map((r) => r.recordedByPersonId),
    );
    return { items: rows.map((r) => toAdoption(r, persons)) };
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years/:fiscalYearId/adoption`,
    summary: "Record that the adopting body adopted a closed year's accounts (locks it)",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: YearParamsSchema, body: AdoptFiscalYearSchema },
    response: FiscalYearAdoptionSchema,
    status: 201,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async adopt(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Body() body: AdoptFiscalYearInput,
  ): Promise<FiscalYearAdoption> {
    const row = await this.adoption.adopt(
      tenantContext(authz, params.clubId),
      params.fiscalYearId,
      body,
    );
    return toAdoption(row, await this.persons(authz, params.clubId, [row.recordedByPersonId]));
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/fiscal-years/:fiscalYearId/reopenings`,
    summary: "A year's reopening requests with their signatures, newest first",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: YearParamsSchema },
    response: ReopeningListSchema,
  })
  @RequiresEntitlement("accounting")
  async reopenings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
  ): Promise<ReopeningList> {
    const views = await this.adoption.reopenings(
      tenantContext(authz, params.clubId),
      params.fiscalYearId,
    );
    return { items: await this.present(authz, params.clubId, views) };
  }

  @RequireMfa()
  @RecentAuth(SIGNING_RECENT_MINUTES)
  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years/:fiscalYearId/reopenings`,
    summary: "Ask to reopen an adopted year: a reason and the signers (the requester signs first)",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: YearParamsSchema, body: CreateReopeningSchema },
    response: ReopeningSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async request(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Body() body: CreateReopeningInput,
  ): Promise<Reopening> {
    const view = await this.adoption.request(
      tenantContext(authz, params.clubId),
      params.fiscalYearId,
      body,
    );
    return (await this.present(authz, params.clubId, [view]))[0] as Reopening;
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/reopenings/:reopeningId`,
    summary: "A reopening request with its signatures",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ReopeningParamsSchema },
    response: ReopeningSchema,
  })
  @RequiresEntitlement("accounting")
  async reopening(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; reopeningId: string },
  ): Promise<Reopening> {
    const view = await this.adoption.reopening(
      tenantContext(authz, params.clubId),
      params.reopeningId,
    );
    return (await this.present(authz, params.clubId, [view]))[0] as Reopening;
  }

  @RequireMfa()
  @RecentAuth(SIGNING_RECENT_MINUTES)
  @Endpoint({
    method: "POST",
    path: `${BASE}/reopenings/:reopeningId/signatures`,
    summary: "Approve or refuse a reopening as one of its signers (recent login, second factor)",
    tags: TAGS,
    access: { permission: "club.accounting.sign_reopening", resource: "club" },
    request: { params: ReopeningParamsSchema, body: SignReopeningSchema },
    response: ReopeningSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async sign(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; reopeningId: string },
    @Body() body: SignReopeningInput,
  ): Promise<Reopening> {
    const view = await this.adoption.sign(
      tenantContext(authz, params.clubId),
      params.reopeningId,
      body,
    );
    return (await this.present(authz, params.clubId, [view]))[0] as Reopening;
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/reopenings/:reopeningId/withdraw`,
    summary: "Withdraw a pending reopening request",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: ReopeningParamsSchema },
    response: ReopeningSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async withdraw(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; reopeningId: string },
  ): Promise<Reopening> {
    const view = await this.adoption.withdraw(
      tenantContext(authz, params.clubId),
      params.reopeningId,
    );
    return (await this.present(authz, params.clubId, [view]))[0] as Reopening;
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/reopening-signers`,
    summary: "Who may sign a reopening of a year, and what a request needs",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: ClubParamsSchema },
    response: ReopeningSignerListSchema,
  })
  @RequiresEntitlement("accounting")
  async signers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<ReopeningSignerList> {
    const found = await this.adoption.signers(tenantContext(authz, params.clubId));
    const persons = await this.persons(
      authz,
      params.clubId,
      found.signers.map((s) => s.personId),
    );
    return {
      // Hidden people are left out (the presenter's rule).
      items: found.signers.flatMap((s) => {
        const person = persons.get(s.personId);
        return person ? [{ person, role: s.role }] : [];
      }),
      requiredSignatures: found.requiredSignatures,
      requiresAuditor: found.requiresAuditor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "me/reopening-requests",
    summary: "Reopenings of fiscal years waiting for my signature, across my clubs",
    tags: TAGS,
    access: { authenticated: true },
    response: MyReopeningRequestListSchema,
  })
  async myRequests(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<MyReopeningRequestList> {
    const rows = await this.adoption.myRequests(authz.context);
    return {
      items: rows.map((r) => ({
        ...r,
        requestedAt: r.requestedAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
      })),
    };
  }

  private async persons(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly (string | null)[],
  ): Promise<Map<string, PersonSummary>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), wanted);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  private async present(
    authz: RequestAuthorization,
    clubId: string,
    views: readonly ReopeningView[],
  ): Promise<Reopening[]> {
    const persons = await this.persons(
      authz,
      clubId,
      views.flatMap((v) => [
        v.reopening.requestedByPersonId,
        ...v.signatures.map((s) => s.signerPersonId),
      ]),
    );
    const me = authz.actor.personId;
    return views.map(({ reopening: r, signatures, sha256 }) => ({
      id: r.id,
      fiscalYearId: r.fiscalYearId,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      reason: r.reason,
      status: r.status,
      requiredSignatures: r.requiredSignatures,
      requiresAuditor: r.requiresAuditor,
      approvals: signatures.filter((s) => s.decision === "approve").length,
      requestedBy: r.requestedByPersonId ? (persons.get(r.requestedByPersonId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      sha256,
      signatures: signatures.map((s) => ({
        person: persons.get(s.signerPersonId) ?? null,
        role: s.role,
        decision: s.decision,
        signedAt: s.signedAt?.toISOString() ?? null,
        level: s.level,
        provider: s.provider,
        mine: s.signerPersonId === me,
      })),
      canSign:
        r.status === "pending" &&
        r.expiresAt.getTime() > Date.now() &&
        signatures.some((s) => s.signerPersonId === me && s.signedAt === null),
    }));
  }
}

function toAdoption(r: AdoptionRow, persons: Map<string, PersonSummary>): FiscalYearAdoption {
  return {
    id: r.id,
    fiscalYearId: r.fiscalYearId,
    body: r.body,
    adoptedOn: r.adoptedOn,
    eventId: r.eventId,
    decisionId: r.decisionId,
    minutesDocumentId: r.minutesDocumentId,
    auditReportDocumentId: r.auditReportDocumentId,
    discharge: r.discharge,
    recordedBy: r.recordedByPersonId ? (persons.get(r.recordedByPersonId) ?? null) : null,
    recordedAt: r.createdAt.toISOString(),
    supersededAt: r.supersededAt?.toISOString() ?? null,
  };
}
