// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data (P3.31 part A, ADR 0091): a member, a
// guardian or somebody without an account asks the club; the data protection
// contact answers, or the club managers when nobody is appointed or the
// question is about the contact (app.privacy_case_handlers decides, for the
// list, the reminders and every access alike).
//
// - What is written and an outsider's address are sealed with the club's key
//   and opened here only. Nothing of it reaches events, notices, logs or the
//   audit log.
// - Somebody at the club opens a case before reading it. That is audited, and
//   a person with a protected identity is told and named only then.
// - Texts from outside are plain text: control and direction characters are
//   taken out, and nothing is ever made into a link or markup.

import { ageOn, getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import type { Locale } from "@laganda/i18n";
import { sealOutgoingEmail } from "@laganda/server-kit/notifications";
import {
  type AnswerPrivacyCaseInput,
  AnswerPrivacyCaseSchema,
  type AskPrivacyQuestionInput,
  type AskPrivacyQuestionPubliclyInput,
  AskPrivacyQuestionPubliclySchema,
  AskPrivacyQuestionSchema,
  OFFICER_CONFLICTS,
  type OfficerConflict,
  PRIVACY_CASE_MESSAGES_MAX,
  PRIVACY_CASES_FROM_OUTSIDE_DAY,
  PRIVACY_CASES_PER_PERSON_DAY,
  type PrivacyAuthority,
  type PrivacyCaseOutcome,
  type PrivacyCasesQuery,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { Club, ClubsService } from "../clubs/index.ts";
import type { RolesService } from "../roles/index.ts";
import * as repo from "./privacy-cases.repository.ts";

export type { AskedCaseRow, CaseRow, HandledCaseRow } from "./privacy-cases.repository.ts";

export interface CaseMessage {
  id: string;
  fromClub: boolean;
  authorPersonId: string | null;
  showsName: boolean;
  text: string;
  createdAt: Date;
  /** An answer by email: whether it has gone; null otherwise. */
  emailed: boolean | null;
}

export interface MessagePageView {
  items: CaseMessage[];
  nextCursor: string | null;
}

export interface HandledCase extends repo.HandledCaseRow {
  email: string | null;
  canSendToManagers: boolean;
  askedByChild: boolean;
  guardianMayAct: boolean | null;
}

/** The seals name their row, so that one is not read as another's. */
const addressAad = (caseId: string) => `privacy_cases.address:${caseId}`;
const bodyAad = (messageId: string) => `privacy_case_messages.body:${messageId}`;

/** The audit log keeps cases about the contact apart: the contact reads that log (ADR 0091). */
const auditResource = (handledBy: repo.CaseRow["handledBy"]) =>
  handledBy === "managers" ? "privacy_case_managers" : "privacy_case";

/**
 * Plain text as people meant it: without control characters, and without the
 * ones that turn or hide text (a link could read as another).
 */
export function plainText(text: string): string {
  return (
    text
      .replaceAll(/\r\n?/g, "\n")
      // eslint-disable-next-line no-control-regex -- exactly those are taken out
      .replaceAll(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "")
      .replaceAll(/[\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, "")
      .replaceAll(/\n{4,}/g, "\n\n\n")
      .trim()
  );
}

function authorityOf(club: Pick<Club, "country">): PrivacyAuthority {
  const { authority, answerMonths } = getCountryPack(
    isSupportedCountry(club.country) ? club.country : "SE",
  ).dataProtection;
  return { ...authority, answerMonths };
}

const dueOf = (club: Pick<Club, "country" | "timeZone">): repo.Due => ({
  months: authorityOf(club).answerMonths,
  timeZone: club.timeZone,
});

export class PrivacyCasesService {
  private readonly db: Database;
  private readonly deps: {
    clubs: ClubsService;
    roles: RolesService;
    encryption: FieldEncryption;
    /** NOTIFICATION_TOKEN_KEY: hands an answer to an outsider to the worker, sealed. */
    tokenKey?: string | undefined;
  };

  constructor(db: Database, deps: PrivacyCasesService["deps"]) {
    this.db = db;
    this.deps = deps;
  }

  // --- Asking ---------------------------------------------------------------------------

  /** A member or a guardian asks; `subject` is the asker or a child they act for (the caller checked). */
  ask(
    context: TenantContext,
    subject: string,
    input: AskPrivacyQuestionInput,
  ): Promise<repo.CaseRow> {
    const asker = actorPersonId(context);
    const data = parseInput(AskPrivacyQuestionSchema, input);
    return this.db.withTenant(context, (tx) =>
      this.createInTx(tx, context.clubId, {
        ...data,
        asker,
        subject,
        email: null,
        locale: null,
      }),
    );
  }

  /**
   * Somebody without an account asks through the public form. The answer is the
   * same whoever has the address, and nothing is sent to it before the club
   * answers: the form tells nobody who is a member, and mails nobody.
   */
  askPublicly(
    clubId: string,
    locale: Locale,
    input: AskPrivacyQuestionPubliclyInput,
  ): Promise<repo.CaseRow> {
    const data = parseInput(AskPrivacyQuestionPubliclySchema, input);
    return this.db.withSystem("privacy:public-question", { clubId }, (tx) =>
      this.createInTx(tx, clubId, { ...data, asker: null, subject: null, locale }),
    );
  }

  private async createInTx(
    tx: Tx,
    clubId: string,
    question: {
      kind: repo.CaseRow["kind"];
      asker: string | null;
      subject: string | null;
      aboutContact: boolean;
      text: string;
      email: string | null;
      locale: Locale | null;
    },
  ): Promise<repo.CaseRow> {
    const { asker, subject, kind } = question;
    const text = this.textOf(question.text);
    await repo.lockAsking(tx, clubId, asker);
    const recent = await repo.countRecent(tx, clubId, asker);
    if (recent >= (asker ? PRIVACY_CASES_PER_PERSON_DAY : PRIVACY_CASES_FROM_OUTSIDE_DAY)) {
      throw new DomainError("privacy_case_limit");
    }
    const club = await this.deps.clubs.getClubInTx(tx, clubId);
    const route = await repo.routeOf(tx, clubId, asker, subject, question.aboutContact);
    if (!route.reaches) throw new DomainError("privacy_case_nobody");
    const id = uuidv7();
    const row = await repo.insertCase(
      tx,
      {
        ...{ id, clubId, kind, askedByPersonId: asker, subjectPersonId: subject },
        addressSealed: question.email
          ? await this.deps.encryption.encrypt(tx, clubId, question.email, addressAad(id))
          : null,
        locale: question.locale,
        handledBy: route.handledBy,
      },
      dueOf(club),
    );
    await this.writeInTx(tx, row, { author: asker, fromClub: false, showsName: false, text });
    await audit.record(tx, {
      action: "privacy_case.asked",
      resourceType: auditResource(row.handledBy),
      resourceId: id,
    });
    await outbox.publish(tx, "privacy_case.received", { clubId, caseId: id });
    return row;
  }

  private textOf(text: string): string {
    const plain = plainText(text);
    if (plain === "") throw new DomainError("invalid_input");
    return plain;
  }

  private async writeInTx(
    tx: Tx,
    row: Pick<repo.CaseRow, "id" | "clubId">,
    message: {
      author: string | null;
      fromClub: boolean;
      showsName: boolean;
      text: string;
      email?: string | null;
    },
  ): Promise<string> {
    const id = uuidv7();
    const { tokenKey, encryption } = this.deps;
    if (message.email && !tokenKey) throw new DomainError("privacy_case_no_email");
    await repo.insertMessage(tx, {
      ...{ id, clubId: row.clubId, caseId: row.id, fromClub: message.fromClub },
      authorPersonId: message.author,
      showsName: message.showsName,
      bodySealed: await encryption.encrypt(tx, row.clubId, message.text, bodyAad(id)),
      emailSealed:
        message.email && tokenKey
          ? sealOutgoingEmail(tokenKey, id, { to: message.email, text: message.text })
          : null,
    });
    return id;
  }

  /** What the person has asked, in every club: about themselves and the children they act for now. */
  asked(
    context: ActorContext,
    subjects: readonly string[],
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: repo.CaseRow[]; nextCursor: string | null }> {
    return this.db.withActor(context, async (tx) => {
      const rows = await repo.asked(tx, actorPersonId(context), subjects, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const items = rows.slice(0, page.limit);
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  /** The names of the clubs of one's own cases, also of a club one has left. */
  clubNames(clubIds: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(clubIds)];
    if (ids.length === 0) return Promise.resolve(new Map<string, string>());
    return this.db.withSystem("privacy:case-clubs", {}, async (tx) => {
      const clubs = await this.deps.clubs.findClubsInTx(tx, ids);
      return new Map(clubs.map((c) => [c.id, c.name] as const));
    });
  }

  /** One's own case; the endpoint's policy checked that it is. */
  async askedCase(context: TenantContext, caseId: string): Promise<repo.AskedCaseRow> {
    const row = await this.db.withTenant(context, (tx) =>
      repo.findAsked(tx, context.clubId, caseId),
    );
    if (!row) throw new DomainError("not_found");
    return row;
  }

  askedMessages(
    context: TenantContext,
    caseId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<MessagePageView> {
    return this.db.withTenant(context, (tx) => this.messagesInTx(tx, context.clubId, caseId, page));
  }

  /** The asker writes in the conversation: after an answer the case waits again, with a new last day. */
  async writeAsAsker(context: TenantContext, caseId: string, text: string): Promise<void> {
    const plain = this.textOf(text);
    await this.db.withTenant(context, async (tx) => {
      const row = await repo.findCase(tx, context.clubId, caseId, { lock: true });
      if (!row) throw new DomainError("not_found");
      await this.roomInTx(tx, row);
      await this.writeInTx(tx, row, {
        author: actorPersonId(context),
        fromClub: false,
        showsName: false,
        text: plain,
      });
      await audit.record(tx, {
        action: "privacy_case.asked_again",
        resourceType: auditResource(row.handledBy),
        resourceId: caseId,
      });
      // A case that waits already has its last day and its notice.
      if (row.state === "waiting") return;
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      await repo.askAgain(tx, caseId, dueOf(club));
      await outbox.publish(tx, "privacy_case.received", { clubId: context.clubId, caseId });
    });
  }

  private async roomInTx(tx: Tx, row: repo.CaseRow): Promise<void> {
    if ((await repo.countMessages(tx, row.clubId, row.id)) >= PRIVACY_CASE_MESSAGES_MAX) {
      throw new DomainError("privacy_case_full");
    }
  }

  private async messagesInTx(
    tx: Tx,
    clubId: string,
    caseId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<MessagePageView> {
    const rows = await repo.messages(tx, clubId, caseId, {
      cursor: page.cursor ?? null,
      limit: page.limit + 1,
    });
    const items: CaseMessage[] = [];
    for (const m of rows.slice(0, page.limit)) {
      items.push({
        id: m.id,
        fromClub: m.fromClub,
        authorPersonId: m.authorPersonId,
        showsName: m.showsName,
        text: await this.deps.encryption.decrypt(tx, m.bodySealed, bodyAad(m.id)),
        createdAt: m.createdAt,
        emailed: m.emailedAt ? true : m.emailSealed ? false : null,
      });
    }
    return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
  }

  // --- Answering ------------------------------------------------------------------------

  overview(context: TenantContext): Promise<{
    contacts: { personId: string; officer: boolean; conflicts: OfficerConflict[] }[];
    waiting: number;
    late: number;
    clubLate: number;
    viewerIsContact: boolean;
    authority: PrivacyAuthority;
    /** The club's address while its public page is open; null otherwise. */
    publicSlug: string | null;
  }> {
    const viewer = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      const contacts = await this.deps.roles.dataProtectionContactsInTx(tx, context.clubId);
      return {
        contacts: contacts.map((c) => ({
          personId: c.personId,
          officer: c.officer,
          conflicts: (Object.keys(OFFICER_CONFLICTS) as OfficerConflict[]).filter((key) =>
            c.permissions.includes(OFFICER_CONFLICTS[key]),
          ),
        })),
        ...(await repo.waitingCounts(tx, context.clubId, viewer)),
        authority: authorityOf(club),
        publicSlug: (await repo.isPublic(tx, club.slug)) ? club.slug : null,
      };
    });
  }

  handled(
    context: TenantContext,
    query: PrivacyCasesQuery,
  ): Promise<{ items: repo.HandledCaseRow[]; nextCursor: string | null }> {
    const viewer = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.handled(tx, context.clubId, viewer, {
        state: query.state,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  handledCase(context: TenantContext, caseId: string): Promise<HandledCase> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findHandled(tx, context.clubId, caseId, actorPersonId(context));
      if (!row) throw new DomainError("not_found");
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      const { askerBirthDate, ...rest } = row;
      const adult = getCountryPack(isSupportedCountry(club.country) ? club.country : "SE").ageRules
        .adultAge;
      return {
        ...rest,
        email:
          row.opened && row.addressSealed
            ? await this.deps.encryption.decrypt(tx, row.addressSealed, addressAad(row.id))
            : null,
        askedByChild: askerBirthDate !== null && ageOn(askerBirthDate) < adult,
      };
    });
  }

  /** Opens a case: from now the reader sees who and what. A protected person is told. */
  async open(context: TenantContext, caseId: string): Promise<void> {
    await this.db.withTenant(context, async (tx) => {
      const row = await repo.findCase(tx, context.clubId, caseId, { lock: true });
      if (!row) throw new DomainError("not_found");
      const first = await repo.noteOpened(tx, context.clubId, caseId, actorPersonId(context));
      if (!first) return;
      await audit.record(tx, {
        action: "privacy_case.opened",
        resourceType: auditResource(row.handledBy),
        resourceId: caseId,
      });
      const people = [row.askedByPersonId, row.subjectPersonId].filter((id) => id !== null);
      if (await repo.anyProtected(tx, context.clubId, people)) {
        await outbox.publish(tx, "privacy_case.opened", { clubId: context.clubId, caseId });
      }
    });
  }

  handledMessages(
    context: TenantContext,
    caseId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<MessagePageView> {
    return this.db.withTenant(context, async (tx) => {
      await this.openedInTx(tx, context, caseId);
      return this.messagesInTx(tx, context.clubId, caseId, page);
    });
  }

  private async openedInTx(tx: Tx, context: TenantContext, caseId: string): Promise<void> {
    if (!(await repo.hasOpened(tx, context.clubId, caseId, actorPersonId(context)))) {
      throw new DomainError("privacy_case_not_opened");
    }
  }

  /** Answers: a member in the conversation, an outsider by email. Optionally closes the case. */
  async answer(
    context: TenantContext,
    caseId: string,
    input: AnswerPrivacyCaseInput,
  ): Promise<void> {
    const data = parseInput(AnswerPrivacyCaseSchema, input);
    const text = this.textOf(data.text);
    await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const row = await repo.findCase(tx, clubId, caseId, { lock: true });
      if (!row) throw new DomainError("not_found");
      await this.openedInTx(tx, context, caseId);
      if (row.state === "closed") throw new DomainError("privacy_case_closed");
      await this.roomInTx(tx, row);
      const email = row.addressSealed
        ? await this.deps.encryption.decrypt(tx, row.addressSealed, addressAad(row.id))
        : null;
      const messageId = await this.writeInTx(tx, row, {
        author: actorPersonId(context),
        fromClub: true,
        showsName: data.showName && email === null,
        text,
        email,
      });
      await repo.markAnswered(tx, caseId);
      await audit.record(tx, {
        action: "privacy_case.answered",
        resourceType: auditResource(row.handledBy),
        resourceId: caseId,
      });
      await outbox.publish(
        tx,
        email === null ? "privacy_case.answered" : "privacy_case.answer_emailed",
        { clubId, caseId, messageId },
      );
      if (data.outcome) await this.closeInTx(tx, row, data.outcome);
    });
  }

  async close(context: TenantContext, caseId: string, outcome: PrivacyCaseOutcome): Promise<void> {
    await this.db.withTenant(context, async (tx) => {
      const row = await repo.findCase(tx, context.clubId, caseId, { lock: true });
      if (!row) throw new DomainError("not_found");
      await this.openedInTx(tx, context, caseId);
      if (row.state === "closed") throw new DomainError("privacy_case_closed");
      // Nobody's question ends without a word, except one that is not needed any more.
      if (row.state === "waiting" && outcome !== "withdrawn") {
        throw new DomainError("privacy_case_not_answered");
      }
      await this.closeInTx(tx, row, outcome);
    });
  }

  private async closeInTx(tx: Tx, row: repo.CaseRow, outcome: PrivacyCaseOutcome): Promise<void> {
    await repo.close(tx, row.id, outcome);
    await audit.record(tx, {
      action: "privacy_case.closed",
      resourceType: auditResource(row.handledBy),
      resourceId: row.id,
      changedFields: ["state", "outcome"],
    });
  }

  /** It turned out to be about the contact: the club managers take over, and only they read it. */
  async sendToManagers(context: TenantContext, caseId: string): Promise<void> {
    await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      await repo.findCase(tx, clubId, caseId, { lock: true });
      const row = await repo.findHandled(tx, clubId, caseId, actorPersonId(context));
      if (!row) throw new DomainError("not_found");
      if (!row.canSendToManagers) throw new DomainError("privacy_case_nobody");
      await repo.sendToManagers(tx, caseId);
      await audit.record(tx, {
        action: "privacy_case.sent_to_managers",
        resourceType: auditResource("contact"),
        resourceId: caseId,
        changedFields: ["handled_by"],
      });
      if (row.state === "waiting") {
        await outbox.publish(tx, "privacy_case.received", { clubId, caseId });
      }
    });
  }

  // --- Reading for others ---------------------------------------------------------------

  /** The public form: the club's name, and the authority of its country. */
  publicForm(clubId: string): Promise<{ club: string; authority: PrivacyAuthority }> {
    return this.db.withSystem("privacy:public-form", { clubId }, async (tx) => {
      const club = await this.deps.clubs.getClubInTx(tx, clubId);
      return { club: club.name, authority: authorityOf(club) };
    });
  }

  /**
   * Everything the person has asked in the club, for their data export: the
   * conversation, with who at the club answered left out. `own`: the file is
   * the person's own; a guardian's file does not have what the child asked.
   */
  async forExportInTx(
    tx: Tx,
    clubId: string,
    personId: string,
    own: boolean,
  ): Promise<Record<string, unknown>[]> {
    if (!own) return [];
    const result: Record<string, unknown>[] = [];
    for (const row of await repo.askedForExport(tx, clubId, personId)) {
      const page = await this.messagesInTx(tx, clubId, row.id, {
        limit: PRIVACY_CASE_MESSAGES_MAX,
      });
      result.push({
        id: row.id,
        kind: row.kind,
        state: row.state,
        outcome: row.outcome,
        subjectPersonId: row.subjectPersonId,
        askedAt: row.askedAt.toISOString(),
        dueAt: row.dueAt.toISOString(),
        closedAt: row.closedAt?.toISOString() ?? null,
        messages: page.items.toReversed().map((m) => ({
          from: m.fromClub ? "club" : "you",
          text: m.text,
          createdAt: m.createdAt.toISOString(),
        })),
      });
    }
    return result;
  }
}
