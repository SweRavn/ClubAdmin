// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D, ADR 0084, part D). A club writes to the
// support; an operator with `support` takes the case, answers and closes it.
// With the club's access (a case, 1, 24 or 72 hours, for the one who handles
// it) an operator opens four views and nothing else. Each opening is written
// in the club's log before anything is read, and the access is asked for in
// the database every time, never from a cache.

import {
  type ActorContext,
  audit,
  type Database,
  operatorActions,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type CreateSupportCaseInput,
  type OperatorNote,
  type OpsSupportCase,
  type OpsSupportCasePage,
  type OpsSupportCasesQuery,
  type OpsSupportReplyInput,
  type PageQuery,
  SUPPORT_OPEN_CASES_MAX,
  type SupportAccessHours,
  type SupportCase,
  type SupportCasePage,
  type SupportGroupsView,
  supportPagePath,
  type SupportRolesView,
  type SupportSettingsView,
  type SupportView,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import { operatorTenant } from "../authorization/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { GroupsService } from "../groups/index.ts";
import type { MembersService } from "../members/index.ts";
import type { PeopleService } from "../people/index.ts";
import type { ClubRolesService } from "../roles/index.ts";
import * as repo from "./support.repository.ts";

export interface SupportDependencies {
  encryption: FieldEncryption;
  clubs: ClubsService;
  groups: GroupsService;
  members: MembersService;
  people: PeopleService;
  roles: ClubRolesService;
  /** What the installation runs; a case says which version it was about. */
  version: string;
}

export interface SupportCaseText {
  caseId: string;
  subject: string | null;
  body: string;
  at: string;
}

const RESOURCE = "support_case";
const VIEW_PAGE = 50;
const subjectAad = (caseId: string) => `support_cases:${caseId}`;
const messageAad = (id: string) => `support_case_messages:${id}`;
const noteAad = (id: string) => `support_case_notes:${id}`;

export class SupportService {
  private readonly db: Database;
  private readonly deps: SupportDependencies;

  constructor(db: Database, deps: SupportDependencies) {
    this.db = db;
    this.deps = deps;
  }

  private seal(tx: Tx, text: string, aad: string): Promise<string> {
    return this.deps.encryption.encrypt(tx, null, text, aad);
  }
  private async unseal(tx: Tx, sealed: string | null, aad: string): Promise<string | null> {
    return sealed === null ? null : this.deps.encryption.decrypt(tx, sealed, aad);
  }
  private async summary(tx: Tx, row: repo.CaseRow) {
    const { id, status, createdAt, statusSince } = row;
    const subject = await this.unseal(tx, row.subjectSealed, subjectAad(id));
    return { id, subject, status, createdAt, statusSince };
  }
  private async messages(tx: Tx, caseId: string) {
    const messages = [];
    for (const { bodySealed, ...m } of await repo.messages(tx, caseId)) {
      messages.push({ ...m, body: await this.unseal(tx, bodySealed, messageAad(m.id)) });
    }
    return messages;
  }
  private async addMessage(
    tx: Tx,
    values: { caseId: string; clubId: string; by: string; fromSupport: boolean; body: string },
  ): Promise<string> {
    const id = uuidv7();
    const { body, ...rest } = values;
    const bodySealed = await this.seal(tx, body, messageAad(id));
    if (!(await repo.insertMessage(tx, { id, ...rest, bodySealed }))) {
      throw new DomainError("support_case_full");
    }
    return id;
  }
  private changed(tx: Tx, clubId: string, caseId: string, ref: string, to: "support" | "club") {
    return outbox.publish(tx, "support.case.changed", { clubId, caseId, ref, to });
  }

  // --- The club -----------------------------------------------------------------------------

  list(context: TenantContext, page: PageQuery): Promise<SupportCasePage> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.casesOfClub(tx, context.clubId, { ...page, limit: page.limit + 1 });
      const shown = rows.slice(0, page.limit);
      const items: SupportCasePage["items"] = [];
      for (const row of shown) {
        items.push({ ...(await this.summary(tx, row)), accessUntil: row.accessUntil });
      }
      return {
        items,
        nextCursor: rows.length > page.limit ? shown.at(-1)!.id : null,
      };
    });
  }

  case(context: TenantContext, caseId: string): Promise<SupportCase> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findCase(tx, context.clubId, caseId);
      if (!row) throw new DomainError("not_found");
      return {
        ...(await this.summary(tx, row)),
        accessUntil: row.accessUntil,
        page: row.page,
        version: row.version,
        handler: row.handler,
        messages: await this.messages(tx, caseId),
        reads: await repo.reads(tx, context.clubId, caseId),
      };
    });
  }

  create(context: TenantContext, input: CreateSupportCaseInput): Promise<string> {
    const by = actorPersonId(context);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      if ((await repo.openCasesOfClub(tx, clubId)) >= SUPPORT_OPEN_CASES_MAX) {
        throw new DomainError("support_cases_too_many");
      }
      const id = uuidv7();
      await repo.insertCase(tx, {
        id,
        clubId,
        by,
        subjectSealed: await this.seal(tx, input.subject, subjectAad(id)),
        page: supportPagePath(input.page),
        version: this.deps.version,
      });
      const message = await this.addMessage(tx, {
        caseId: id,
        clubId,
        by,
        fromSupport: false,
        body: input.body,
      });
      await audit.record(tx, {
        action: "support.case.created",
        resourceType: RESOURCE,
        resourceId: id,
      });
      await this.changed(tx, clubId, id, message, "support");
      return id;
    });
  }

  /** The case as the club may change it now. */
  private async ownOpenCase(tx: Tx, clubId: string, caseId: string): Promise<repo.CaseRow> {
    const row = await repo.lockCase(tx, clubId, caseId);
    if (!row) throw new DomainError("not_found");
    if (row.status === "closed") throw new DomainError("support_case_closed");
    return row;
  }

  answerFromClub(context: TenantContext, caseId: string, body: string): Promise<void> {
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      const row = await this.ownOpenCase(tx, clubId, caseId);
      const by = actorPersonId(context);
      const id = await this.addMessage(tx, { caseId, clubId, by, fromSupport: false, body });
      if (row.status !== "open") await repo.setStatus(tx, caseId, "open");
      await audit.record(tx, {
        action: "support.case.answered",
        resourceType: RESOURCE,
        resourceId: caseId,
      });
      await this.changed(tx, clubId, caseId, id, "support");
    });
  }

  closeFromClub(context: TenantContext, caseId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.ownOpenCase(tx, context.clubId, caseId);
      await repo.endAccess(tx, caseId, actorPersonId(context));
      await repo.setStatus(tx, caseId, "closed");
      await audit.record(tx, {
        action: "support.case.closed",
        resourceType: RESOURCE,
        resourceId: caseId,
        changedFields: ["status"],
      });
    });
  }

  giveAccess(context: TenantContext, caseId: string, hours: SupportAccessHours): Promise<void> {
    const { clubId } = context;
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const { handledBy } = await this.ownOpenCase(tx, clubId, caseId);
      await repo.endAccess(tx, caseId, by);
      const id = uuidv7();
      await repo.insertAccess(tx, { id, clubId, caseId, by, handledBy, hours });
      await audit.record(tx, {
        action: "support.access.given",
        resourceType: RESOURCE,
        resourceId: caseId,
        changedFields: ["expires_at"],
      });
      await this.changed(tx, clubId, caseId, id, "support");
    });
  }

  /** At once: the next request of the support finds no access. Fine when there is none. */
  takeAccessBack(context: TenantContext, caseId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.lockCase(tx, context.clubId, caseId);
      if (!row) throw new DomainError("not_found");
      if ((await repo.endAccess(tx, caseId, actorPersonId(context))) === 0) return;
      await audit.record(tx, {
        action: "support.access.revoked",
        resourceType: RESOURCE,
        resourceId: caseId,
        changedFields: ["revoked_at"],
      });
    });
  }

  // --- The operators --------------------------------------------------------------------------

  opsList(operator: ActorContext, query: OpsSupportCasesQuery): Promise<OpsSupportCasePage> {
    const me = actorPersonId(operator);
    return this.db.withActor(operator, async (tx) => {
      const rows = await repo.casesForOperators(tx, {
        closed: !!query.closed,
        cursor: query.cursor,
        limit: query.limit + 1,
      });
      const shown = rows.slice(0, query.limit);
      const items: OpsSupportCasePage["items"] = [];
      for (const row of shown) {
        const { clubId, clubName, handler, handledBy } = row;
        const mine = handledBy === me;
        items.push({ ...(await this.summary(tx, row)), clubId, clubName, handler, mine });
      }
      return {
        items,
        nextCursor: rows.length > query.limit ? shown.at(-1)!.id : null,
      };
    });
  }

  /** The club of a case, to act in its scope. */
  private async tenantOf(operator: ActorContext, caseId: string): Promise<TenantContext> {
    const clubId = await this.db.withActor(operator, (tx) => repo.clubOfCase(tx, caseId));
    if (!clubId) throw new DomainError("not_found");
    return operatorTenant(operator, clubId);
  }

  async opsCase(operator: ActorContext, caseId: string): Promise<OpsSupportCase> {
    const tenant = await this.tenantOf(operator, caseId);
    const me = actorPersonId(operator);
    return this.db.withTenant(tenant, async (tx) => {
      const row = await repo.findCase(tx, tenant.clubId, caseId);
      if (!row) throw new DomainError("not_found");
      const mine = row.handledBy === me;
      const notes = [];
      for (const { bodySealed, ...n } of await repo.notes(tx, caseId)) {
        notes.push({ ...n, body: await this.unseal(tx, bodySealed, noteAad(n.id)) });
      }
      return {
        ...(await this.summary(tx, row)),
        accessUntil: row.accessUntil,
        page: row.page,
        version: row.version,
        clubId: row.clubId,
        clubName: row.clubName,
        handler: row.handler,
        mine,
        messages: await this.messages(tx, caseId),
        notes,
      };
    });
  }

  /** An operator's action on a case: the club reads the explanation, the operators the reason. */
  private async operatorActs(
    operator: ActorContext,
    caseId: string,
    action: "support.case.taken" | "support.case.answered" | "support.case.closed",
    note: OperatorNote,
    act: (tx: Tx, row: repo.CaseRow, me: string) => Promise<void>,
  ): Promise<void> {
    const tenant = await this.tenantOf(operator, caseId);
    const me = actorPersonId(operator);
    await this.db.withTenant(tenant, async (tx) => {
      const row = await this.ownOpenCase(tx, tenant.clubId, caseId);
      if (action !== "support.case.taken" && row.handledBy !== me) {
        throw new DomainError("support_case_not_yours");
      }
      const { explanation } = note;
      await operatorActions.explain(tx, { explanation });
      await act(tx, row, me);
      const what = { action, resourceType: RESOURCE, resourceId: caseId };
      await audit.record(tx, what);
      await operatorActions.record(tx, { ...what, reason: note.reason, explanation });
    });
  }

  /**
   * Takes a case, or takes it over. Access the club gave whoever handled it
   * before does not come along; nobody handles a case they wrote themselves.
   */
  take(operator: ActorContext, caseId: string, note: OperatorNote): Promise<void> {
    return this.operatorActs(operator, caseId, "support.case.taken", note, async (tx, row, me) => {
      if (row.createdBy === me) throw new DomainError("operator_not_self");
      if (row.handledBy === me) throw new DomainError("support_case_yours");
      await repo.setHandler(tx, caseId, me);
    });
  }

  answer(operator: ActorContext, caseId: string, input: OpsSupportReplyInput): Promise<void> {
    return this.operatorActs(
      operator,
      caseId,
      "support.case.answered",
      input,
      async (tx, { clubId }, by) => {
        const { body } = input;
        const id = await this.addMessage(tx, { caseId, clubId, by, fromSupport: true, body });
        await repo.setStatus(tx, caseId, "waiting");
        await this.changed(tx, clubId, caseId, id, "club");
      },
    );
  }

  close(operator: ActorContext, caseId: string, note: OperatorNote): Promise<void> {
    return this.operatorActs(operator, caseId, "support.case.closed", note, async (tx, row) => {
      await repo.setStatus(tx, caseId, "closed");
      await this.changed(tx, row.clubId, caseId, caseId, "club");
    });
  }

  /** For the operators only: outside the club's scope, so the club's log has no event of it. */
  note(operator: ActorContext, caseId: string, body: string): Promise<void> {
    return this.db.withActor(operator, async (tx) => {
      if (!(await repo.clubOfCase(tx, caseId))) throw new DomainError("not_found");
      const id = uuidv7();
      const bodySealed = await this.seal(tx, body, noteAad(id));
      const by = actorPersonId(operator);
      if (!(await repo.insertNote(tx, { id, caseId, by, bodySealed }))) {
        throw new DomainError("support_case_full");
      }
      await audit.record(tx, {
        action: "support.case.noted",
        resourceType: RESOURCE,
        resourceId: caseId,
      });
    });
  }

  // --- What the access opens --------------------------------------------------------------------

  /**
   * The caller may open this view now: they handle the case and its access is
   * open. Written in the club's log, with what the support calls the caller,
   * before anything is read.
   */
  private async open(
    operator: ActorContext,
    caseId: string,
    view: SupportView,
  ): Promise<TenantContext> {
    const tenant = await this.tenantOf(operator, caseId);
    await this.db.withTenant(tenant, async (tx) => {
      const row = await repo.findCase(tx, tenant.clubId, caseId);
      if (!row) throw new DomainError("not_found");
      if (row.handledBy !== actorPersonId(operator) || !row.accessUntil) {
        throw new DomainError("support_access_missing");
      }
      await operatorActions.explain(tx, { explanation: row.handler ?? "?" });
      await audit.record(tx, {
        action: `support.access.${view}_read`,
        resourceType: RESOURCE,
        resourceId: caseId,
      });
    });
    return tenant;
  }

  async settings(operator: ActorContext, caseId: string): Promise<SupportSettingsView> {
    const club = await this.deps.clubs.getClub(await this.open(operator, caseId, "settings"));
    return {
      name: club.name,
      country: club.country,
      locale: club.defaultLocale,
      timeZone: club.timeZone,
      status: club.status,
      accessState: club.accessState,
      joinPolicy: club.joinPolicy,
    };
  }

  async groups(
    operator: ActorContext,
    caseId: string,
    cursor: string | undefined,
  ): Promise<SupportGroupsView> {
    const tenant = await this.open(operator, caseId, "groups");
    const page = { cursor, limit: VIEW_PAGE, includeArchived: true };
    const { items, nextCursor } = await this.deps.groups.listGroups(tenant, page);
    return {
      items: items.map((g) => ({
        id: g.id,
        name: g.name,
        kind: g.kind,
        parentId: g.parentGroupId,
        archived: g.archivedAt !== null,
      })),
      nextCursor,
    };
  }

  async roles(operator: ActorContext, caseId: string): Promise<SupportRolesView> {
    const roles = await this.deps.roles.rolesOfClub(await this.open(operator, caseId, "roles"));
    return {
      items: roles.map((r) => ({
        id: r.id,
        names: r.names,
        key: r.templateKey,
        scope: r.scope,
        permissions: r.permissions,
        holders: r.holderCount,
      })),
    };
  }

  /** Rows for the presenter; the database leaves protected people out. */
  async members(operator: ActorContext, caseId: string, cursor: string | undefined) {
    const tenant = await this.open(operator, caseId, "members");
    const { items, nextCursor } = await this.deps.members.registerPage(tenant, {
      filter: {},
      sort: "name",
      order: "asc",
      cursor,
      limit: VIEW_PAGE,
    });
    const people = await this.deps.people.summaries(
      tenant,
      items.map((r) => r.personId),
    );
    return { clubId: tenant.clubId, items, people, nextCursor };
  }

  // --- The person's own data --------------------------------------------------------------------

  /** What a person wrote to the support in a club (their export). */
  async writtenByInTx(tx: Tx, clubId: string, personId: string): Promise<SupportCaseText[]> {
    const texts: SupportCaseText[] = [];
    for (const m of await repo.writtenBy(tx, clubId, personId)) {
      texts.push({
        caseId: m.caseId,
        subject: await this.unseal(tx, m.subjectSealed, subjectAad(m.caseId)),
        body: (await this.unseal(tx, m.bodySealed, messageAad(m.messageId))) ?? "",
        at: m.at,
      });
    }
    return texts;
  }
}
