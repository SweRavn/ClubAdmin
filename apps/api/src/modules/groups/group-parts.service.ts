// SPDX-License-Identifier: AGPL-3.0-only
// Parts of a group (P3.23, ADR 0073 decision 5). A part is not a group: no
// chat, calendar or leaders of its own, only names to divide the members by.

import { audit, type Database, type SQL, type TenantContext, type Tx } from "@laganda/db";
import { type PutGroupPartsInput, PutGroupPartsSchema, uuidv7 } from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import * as repo from "./group-parts.repository.ts";
import { lockGroup } from "./groups.repository.ts";

export type GroupPartRow = repo.PartRow;
/** More than a group has; the division is read and written in one go. */
const MEMBERS_MAX = 1000;

export interface GroupPartsView {
  parts: GroupPartRow[];
  /** Those in no part. */
  others: GroupPartRow["members"];
}

export class GroupPartsService {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  parts(context: TenantContext, groupId: string): Promise<GroupPartsView> {
    return this.db.withTenant(context, (tx) => this.viewInTx(tx, groupId));
  }

  /** The parts of these groups (IDs, or a query for them) in order: answers and attendance by part. */
  partsInTx(tx: Tx, groupIds: readonly string[] | SQL): Promise<GroupPartRow[]> {
    return repo.parts(tx, groupIds);
  }

  /** Everyone in the group once, in the order of their names. */
  async memberIdsInTx(tx: Tx, groupId: string): Promise<string[]> {
    return (await repo.divisible(tx, groupId, MEMBERS_MAX)).map((m) => m.personId);
  }

  put(context: TenantContext, groupId: string, input: PutGroupPartsInput): Promise<GroupPartsView> {
    const data = parseInput(PutGroupPartsSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const group = await lockGroup(tx, groupId);
      if (!group) throw new DomainError("not_found");
      if (group.archivedAt) throw new DomainError("group_archived");
      const current = new Set((await repo.parts(tx, [groupId])).map((p) => p.id));
      const members = new Set(
        (await repo.divisible(tx, groupId, MEMBERS_MAX)).map((m) => m.membershipId),
      );
      const parts = data.parts.map((p) => ({ ...p, id: p.id ?? uuidv7(), known: !p.id }));
      const moves = [
        ...parts.flatMap((p) =>
          p.membershipIds.map((membershipId) => ({ membershipId, partId: p.id })),
        ),
        ...data.withoutPart.map((membershipId) => ({ membershipId, partId: null })),
      ];
      if (
        parts.some((p) => !p.known && !current.has(p.id)) ||
        new Set(parts.map((p) => p.id)).size !== parts.length ||
        moves.some((m) => !members.has(m.membershipId))
      ) {
        throw new DomainError("group_part_unknown");
      }
      await repo.saveParts(
        tx,
        context.clubId,
        groupId,
        parts.map(({ id, name }) => ({ id, name })),
      );
      await repo.assign(tx, context.clubId, moves);
      await audit.record(tx, {
        action: "group.parts.changed",
        resourceType: "group",
        resourceId: groupId,
        changedFields: ["parts"],
      });
      return this.viewInTx(tx, groupId);
    });
  }

  private async viewInTx(tx: Tx, groupId: string): Promise<GroupPartsView> {
    const parts = await repo.parts(tx, [groupId]);
    const placed = new Set(parts.flatMap((p) => p.members.map((m) => m.personId)));
    const all = await repo.divisible(tx, groupId, MEMBERS_MAX);
    return { parts, others: all.filter((m) => !placed.has(m.personId)) };
  }
}
