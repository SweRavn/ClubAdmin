// SPDX-License-Identifier: AGPL-3.0-only
// Who may switch the app to the test server (S.4, ADR 0086). Given to named
// adults by their exact login address. An operator who tries an address learns
// nothing about it: one answer for every address that did not work, and every
// try is in the audit log.

import { ageOn } from "@laganda/country-packs";
import { type ActorContext, audit, type Database, operatorActions } from "@laganda/db";
import {
  type AddTestServerUserInput,
  type PageQuery,
  TEST_SERVER_ADULT_AGE,
  type TestServerUserPage,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import type { AccountsService } from "../accounts/index.ts";
import type { PeopleService } from "../people/index.ts";
import * as repo from "./test-server.repository.ts";

const RESOURCE = "test_server_user";

/** An unknown birth date is not an adult's: the right is for adults only. */
const isAdult = (birthDate: string | null) =>
  birthDate !== null && ageOn(birthDate) >= TEST_SERVER_ADULT_AGE;

export class TestServerService {
  private readonly db: Database;
  private readonly accounts: AccountsService;
  private readonly people: PeopleService;
  /** TEST_SERVER_SWITCH, and this is not a test server itself. */
  readonly switchedOn: boolean;

  constructor(
    db: Database,
    deps: { accounts: AccountsService; people: PeopleService; switchedOn: boolean },
  ) {
    this.db = db;
    this.accounts = deps.accounts;
    this.people = deps.people;
    this.switchedOn = deps.switchedOn;
  }

  /** For GET /me: `hasRight` comes with the account, the birth date with the person. */
  mayUse(hasRight: boolean, birthDate: string | null): boolean {
    return this.switchedOn && hasRight && isAdult(birthDate);
  }

  list(operator: ActorContext, page: PageQuery): Promise<TestServerUserPage> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await repo.list(tx, page.cursor ?? null, page.limit + 1);
      const items = rows.slice(0, page.limit);
      return {
        switchedOn: this.switchedOn,
        items: items.map((u) => ({ ...u, since: u.since.toISOString() })),
        nextCursor: rows.length > page.limit ? items.at(-1)!.id : null,
      };
    });
  }

  async add(operator: ActorContext, input: AddTestServerUserInput): Promise<void> {
    const personId = await this.adultWithLogin(input.email);
    const added = await this.db.withActor(operator, async (tx) => {
      const id = personId ? await repo.insert(tx, { ...input, personId }) : null;
      const event = {
        action: id ? "platform.test_user.added" : "platform.test_user.refused",
        resourceType: RESOURCE,
        resourceId: id,
      } as const;
      await audit.record(tx, event);
      await operatorActions.record(tx, { ...event, reason: input.reason });
      return id !== null;
    });
    // After the transaction: a try that failed is recorded too.
    if (!added) throw new DomainError("test_user_not_added");
  }

  async end(operator: ActorContext, id: string, reason: string): Promise<void> {
    await this.db.withActor(operator, async (tx) => {
      if (!(await repo.end(tx, id))) throw new DomainError("not_found");
      const event = {
        action: "platform.test_user.ended",
        resourceType: RESOURCE,
        resourceId: id,
      } as const;
      await audit.record(tx, event);
      await operatorActions.record(tx, { ...event, reason });
    });
  }

  private async adultWithLogin(email: string): Promise<string | null> {
    const account = await this.accounts.findByEmailForOperators(email);
    if (!account) return null;
    const { personId } = account;
    const birthDates = await this.db.withSystem("ops:test_user", {}, (tx) =>
      this.people.birthDatesInTx(tx, [personId]),
    );
    return isAdult(birthDates.get(personId) ?? null) ? personId : null;
  }
}
