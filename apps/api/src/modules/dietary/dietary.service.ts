// SPDX-License-Identifier: AGPL-3.0-only
// Dietary choices and allergies (P3.4, ADR 0062): a person's needs, set with
// explicit consent by the person (from the consent age) or a guardian who
// acts for a child; withdrawing the consent deletes them. Sealed with the
// global key; decrypted only here, after the callers' checks: the person
// and their guardians (act_on_behalf or see_medical), a group's leaders for
// its participants, a food-serving event's organisers for those with a
// place. Never logged, never in notices; exports are audited.
import { ageOn } from "@clubadmin/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  type TenantContext,
  type Tx,
} from "@clubadmin/db";
import {
  countDietary,
  type DietaryCount,
  type DietaryValue,
  type SetDietaryNeedsInput,
  SetDietaryNeedsSchema,
  uuidv7,
} from "@clubadmin/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { AccountsService } from "../accounts/index.ts";
import type { EventsService } from "../events/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import * as repo from "./dietary.repository.ts";

/** Decrypted needs with their dates. */
export interface DietaryView extends DietaryValue {
  consentedAt: Date;
  updatedAt: Date;
}

export interface DietaryListView {
  /** Participants counted. */
  participants: number;
  /** Participants with needs, by person ID. */
  entries: { personId: string; needs: DietaryView }[];
  counts: DietaryCount[];
}

/** At most this many participants in a list (a group or an event). */
export const DIETARY_LIST_MAX = 5000;

/** The seal names its row: a merge of duplicate people moves the row and keeps it readable. */
const aadOf = (rowId: string) => `person_dietary_needs:${rowId}`;

/** What the caller may do with the person's needs (P3.4, decision 3). */
export function dietaryRights(
  relation: Pick<repo.Relation, "self" | "acts" | "birthDate">,
  rules: { consentAge: number; adultAge: number },
  now: Date = new Date(),
): { canEdit: boolean; canWithdraw: boolean } {
  // An unknown birth date counts as an adult (as consents do).
  const age = relation.birthDate ? ageOn(relation.birthDate, now) : Number.POSITIVE_INFINITY;
  if (relation.self) {
    const may = age >= rules.consentAge;
    return { canEdit: may, canWithdraw: may };
  }
  if (relation.acts) {
    return { canEdit: age < rules.consentAge, canWithdraw: age < rules.adultAge };
  }
  return { canEdit: false, canWithdraw: false };
}

