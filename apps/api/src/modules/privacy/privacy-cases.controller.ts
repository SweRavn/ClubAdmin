// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data (P3.31 part A, ADR 0091): the asker's own,
// and the list of whoever answers them at the club. The public form is with
// the club's public page. People go through the PersonPresenter; a protected
// person is "a member" until the reader has opened the case.

import {
  type AnswerPrivacyCaseInput,
  AnswerPrivacyCaseSchema,
  type AskPrivacyQuestionInput,
  AskPrivacyQuestionSchema,
  type ClosePrivacyCaseInput,
  ClosePrivacyCaseSchema,
  ClubParamsSchema,
  type MyPrivacyCase,
  type MyPrivacyCasePage,
  MyPrivacyCasePageSchema,
  MyPrivacyCaseSchema,
  type PageQuery,
  PageQuerySchema,
  type PersonSummary,
  type PrivacyCase,
  type PrivacyCaseDetail,
  PrivacyCaseDetailSchema,
  type PrivacyCasePage,
  PrivacyCasePageSchema,
  type PrivacyCaseParams,
  PrivacyCaseParamsSchema,
  type PrivacyCasePerson,
  privacyCaseReference,
  type PrivacyCasesQuery,
  PrivacyCasesQuerySchema,
  PrivacyContactParamsSchema,
  type PrivacyMessagePage,
  PrivacyMessagePageSchema,
  type PrivacyOverview,
  PrivacyOverviewSchema,
  type SetPrivacyOfficerInput,
  SetPrivacyOfficerSchema,
  type WritePrivacyMessageInput,
  WritePrivacyMessageSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { RolesService } from "../roles/index.ts";
import {
  type AskedCaseRow,
  type CaseMessage,
  type CaseRow,
  type HandledCaseRow,
  type MessagePageView,
  PrivacyCasesService,
} from "./privacy-cases.service.ts";

const TAGS = ["privacy"];
const EmptySchema = z.object({}).openapi("Empty");
const LIST = { permission: "club.privacy.cases.manage", resource: "club" } as const;
const ASK = { permission: "club.privacy.cases.ask", resource: "club" } as const;
const HANDLE = { permission: "privacy_case.handle", resource: "privacy_case" } as const;
const FOLLOW = { permission: "privacy_case.follow", resource: "privacy_case" } as const;
/** A club whose access is limited still answers for the data it keeps. */
const clubAccess = "export" as const;
/** Per address, besides the day's limit per person. */
const ASK_LIMIT = { max: 20, timeWindowMs: 60 * 60_000 };
const MessagesQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
type MessagesQuery = z.infer<typeof MessagesQuerySchema>;

type People = Map<string, PersonSummary>;

@Controller()
export class PrivacyCasesController {
  private readonly cases: PrivacyCasesService;
  private readonly roles: RolesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    cases: PrivacyCasesService,
    roles: RolesService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.cases = cases;
    this.roles = roles;
    this.people = people;
    this.presenter = presenter;
  }

  /** The people the reader may see now; `opened`: also when protected, after opening the case. */
  private async peopleOf(
    authz: RequestAuthorization,
    clubId: string | null,
    ids: Iterable<string | null>,
    opened: ReadonlySet<string> = new Set(),
  ): Promise<People> {
    const unique = [...new Set(ids)].filter((id) => id !== null);
    if (unique.length === 0) return new Map();
    const rows = (await this.people.chatPeople(unique)).filter((p) => !p.erased);
    const shown = await this.presenter.present(authz, clubId, rows, { alsoVisible: opened });
    return new Map(shown.map((p) => [p.id, p]));
  }

  // --- The asker's own ------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/my-cases",
    summary: "Ask the club about one's own data, or a child's one may act for",
    tags: TAGS,
    access: ASK,
    request: { params: ClubParamsSchema, body: AskPrivacyQuestionSchema },
    response: MyPrivacyCaseSchema,
    status: 201,
    rateLimit: ASK_LIMIT,
    clubAccess,
  })
  async ask(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: AskPrivacyQuestionInput,
  ): Promise<MyPrivacyCase> {
    const me = authz.actor.personId;
    const subject = body.subjectPersonId ?? me;
    if (subject !== me && !authz.actor.isFullGuardianOf(subject)) {
      throw new ProblemError("not-found");
    }
    const row = await this.cases.ask(tenantContext(authz, params.clubId), subject, body);
    return (await this.asked(authz, [{ ...row, openedAt: null }]))[0]!;
  }

  @Endpoint({
    method: "GET",
    path: "me/privacy-cases",
    summary: "What I have asked my clubs about personal data, the latest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: PageQuerySchema },
    response: MyPrivacyCasePageSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<MyPrivacyCasePage> {
    if (authz.actor.onBehalfOf) return { items: [], nextCursor: null };
    const subjects = [
      authz.actor.personId,
      ...authz.actor.relationships.wards
        .map((w) => w.personId)
        .filter((id) => authz.actor.isFullGuardianOf(id)),
    ];
    const page = await this.cases.asked(authz.context, subjects, query);
    return {
      items: await this.asked(
        authz,
        page.items.map((row) => ({ ...row, openedAt: null })),
      ),
      nextCursor: page.nextCursor,
    };
  }

  private async asked(
    authz: RequestAuthorization,
    rows: readonly AskedCaseRow[],
  ): Promise<MyPrivacyCase[]> {
    const names = await this.cases.clubNames(rows.map((r) => r.clubId));
    const children = rows.map((r) =>
      r.subjectPersonId === authz.actor.personId ? null : r.subjectPersonId,
    );
    const people = await this.peopleOf(authz, null, children);
    return rows.map((r, i) => ({
      id: r.id,
      reference: privacyCaseReference(r.id),
      club: { id: r.clubId, name: names.get(r.clubId) ?? "" },
      kind: r.kind,
      state: r.state,
      outcome: r.outcome,
      handledBy: r.handledBy,
      subject: people.get(children[i] ?? "") ?? null,
      askedAt: r.askedAt.toISOString(),
      dueAt: r.dueAt.toISOString(),
      openedAt: r.openedAt?.toISOString() ?? null,
      closedAt: r.closedAt?.toISOString() ?? null,
    }));
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/my-cases/:caseId",
    summary: "One of my questions to the club",
    tags: TAGS,
    access: FOLLOW,
    request: { params: PrivacyCaseParamsSchema },
    response: MyPrivacyCaseSchema,
    clubAccess,
  })
  async myCase(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
  ): Promise<MyPrivacyCase> {
    const row = await this.cases.askedCase(tenantContext(authz, params.clubId), params.caseId);
    return (await this.asked(authz, [row]))[0]!;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/my-cases/:caseId/messages",
    summary: "The conversation about my question, the latest first",
    tags: TAGS,
    access: FOLLOW,
    request: { params: PrivacyCaseParamsSchema, query: MessagesQuerySchema },
    response: PrivacyMessagePageSchema,
    clubAccess,
  })
  async myMessages(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
    @Query() query: MessagesQuery,
  ): Promise<PrivacyMessagePage> {
    const page = await this.cases.askedMessages(
      tenantContext(authz, params.clubId),
      params.caseId,
      query,
    );
    // Who answered is the role, unless they chose to show their name.
    return this.messages(authz, params.clubId, page, (m) => m.fromClub && m.showsName);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/my-cases/:caseId/messages",
    summary: "Write in the conversation about my question; an answered one waits again",
    tags: TAGS,
    access: FOLLOW,
    request: { params: PrivacyCaseParamsSchema, body: WritePrivacyMessageSchema },
    response: EmptySchema,
    status: 201,
    rateLimit: { max: 60, timeWindowMs: 60 * 60_000 },
    clubAccess,
  })
  async write(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
    @Body() body: WritePrivacyMessageInput,
  ) {
    await this.cases.writeAsAsker(tenantContext(authz, params.clubId), params.caseId, body.text);
    return {};
  }

  private async messages(
    authz: RequestAuthorization,
    clubId: string,
    page: MessagePageView,
    named: (m: CaseMessage) => boolean,
  ): Promise<PrivacyMessagePage> {
    const people = await this.peopleOf(
      authz,
      clubId,
      page.items.map((m) => (named(m) ? m.authorPersonId : null)),
    );
    return {
      items: page.items.map((m) => ({
        id: m.id,
        from: m.fromClub ? ("club" as const) : ("asker" as const),
        text: m.text,
        author: named(m) ? (people.get(m.authorPersonId ?? "") ?? null) : null,
        createdAt: m.createdAt.toISOString(),
        emailed: m.emailed,
      })),
      nextCursor: page.nextCursor,
    };
  }

  // --- The club's -----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/overview",
    summary: "Who answers questions about personal data, how many wait and who the authority is",
    tags: TAGS,
    access: LIST,
    request: { params: ClubParamsSchema },
    response: PrivacyOverviewSchema,
    clubAccess,
  })
  async overview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<PrivacyOverview> {
    const { clubId } = params;
    const o = await this.cases.overview(tenantContext(authz, clubId));
    const people = await this.peopleOf(
      authz,
      clubId,
      o.contacts.map((c) => c.personId),
    );
    const manages =
      authz.actor.holds("club.roles.manage", clubId) ||
      authz.actor.holds("club.managers.claim", clubId);
    return {
      contacts: o.contacts.map((c) => ({
        person: people.get(c.personId) ?? null,
        officer: c.officer,
        conflicts: c.conflicts,
      })),
      canChoose: authz.actor.holds("club.roles.manage", clubId),
      waiting: o.waiting,
      late: o.late,
      // Not for a contact: the number would tell of a case about themselves.
      clubLate: manages && !o.viewerIsContact ? o.clubLate : null,
      authority: o.authority,
      publicForm: o.publicSlug ? `/c/${o.publicSlug}/privacy/ask` : null,
    };
  }

  private caseOf(row: HandledCaseRow, people: People): PrivacyCase {
    const who = (id: string | null): PrivacyCasePerson => {
      const person = people.get(id ?? "") ?? null;
      return { kind: person ? "person" : "hidden", person };
    };
    return {
      id: row.id,
      reference: privacyCaseReference(row.id),
      kind: row.kind,
      state: row.state,
      outcome: row.outcome,
      handledBy: row.handledBy,
      asker:
        row.askerKind === "outsider"
          ? { kind: "outsider", person: null }
          : who(row.askedByPersonId),
      subject: row.subjectPersonId === row.askedByPersonId ? null : who(row.subjectPersonId),
      askedAt: row.askedAt.toISOString(),
      dueAt: row.dueAt.toISOString(),
      late: row.state === "waiting" && row.dueAt.getTime() < Date.now(),
      opened: row.opened,
      closedAt: row.closedAt?.toISOString() ?? null,
    };
  }

  /** The people of each case, a protected one only of a case the reader has opened. */
  private async casesOf(
    authz: RequestAuthorization,
    clubId: string,
    rows: readonly HandledCaseRow[],
  ): Promise<PrivacyCase[]> {
    const idsOf = (list: readonly CaseRow[]) =>
      list.flatMap((r) => [r.askedByPersonId, r.subjectPersonId]);
    const open = rows.filter((r) => r.opened);
    const shut = rows.filter((r) => !r.opened);
    const opened = new Set(idsOf(open).filter((id) => id !== null));
    const inOpen = await this.peopleOf(authz, clubId, opened, opened);
    // Somebody protected may have asked twice: the case not opened names nobody.
    const inShut = await this.peopleOf(authz, clubId, idsOf(shut));
    return rows.map((r) => this.caseOf(r, r.opened ? inOpen : inShut));
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/cases",
    summary:
      "The questions the reader answers: waiting ones by their last day, others the latest first",
    tags: TAGS,
    access: LIST,
    request: { params: ClubParamsSchema, query: PrivacyCasesQuerySchema },
    response: PrivacyCasePageSchema,
    clubAccess,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: PrivacyCasesQuery,
  ): Promise<PrivacyCasePage> {
    const page = await this.cases.handled(tenantContext(authz, params.clubId), query);
    return {
      items: await this.casesOf(authz, params.clubId, page.items),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/cases/:caseId",
    summary: "A question: its kind and last day, and who asked when the reader has opened it",
    tags: TAGS,
    access: HANDLE,
    request: { params: PrivacyCaseParamsSchema },
    response: PrivacyCaseDetailSchema,
    clubAccess,
  })
  async detail(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
  ): Promise<PrivacyCaseDetail> {
    const row = await this.cases.handledCase(tenantContext(authz, params.clubId), params.caseId);
    const [summary] = await this.casesOf(authz, params.clubId, [row]);
    return {
      ...summary!,
      email: row.email,
      askedByChild: row.opened && row.askedByChild,
      guardianMayAct: row.opened ? row.guardianMayAct : null,
      canSendToManagers: row.canSendToManagers,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/cases/:caseId/open",
    summary: "Open a question to read it; recorded, and a protected person is told",
    tags: TAGS,
    access: HANDLE,
    request: { params: PrivacyCaseParamsSchema },
    response: EmptySchema,
    clubAccess,
  })
  async open(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
  ) {
    await this.cases.open(tenantContext(authz, params.clubId), params.caseId);
    return {};
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/cases/:caseId/messages",
    summary: "The conversation of a question the reader has opened, the latest first",
    tags: TAGS,
    access: HANDLE,
    request: { params: PrivacyCaseParamsSchema, query: MessagesQuerySchema },
    response: PrivacyMessagePageSchema,
    clubAccess,
  })
  async handledMessages(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
    @Query() query: MessagesQuery,
  ): Promise<PrivacyMessagePage> {
    const page = await this.cases.handledMessages(
      tenantContext(authz, params.clubId),
      params.caseId,
      query,
    );
    return this.messages(authz, params.clubId, page, (m) => m.fromClub);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/cases/:caseId/messages",
    summary: "Answer a question; somebody without an account gets it by email",
    tags: TAGS,
    access: HANDLE,
    request: { params: PrivacyCaseParamsSchema, body: AnswerPrivacyCaseSchema },
    response: EmptySchema,
    status: 201,
    clubAccess,
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
    @Body() body: AnswerPrivacyCaseInput,
  ) {
    await this.cases.answer(tenantContext(authz, params.clubId), params.caseId, body);
    return {};
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/cases/:caseId/close",
    summary: "Close an answered question, or one that is not needed any more",
    tags: TAGS,
    access: HANDLE,
    request: { params: PrivacyCaseParamsSchema, body: ClosePrivacyCaseSchema },
    response: EmptySchema,
    clubAccess,
  })
  async close(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
    @Body() body: ClosePrivacyCaseInput,
  ) {
    await this.cases.close(tenantContext(authz, params.clubId), params.caseId, body.outcome);
    return {};
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/cases/:caseId/to-managers",
    summary: "Pass a question about the contact to the club managers",
    tags: TAGS,
    access: HANDLE,
    request: { params: PrivacyCaseParamsSchema },
    response: EmptySchema,
    clubAccess,
  })
  async toManagers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PrivacyCaseParams,
  ) {
    await this.cases.sendToManagers(tenantContext(authz, params.clubId), params.caseId);
    return {};
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/privacy/contacts/:personId",
    summary: "Choose whether a data protection contact is the club's appointed officer",
    tags: TAGS,
    access: { permission: "club.roles.manage", resource: "club" },
    request: { params: PrivacyContactParamsSchema, body: SetPrivacyOfficerSchema },
    response: EmptySchema,
  })
  async setOfficer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; personId: string },
    @Body() body: SetPrivacyOfficerInput,
  ) {
    await this.roles.setDataProtectionOfficer(
      tenantContext(authz, params.clubId),
      params.personId,
      body.officer,
    );
    return {};
  }
}
