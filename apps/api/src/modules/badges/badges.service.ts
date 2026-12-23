// SPDX-License-Identifier: AGPL-3.0-only
// Badges (P3.23 part C, ADR 0073): the club's list, given by a group's
// leaders to several at once and taken back when it was a mistake. A badge
// is the person's in the club: another group they are in shows it too.

import { audit, type Database, isUniqueViolation, type TenantContext, type Tx } from "@laganda/db";
import {
  type Badge,
  BADGES_MAX,
  type CreateBadgeInput,
  CreateBadgeSchema,
  type GiveBadgeInput,
  GiveBadgeSchema,
  type UpdateBadgeInput,
  UpdateBadgeSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ActivityProfilesService } from "../activity-profiles/index.ts";
import type { GroupPartsService } from "../groups/index.ts";
import * as repo from "./badges.repository.ts";

export interface GroupBadgesView {
  badges: Badge[];
  personIds: string[];
  awards: repo.AwardRow[];
  offered: boolean;
}

const DAY = 86_400_000;

export class BadgesService {
  private readonly db: Database;
  private readonly deps: { members: GroupPartsService; profiles: ActivityProfilesService };
  private readonly now: () => Date;

  constructor(db: Database, deps: BadgesService["deps"], now?: () => Date) {
    this.db = db;
    this.deps = deps;
    this.now = now ?? (() => new Date());
  }

  list(context: TenantContext, options: { archived: boolean }): Promise<Badge[]> {
    return this.db.withTenant(context, (tx) =>
      repo.badges(tx, context.clubId, { archived: options.archived, limit: BADGES_MAX * 2 }),
    );
  }

  create(context: TenantContext, input: CreateBadgeInput): Promise<Badge> {
    const data = parseInput(CreateBadgeSchema, input);
    return this.named(() =>
      this.db.withTenant(context, async (tx) => {
        if ((await repo.countBadges(tx, context.clubId)) >= BADGES_MAX) {
          throw new DomainError("badges_full");
        }
        const id = uuidv7();
        await repo.insertBadge(tx, { id, clubId: context.clubId, ...data });
        await this.recordInTx(tx, "badge.created", id, ["name", "description"]);
        return { id, ...data, archived: false };
      }),
    );
  }

  /** Also taking it out of the list (archived), and back. */
  update(context: TenantContext, badgeId: string, input: UpdateBadgeInput): Promise<Badge> {
    const data = parseInput(UpdateBadgeSchema, input);
    return this.named(() =>
      this.db.withTenant(context, async (tx) => {
        const current = await repo.lockBadge(tx, context.clubId, badgeId);
        if (!current) throw new DomainError("not_found");
        const badge = {
          id: badgeId,
          name: data.name ?? current.name,
          description: data.description === undefined ? current.description : data.description,
          archived: data.archived ?? current.archived,
        };
        await repo.updateBadge(tx, badge);
        await this.recordInTx(tx, "badge.changed", badgeId, Object.keys(data));
        return badge;
      }),
    );
  }

  group(context: TenantContext, groupId: string): Promise<GroupBadgesView> {
    return this.db.withTenant(context, (tx) => this.groupInTx(tx, context.clubId, groupId));
  }

  give(context: TenantContext, groupId: string, input: GiveBadgeInput): Promise<GroupBadgesView> {
    const data = parseInput(GiveBadgeSchema, input);
    // Tomorrow in UTC is today in the clubs furthest east.
    if (Date.parse(data.awardedOn) > this.now().getTime() + DAY) {
      throw new DomainError("badge_date_future");
    }
    return this.db.withTenant(context, async (tx) => {
      if (!(await this.offeredInTx(tx, groupId))) throw new DomainError("badges_off");
      const badge = await repo.lockBadge(tx, context.clubId, data.badgeId);
      if (!badge) throw new DomainError("not_found");
      if (badge.archived) throw new DomainError("badge_archived");
      const members = new Set(await this.deps.members.memberIdsInTx(tx, groupId));
      if (data.personIds.some((id) => !members.has(id))) throw new DomainError("not_found");
      const given = await repo.give(tx, {
        clubId: context.clubId,
        ...data,
        by: actorPersonId(context),
      });
      await audit.recordMany(
        tx,
        given.map((personId) => ({
          action: "person.badge.given" as const,
          resourceType: "person",
          resourceId: personId,
          changedFields: ["badges"],
        })),
      );
      return this.groupInTx(tx, context.clubId, groupId);
    });
  }

  /** Also when the group no longer has badges: a mistake can always be put right. */
  takeBack(context: TenantContext, groupId: string, awardId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const personId = await repo.awardedTo(tx, context.clubId, awardId);
      const members = await this.deps.members.memberIdsInTx(tx, groupId);
      if (!personId || !members.includes(personId)) throw new DomainError("not_found");
      await repo.takeBack(tx, awardId);
      await audit.record(tx, {
        action: "person.badge.taken_back",
        resourceType: "person",
        resourceId: personId,
        changedFields: ["badges"],
      });
    });
  }

  person(context: TenantContext, personId: string): Promise<repo.AwardRow[]> {
    return this.db.withTenant(context, (tx) => repo.awardsOf(tx, context.clubId, [personId]));
  }

  private async groupInTx(tx: Tx, clubId: string, groupId: string): Promise<GroupBadgesView> {
    const personIds = await this.deps.members.memberIdsInTx(tx, groupId);
    const awards = await repo.awardsOf(tx, clubId, personIds);
    const badges = await repo.badges(tx, clubId, { archived: false, limit: BADGES_MAX });
    const held = new Map(
      awards.filter((a) => a.badge.archived).map((a) => [a.badge.id, a.badge] as const),
    );
    return {
      badges: [...badges, ...held.values()],
      personIds,
      awards,
      offered: await this.offeredInTx(tx, groupId),
    };
  }

  private async offeredInTx(tx: Tx, groupId: string): Promise<boolean> {
    return (await this.deps.profiles.togetherInTx(tx, [groupId])).tools.includes("badges");
  }

  private async named<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (isUniqueViolation(error, "badges_name_unique")) throw new DomainError("badge_name_taken");
      throw error;
    }
  }

  private recordInTx(
    tx: Tx,
    action: "badge.created" | "badge.changed",
    resourceId: string,
    changedFields: string[],
  ) {
    return audit.record(tx, { action, resourceType: "badge", resourceId, changedFields });
  }
}
