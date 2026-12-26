// SPDX-License-Identifier: AGPL-3.0-only
// The operators' messages to the clubs (P3.26 part C, ADR 0084 decision 7).
// A message is written in the languages its readers have, counted by the
// worker after each change, and sent once an operator has confirmed what was
// on the screen: how many clubs and people, and the text (its version). One
// to every member needs a second operator, where there is one. The worker
// sends it club by club.

import { type ActorContext, audit, type Database, operatorActions, outbox } from "@laganda/db";
import {
  type MyPlatformMessage,
  type OpsMessageClubList,
  PLATFORM_MESSAGE_LOCALES,
  type PlatformMessage,
  type PlatformMessageInput,
  type PlatformMessagePage,
  platformMessageText,
  type PlatformMessageTexts,
  type SendPlatformMessageInput,
  type UnconfirmedClubs,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import type { BackupsService } from "../backups/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import * as repo from "./platform-messages.repository.ts";

const RESOURCE = "platform_message";
const CLUBS_FOUND = 20;
/** "[date]" from the template; a link is "[text](address)". */
const UNFINISHED = /\[[^\]]*\](?!\()/;
const iso = (date: Date) => date.toISOString();

const summary = (m: repo.MessageRow) => ({
  id: m.id,
  kind: m.kind,
  audience: m.audience,
  allClubs: m.allClubs,
  status: m.status,
  createdAt: iso(m.createdAt),
  sentAt: m.sentAt ? iso(m.sentAt) : null,
  results: m.results,
});

const missingLocales = (m: repo.MessageRow) =>
  PLATFORM_MESSAGE_LOCALES.filter((l) => m.counted?.locales.includes(l) && !m.texts[l]);

export class PlatformMessagesService {
  private readonly db: Database;
  private readonly clubs: ClubsService;
  private readonly backups: BackupsService;

  constructor(db: Database, deps: { clubs: ClubsService; backups: BackupsService }) {
    this.db = db;
    this.clubs = deps.clubs;
    this.backups = deps.backups;
  }

  // --- Operators ------------------------------------------------------------------------------

  list(
    operator: ActorContext,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<PlatformMessagePage> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await repo.list(tx, page.cursor ?? null, page.limit + 1);
      const shown = rows.slice(0, page.limit);
      const contactListAt = await this.backups.lastVaultInTx(tx);
      return {
        items: shown.map((m) => ({ ...summary(m), titles: titlesOf(m.texts) })),
        nextCursor: rows.length > page.limit ? shown.at(-1)!.id : null,
        contactListAt: contactListAt ? iso(contactListAt) : null,
      };
    });
  }

  message(operator: ActorContext, id: string): Promise<PlatformMessage> {
    const me = actorPersonId(operator);
    return this.db.withActor(operator, async (tx) => {
      const m = await repo.findPage(tx, id);
      if (!m) throw new DomainError("not_found");
      const chosenClubs = await this.clubs.namesForMessagesInTx(tx, m.chosenClubIds);
      return {
        ...summary(m),
        version: m.version,
        texts: m.texts,
        counted: m.counted,
        missingLocales: missingLocales(m),
        chosenClubs,
        needsApproval: m.audience === "members" && m.otherOperator && m.sentAt === null,
        mayApprove: m.status === "awaiting_approval" && m.sentByPersonId !== me,
        createdBy: m.createdBy,
        sentBy: m.sentBy,
        approvedBy: m.approvedBy,
      };
    });
  }

  create(operator: ActorContext, input: PlatformMessageInput): Promise<string> {
    return this.db.withActor(operator, async (tx) => {
      const id = await repo.insert(tx, input);
      await audit.record(tx, {
        action: "platform.message.drafted",
        resourceType: RESOURCE,
        resourceId: id,
      });
      await outbox.publish(tx, "platform.message.changed", { messageId: id });
      return id;
    });
  }

  update(operator: ActorContext, id: string, input: PlatformMessageInput): Promise<void> {
    return this.db.withActor(operator, async (tx) => {
      const before = await this.unsent(tx, id);
      // Saved again without a change: nothing to count or approve again.
      if (
        before.kind === input.kind &&
        before.audience === input.audience &&
        before.allClubs === input.allClubs &&
        sameTexts(before.texts, input.texts)
      ) {
        return;
      }
      if (!(await repo.update(tx, id, input))) throw new DomainError("platform_message_sent");
      await audit.record(tx, {
        action: "platform.message.changed",
        resourceType: RESOURCE,
        resourceId: id,
      });
      await outbox.publish(tx, "platform.message.changed", { messageId: id });
    });
  }

  /** Only these clubs. */
  setClubs(operator: ActorContext, id: string, clubIds: readonly string[]): Promise<void> {
    const ids = [...new Set(clubIds)];
    return this.db.withActor(operator, async (tx) => {
      await this.unsent(tx, id);
      const known = await this.clubs.namesForMessagesInTx(tx, ids);
      if (known.length !== ids.length) throw new DomainError("not_found");
      if (!(await repo.setClubs(tx, id, ids))) throw new DomainError("platform_message_sent");
      await audit.record(tx, {
        action: "platform.message.changed",
        resourceType: RESOURCE,
        resourceId: id,
        changedFields: ["clubs"],
      });
      await outbox.publish(tx, "platform.message.changed", { messageId: id });
    });
  }

  remove(operator: ActorContext, id: string): Promise<void> {
    return this.db.withActor(operator, async (tx) => {
      await this.unsent(tx, id);
      if (!(await repo.remove(tx, id))) throw new DomainError("platform_message_sent");
      await audit.record(tx, {
        action: "platform.message.deleted",
        resourceType: RESOURCE,
        resourceId: id,
      });
    });
  }

  /** Sent, or waiting for a second operator (a message to every member). */
  send(
    operator: ActorContext,
    id: string,
    input: SendPlatformMessageInput,
  ): Promise<"sending" | "awaiting_approval"> {
    return this.db.withActor(operator, async (tx) => {
      const m = await this.unsent(tx, id);
      if (m.status !== "draft") throw new DomainError("platform_message_changed");
      this.checkConfirmed(m, input);
      if (m.audience === "members" && !input.concernsMembers) {
        throw new DomainError("platform_message_members_only_if_concerned");
      }
      const asks = m.audience === "members" && (await repo.hasOtherOperator(tx));
      const done = asks
        ? await repo.requestApproval(tx, id, m.version)
        : await repo.startSending(tx, id, m.version, "draft");
      if (!done) throw new DomainError("platform_message_changed");
      const action = asks ? "platform.message.approval_requested" : "platform.message.sent";
      await this.record(tx, action, id, input.reason);
      if (!asks) await outbox.publish(tx, "platform.message.sent", { messageId: id });
      return asks ? "awaiting_approval" : "sending";
    });
  }

  approve(operator: ActorContext, id: string, input: SendPlatformMessageInput): Promise<void> {
    const me = actorPersonId(operator);
    return this.db.withActor(operator, async (tx) => {
      const m = await this.unsent(tx, id);
      if (m.status !== "awaiting_approval") throw new DomainError("platform_message_changed");
      if (m.sentByPersonId === me) throw new DomainError("platform_message_other_operator");
      this.checkConfirmed(m, input);
      if (!(await repo.startSending(tx, id, m.version, "awaiting_approval"))) {
        throw new DomainError("platform_message_changed");
      }
      await this.record(tx, "platform.message.sent", id, input.reason);
      await outbox.publish(tx, "platform.message.sent", { messageId: id });
    });
  }

  findClubs(operator: ActorContext, q: string): Promise<OpsMessageClubList> {
    return this.db.withActor(operator, async (tx) => ({
      items: await this.clubs.searchForMessagesInTx(tx, q, CLUBS_FOUND),
    }));
  }

  unconfirmed(
    operator: ActorContext,
    id: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<UnconfirmedClubs> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await repo.unconfirmed(tx, id, page.cursor ?? null, page.limit + 1);
      const shown = rows.slice(0, page.limit);
      const names = new Map(
        (
          await this.clubs.namesForMessagesInTx(
            tx,
            shown.map((r) => r.clubId),
          )
        ).map((c) => [c.id, c.name]),
      );
      return {
        items: shown.map((r) => ({
          id: r.clubId,
          name: names.get(r.clubId) ?? "",
          sentAt: iso(r.sentAt),
          recipients: r.recipients,
          read: r.read,
          remindedAt: r.remindedAt ? iso(r.remindedAt) : null,
        })),
        nextCursor: rows.length > page.limit ? shown.at(-1)!.clubId : null,
      };
    });
  }

  private async unsent(tx: Parameters<typeof repo.find>[0], id: string): Promise<repo.MessageRow> {
    const m = await repo.find(tx, id);
    if (!m) throw new DomainError("not_found");
    if (m.sentAt) throw new DomainError("platform_message_sent");
    return m;
  }

  /** What the operator had on the screen is what is sent, to as many as it said. */
  private checkConfirmed(m: repo.MessageRow, input: SendPlatformMessageInput): void {
    if (!m.counted) throw new DomainError("platform_message_not_counted");
    if (
      m.version !== input.version ||
      m.counted.clubs !== input.clubs ||
      m.counted.people !== input.people
    ) {
      throw new DomainError("platform_message_changed");
    }
    if (m.counted.people === 0) throw new DomainError("platform_message_nobody");
    if (missingLocales(m).length > 0) throw new DomainError("platform_message_language_missing");
    if (Object.values(m.texts).some((t) => t && UNFINISHED.test(`${t.title}\n${t.body}`))) {
      throw new DomainError("platform_message_unfinished");
    }
  }

  private async record(
    tx: Parameters<typeof repo.find>[0],
    action: "platform.message.approval_requested" | "platform.message.sent",
    id: string,
    reason: string,
  ): Promise<void> {
    const resource = { resourceType: RESOURCE, resourceId: id };
    await audit.record(tx, { action, ...resource });
    await operatorActions.record(tx, { action, ...resource, reason });
  }

  // --- The reader -----------------------------------------------------------------------------

  mine(person: ActorContext, id: string, locale: string | undefined): Promise<MyPlatformMessage> {
    return this.db.withActor(person, async (tx) => {
      const m = await repo.findMine(tx, id);
      if (!m) throw new DomainError("not_found");
      return {
        id,
        kind: m.kind,
        ...platformMessageText(m.texts, locale),
        sentAt: iso(m.sentAt),
        needsConfirmation: m.needsConfirmation,
        confirmedAt: m.confirmedAt ? iso(m.confirmedAt) : null,
      };
    });
  }

  markRead(person: ActorContext, id: string): Promise<void> {
    return this.db.withActor(person, async (tx) => {
      if (!(await repo.findMine(tx, id))) throw new DomainError("not_found");
      await repo.mark(tx, id, false);
    });
  }

  /** Repeating it changes nothing. The clubs see in their log that it was confirmed. */
  confirm(person: ActorContext, id: string): Promise<void> {
    return this.db.withActor(person, async (tx) => {
      const m = await repo.findMine(tx, id);
      if (!m?.needsConfirmation) throw new DomainError("not_found");
      for (const clubId of await repo.mark(tx, id, true)) {
        await repo.inClub(tx, clubId);
        await audit.record(tx, {
          action: "platform.message.confirmed",
          resourceType: RESOURCE,
          resourceId: id,
        });
      }
    });
  }
}

const sameTexts = (a: PlatformMessageTexts, b: PlatformMessageTexts) =>
  PLATFORM_MESSAGE_LOCALES.every((l) => a[l]?.title === b[l]?.title && a[l]?.body === b[l]?.body);

const titlesOf = (texts: PlatformMessageTexts) =>
  Object.fromEntries(
    PLATFORM_MESSAGE_LOCALES.flatMap((l) => (texts[l] ? [[l, texts[l].title]] : [])),
  );
