// SPDX-License-Identifier: AGPL-3.0-only
// Clothing sizes and the kit lists (P2.11, ADR 0058): a person's sizes,
// set or confirmed by the person or a guardian who acts for them; a group's
// or the club's list (sizes and jersey numbers) for leaders and the kit
// manager. Jersey numbers belong to the memberships (memberships module).
import { getCountryPack, isSupportedCountry } from "@clubadmin/country-packs";
import { type ActorContext, audit, type Database, type TenantContext } from "@clubadmin/db";
import {
  type SetClothingSizesInput,
  SetClothingSizesSchema,
  SIZE_CHECK_UNTIL_AGE,
  sizeCheckDue,
} from "@clubadmin/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { MembershipsService } from "../memberships/index.ts";
import * as repo from "./sizes.repository.ts";

export type SizesRow = repo.SizesRow;

export interface MySizesView {
  items: { personId: string; sizes: SizesRow | null; dueForCheck: boolean }[];
}

export interface KitListView {
  items: {
    personId: string;
    membershipId: string | null;
    jerseyNumber: number | null;
    sizes: SizesRow | null;
  }[];
  nextCursor: string | null;
}

/** The months and age limit of a person's clubs (any club asking makes it due). */
export function checkRules(settings: Awaited<ReturnType<typeof repo.checkSettingsOf>>): {
  months: number[];
  untilAge: number;
  timeZone: string;
} {
  const months = new Set<number>();
  let untilAge = SIZE_CHECK_UNTIL_AGE;
  let timeZone = "Europe/Stockholm";
  for (const s of settings) {
    const pack = isSupportedCountry(s.country) ? getCountryPack(s.country) : null;
    for (const m of s.months ?? pack?.sizeCheck.months ?? [2, 8]) months.add(m);
    untilAge = pack?.sizeCheck.untilAge ?? untilAge;
    timeZone = s.timeZone;
  }
  return { months: [...months], untilAge, timeZone };
}

export class SizesService {
  private readonly db: Database;
  private readonly memberships: MembershipsService;
  private readonly now: () => Date;

  constructor(db: Database, deps: { memberships: MembershipsService }, now?: () => Date) {
    this.db = db;
    this.memberships = deps.memberships;
    this.now = now ?? (() => new Date());
  }

  /** Mine and my wards' sizes, and whether the twice-yearly question is due. */
  mySizes(context: ActorContext): Promise<MySizesView> {
    return this.db.withActor(context, async (tx) => {
      const people = await repo.editableBy(tx, actorPersonId(context));
      const sizes = await repo.sizesOf(tx, people);
      const births = await repo.birthDates(tx, people);
      const settings = await repo.checkSettingsOf(tx, people);
      const now = this.now();
      return {
        items: people.map((personId) => {
          const own = sizes.get(personId) ?? null;
          const rules = checkRules(settings.filter((s) => s.personId === personId));
          return {
            personId,
            sizes: own,
            dueForCheck:
              rules.months.length > 0 &&
              settings.some((s) => s.personId === personId) &&
              sizeCheckDue({
                birthDate: births.get(personId) ?? null,
                confirmedAt: own?.confirmedAt ?? null,
                months: rules.months,
                untilAge: rules.untilAge,
                now,
                timeZone: rules.timeZone,
              }),
          };
        }),
      };
    });
  }

  /** Sets (and so confirms) a person's sizes: the person or a guardian who acts for them. */
  setSizes(
    context: ActorContext,
    personId: string,
    input: SetClothingSizesInput,
  ): Promise<SizesRow> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(SetClothingSizesSchema, input);
      const me = actorPersonId(context);
      if (!(await repo.editableBy(tx, me)).includes(personId)) throw new DomainError("not_found");
      const { before, after } = await repo.upsertSizes(tx, personId, data, me);
      const changed = (["top", "bottom", "shoe"] as const).filter(
        (k) => (before?.[k] ?? null) !== after[k],
      );
      await audit.record(tx, {
        action: changed.length > 0 ? "person.sizes.changed" : "person.sizes.confirmed",
        resourceType: "person",
        resourceId: personId,
        ...(changed.length > 0 ? { changedFields: changed } : {}),
      });
      return after;
    });
  }

  /** "Stämmer": the sizes are still right. */
  confirmSizes(context: ActorContext, personId: string): Promise<SizesRow> {
    return this.db.withActor(context, async (tx) => {
      const me = actorPersonId(context);
      if (!(await repo.editableBy(tx, me)).includes(personId)) throw new DomainError("not_found");
      await repo.confirmSizes(tx, personId, me);
      await audit.record(tx, {
        action: "person.sizes.confirmed",
        resourceType: "person",
        resourceId: personId,
      });
      return (await repo.sizesOf(tx, [personId])).get(personId)!;
    });
  }

  /**
   * A page of a group's participants (with their jersey numbers) or of the
   * club's active members (one group's with `groupId`), with their sizes.
   */
  kitList(
    context: TenantContext,
    scope: { groupId: string; members: "group" | "club" } | { groupId: null; members: "club" },
    page: { cursor?: string | undefined; limit: number },
  ): Promise<KitListView> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await this.memberships.kitRosterInTx(tx, context.clubId, scope, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const items = rows.slice(0, page.limit);
      const sizes = await repo.sizesOf(
        tx,
        items.map((r) => r.personId),
      );
      return {
        items: items.map((r) => ({ ...r, sizes: sizes.get(r.personId) ?? null })),
        nextCursor: rows.length > page.limit ? items.at(-1)!.personId : null,
      };
    });
  }

  /** An export was taken (audited, IDs only). */
  recordExport(context: TenantContext, scope: { groupId: string | null }): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await audit.record(tx, {
        action: "sizes.exported",
        resourceType: scope.groupId ? "group" : "club",
        resourceId: scope.groupId ?? context.clubId,
      });
    });
  }
}