export class DietaryService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly accounts: AccountsService;
  private readonly memberships: MembershipsService;
  private readonly events: EventsService;
  private readonly now: () => Date;

  constructor(
    db: Database,
    deps: {
      encryption: FieldEncryption;
      accounts: AccountsService;
      memberships: MembershipsService;
      events: EventsService;
    },
    now?: () => Date,
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.accounts = deps.accounts;
    this.memberships = deps.memberships;
    this.events = deps.events;
    this.now = now ?? (() => new Date());
  }

  /** Mine and my wards' needs, and whether the caller may change them. */
  mine(context: ActorContext): Promise<{
    items: {
      personId: string;
      needs: DietaryView | null;
      canEdit: boolean;
      canWithdraw: boolean;
    }[];
  }> {
    return this.db.withActor(context, async (tx) => {
      const relations = await repo.relationsOf(tx, actorPersonId(context));
      const sealed = await repo.sealedOf(
        tx,
        relations.map((r) => r.personId),
      );
      const rulesOf = await this.accounts.ageRulesOfPeopleInTx(
        tx,
        relations.map((r) => r.personId),
      );
      const items = [];
      for (const relation of relations) {
        const row = sealed.get(relation.personId);
        const rules = rulesOf.get(relation.personId) ?? this.accounts.ageRulesFor([]);
        items.push({
          personId: relation.personId,
          needs: row ? await this.unseal(tx, row) : null,
          ...dietaryRights(relation, rules, this.now()),
        });
      }
      return { items };
    });
  }

  /** Sets a person's needs with the consent given now. */
  set(context: ActorContext, personId: string, input: SetDietaryNeedsInput): Promise<DietaryView> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(SetDietaryNeedsSchema, input);
      const me = actorPersonId(context);
      const relation = await this.relation(tx, me, personId);
      const rules = await this.accounts.ageRulesInTx(tx, personId);
      if (!dietaryRights(relation, rules, this.now()).canEdit) {
        throw new DomainError("dietary_consent_age");
      }
      if (!data.consent) throw new DomainError("dietary_consent_required");
      const value: DietaryValue = {
        choices: data.choices,
        severe: data.severe,
        note: data.note ? data.note : null,
      };
      const id = (await repo.sealedOf(tx, [personId])).get(personId)?.id ?? uuidv7();
      const sealed = await this.encryption.encrypt(tx, null, JSON.stringify(value), aadOf(id));
      const saved = await repo.upsert(tx, { id, personId, sealed, by: me });
      // The data never goes into the event, only that it changed.
      await audit.record(tx, {
        action: "person.dietary.changed",
        resourceType: "person",
        resourceId: personId,
      });
      return { ...value, ...saved };
    });
  }

  /** The consent is withdrawn: the needs are deleted. */
  withdraw(context: ActorContext, personId: string): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const relation = await this.relation(tx, actorPersonId(context), personId);
      const rules = await this.accounts.ageRulesInTx(tx, personId);
      if (!dietaryRights(relation, rules, this.now()).canWithdraw) {
        throw new DomainError("dietary_consent_age");
      }
      if (await repo.remove(tx, personId)) {
        await audit.record(tx, {
          action: "person.dietary.withdrawn",
          resourceType: "person",
          resourceId: personId,
        });
      }
    });
  }

  /** A group's participating members (the caller holds group.dietary.read). */
  groupList(context: TenantContext, groupId: string): Promise<DietaryListView> {
    return this.db.withTenant(context, async (tx) => {
      const roster = await this.memberships.kitRosterInTx(
        tx,
        context.clubId,
        { groupId, members: "group" },
        { cursor: null, limit: DIETARY_LIST_MAX },
      );
      return this.list(
        tx,
        roster.map((r) => r.personId),
      );
    });
  }

  /** A food-serving event's people with a place (the caller manages the event). */
  eventList(context: TenantContext, eventId: string): Promise<DietaryListView> {
    return this.db.withTenant(context, async (tx) => {
      const event = await this.events.foodParticipantsInTx(tx, eventId);
      if (!event) throw new DomainError("not_found");
      if (!event.servesFood) throw new DomainError("event_serves_no_food");
      return this.list(tx, event.personIds.slice(0, DIETARY_LIST_MAX));
    });
  }

  /** An export was taken (audited, IDs only). */
  recordExport(
    context: TenantContext,
    scope: { resourceType: "group" | "event"; resourceId: string },
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await audit.record(tx, { action: "dietary.exported", ...scope });
    });
  }

  /** The person's needs for their "download my data" file (never logged). */
  async unsealedInTx(tx: Tx, personId: string): Promise<DietaryView | null> {
    const row = (await repo.sealedOf(tx, [personId])).get(personId);
    return row ? this.unseal(tx, row) : null;
  }

  private async list(tx: Tx, personIds: readonly string[]): Promise<DietaryListView> {
    const sealed = await repo.sealedOf(tx, personIds);
    const entries = [];
    for (const row of [...sealed.values()].sort((a, b) => a.personId.localeCompare(b.personId))) {
      entries.push({ personId: row.personId, needs: await this.unseal(tx, row) });
    }
    return {
      participants: new Set(personIds).size,
      entries,
      counts: countDietary(entries.map((e) => e.needs)),
    };
  }

  /** The caller's relation to the person (not_found when they have none). */
  private async relation(tx: Tx, me: string, personId: string): Promise<repo.Relation> {
    const relation = (await repo.relationsOf(tx, me)).find((r) => r.personId === personId);
    if (!relation) throw new DomainError("not_found");
    return relation;
  }

  private async unseal(tx: Tx, row: repo.SealedRow): Promise<DietaryView> {
    const value = JSON.parse(
      await this.encryption.decrypt(tx, row.sealed, aadOf(row.id)),
    ) as Partial<DietaryValue>;
    return {
      choices: Array.isArray(value.choices) ? value.choices.map(String) : [],
      severe: Array.isArray(value.severe) ? value.severe.map(String) : [],
      note: typeof value.note === "string" ? value.note : null,
      consentedAt: row.consentedAt,
      updatedAt: row.updatedAt,
    };
  }
}
