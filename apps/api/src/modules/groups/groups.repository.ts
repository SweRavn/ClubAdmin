// SPDX-License-Identifier: AGPL-3.0-only
import { and, eq, getTableColumns, inArray, isNull, schema, sql, type Tx } from "@laganda/db";
import type { WaitlistClosedReason } from "@laganda/shared";

const { groups, groupOwners, seasons, groupSeasons, groupWaitlistEntries } = schema;

/** A group as stored, without the old `sport`: nothing reads that column (ADR 0073). */
export type GroupRow = Omit<typeof groups.$inferSelect, "sport">;
/** With the sport of the profile that applies to it. */
export type GroupWithSportRow = GroupRow & { sport: string | null };
export type NewGroupRow = typeof groups.$inferInsert;
export type GroupOwnerRow = typeof groupOwners.$inferSelect;
export type SeasonRow = typeof seasons.$inferSelect;

const { sport: _unused, ...groupColumns } = getTableColumns(groups);

/** Groups with their sports (migration 0144): the club's are read once, whatever the number. */
const readGroupsWithSports = (tx: Tx) =>
  tx
    .select({ ...groupColumns, sport: sql<string | null>`sports.sport` })
    .from(groups)
    .leftJoin(
      sql`app.group_sports(app.current_club_id()) AS sports`,
      sql`sports.group_id = ${groups.id}`,
    );

export async function insertGroup(tx: Tx, values: NewGroupRow): Promise<GroupRow> {
  const [row] = await tx.insert(groups).values(values).returning(groupColumns);
  return row!;
}

export async function findGroup(tx: Tx, id: string): Promise<GroupRow | null> {
  const [row] = await tx.select(groupColumns).from(groups).where(eq(groups.id, id));
  return row ?? null;
}

export async function findGroups(tx: Tx, ids: readonly string[]): Promise<GroupRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select(groupColumns)
    .from(groups)
    .where(inArray(groups.id, [...ids]));
}

export async function findGroupsWithSports(
  tx: Tx,
  ids: readonly string[],
): Promise<GroupWithSportRow[]> {
  if (ids.length === 0) return [];
  return readGroupsWithSports(tx).where(inArray(groups.id, [...ids]));
}

export async function endOwnershipsOfPerson(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<string[]> {
  const rows = await tx
    .update(groupOwners)
    .set({ validTo: sql`now()` })
    .where(
      and(
        eq(groupOwners.clubId, clubId),
        eq(groupOwners.personId, personId),
        isNull(groupOwners.validTo),
      ),
    )
    .returning({ id: groupOwners.id });
  return rows.map((r) => r.id);
}

export async function lockGroup(tx: Tx, id: string): Promise<GroupRow | null> {
  const [row] = await tx.select(groupColumns).from(groups).where(eq(groups.id, id)).for("update");
  return row ?? null;
}

export async function updateGroup(tx: Tx, id: string, values: Partial<NewGroupRow>): Promise<void> {
  await tx.update(groups).set(values).where(eq(groups.id, id));
}

export async function deleteGroup(tx: Tx, id: string): Promise<void> {
  await tx.delete(groups).where(eq(groups.id, id));
}

/** Child groups that are not archived. */
export async function hasActiveChildren(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.groups WHERE parent_group_id = ${id} AND archived_at IS NULL LIMIT 1`);
  return rows.length > 0;
}

/**
 * Whether anything refers to the group (P1.6b): the tables whose foreign keys
 * keep a group from being deleted (none cascades). Reads only whether rows
 * exist, never their content; the delete itself relies on the keys.
 */
export async function isInUse(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ used: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.group_memberships WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.group_owners WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.group_seasons WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.groups WHERE parent_group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.group_waitlist_entries WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.invitations WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.invitation_groups WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.activity_groups WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.activity_series_groups WHERE group_id = ${id})
      OR EXISTS (SELECT 1 FROM public.event_groups WHERE group_id = ${id}) AS used`);
  return rows[0]?.used ?? true;
}

/** The group and its ancestors, nearest first. */
export async function ancestorIds(tx: Tx, groupId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_group_id, 0 AS depth FROM public.groups WHERE id = ${groupId}
      UNION
      SELECT g.id, g.parent_group_id, up.depth + 1 FROM public.groups g JOIN up ON g.id = up.parent_group_id
    )
    SELECT id FROM up ORDER BY depth`);
  return rows.map((r) => r.id);
}

export async function insertOwner(
  tx: Tx,
  values: typeof groupOwners.$inferInsert,
): Promise<GroupOwnerRow> {
  const [row] = await tx.insert(groupOwners).values(values).returning();
  return row!;
}

export async function activeOwners(tx: Tx, groupId: string): Promise<string[]> {
  const rows = await tx
    .select({ personId: groupOwners.personId })
    .from(groupOwners)
    .where(and(eq(groupOwners.groupId, groupId), isNull(groupOwners.validTo)));
  return rows.map((r) => r.personId);
}

/** Active owner of any of the groups. */
export async function isOwnerOfAny(tx: Tx, groupIds: string[], personId: string): Promise<boolean> {
  if (groupIds.length === 0) return false;
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.group_owners
      WHERE person_id = ${personId} AND valid_to IS NULL
        AND group_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(groupIds)}::jsonb))::uuid[])
    ) AS ok`);
  return rows[0]?.ok === true;
}

/** The person's open group ownerships in the club. */
export async function ownershipsOfPerson(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<{ id: string; groupId: string }[]> {
  return tx
    .select({ id: groupOwners.id, groupId: groupOwners.groupId })
    .from(groupOwners)
    .where(
      and(
        eq(groupOwners.clubId, clubId),
        eq(groupOwners.personId, personId),
        isNull(groupOwners.validTo),
      ),
    )
    .orderBy(groupOwners.groupId);
}

/** Ends one open ownership of the person by its ID; its group, or null. */
export async function endOwnershipOfPerson(
  tx: Tx,
  clubId: string,
  personId: string,
  id: string,
): Promise<string | null> {
  const [row] = await tx
    .update(groupOwners)
    .set({ validTo: sql`now()` })
    .where(
      and(
        eq(groupOwners.id, id),
        eq(groupOwners.clubId, clubId),
        eq(groupOwners.personId, personId),
        isNull(groupOwners.validTo),
      ),
    )
    .returning({ groupId: groupOwners.groupId });
  return row?.groupId ?? null;
}

/** Withdraws the person's open waiting-list entries in the club; their IDs. */
export async function withdrawWaitlistEntriesOfPerson(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<string[]> {
  const rows = await tx
    .update(groupWaitlistEntries)
    .set({
      status: "withdrawn",
      closedReason: "left_club",
      decidedAt: sql`now()`,
      offerExpiresAt: null,
    })
    .where(
      and(
        eq(groupWaitlistEntries.clubId, clubId),
        eq(groupWaitlistEntries.personId, personId),
        inArray(groupWaitlistEntries.status, ["waiting", "offered", "accepted"]),
      ),
    )
    .returning({ id: groupWaitlistEntries.id });
  return rows.map((r) => r.id);
}

export async function endOwner(tx: Tx, groupId: string, personId: string): Promise<string | null> {
  const [row] = await tx
    .update(groupOwners)
    .set({ validTo: sql`now()` })
    .where(
      and(
        eq(groupOwners.groupId, groupId),
        eq(groupOwners.personId, personId),
        isNull(groupOwners.validTo),
      ),
    )
    .returning({ id: groupOwners.id });
  return row?.id ?? null;
}

export async function insertSeason(
  tx: Tx,
  values: typeof seasons.$inferInsert,
): Promise<SeasonRow> {
  const [row] = await tx.insert(seasons).values(values).returning();
  return row!;
}

export async function upsertGroupSeason(
  tx: Tx,
  values: typeof groupSeasons.$inferInsert,
): Promise<string> {
  const [row] = await tx
    .insert(groupSeasons)
    .values(values)
    .onConflictDoUpdate({
      target: [groupSeasons.groupId, groupSeasons.seasonId],
      set: { capacity: values.capacity ?? null, notes: values.notes ?? null },
    })
    .returning({ id: groupSeasons.id });
  return row!.id;
}

/**
 * A page of the club's groups ordered by name (keyset: name, id); archived
 * groups only if asked. Served by groups_club_idx. cursorFound is false when
 * the cursor is not a group of the club.
 */
export async function listGroupsPage(
  tx: Tx,
  clubId: string,
  page: { cursor: string | null; limit: number; includeArchived: boolean },
): Promise<{ rows: GroupWithSportRow[]; cursorFound: boolean }> {
  let anchor: { name: string; id: string } | undefined;
  if (page.cursor) {
    [anchor] = await tx
      .select({ name: groups.name, id: groups.id })
      .from(groups)
      .where(and(eq(groups.clubId, clubId), eq(groups.id, page.cursor)));
    if (!anchor) return { rows: [], cursorFound: false };
  }
  const rows = await readGroupsWithSports(tx)
    .where(
      and(
        eq(groups.clubId, clubId),
        page.includeArchived ? undefined : isNull(groups.archivedAt),
        anchor
          ? sql`(${groups.name}, ${groups.id}) > (${anchor.name}, ${anchor.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(groups.name, groups.id)
    .limit(page.limit);
  return { rows, cursorFound: true };
}

export async function activeGroupNames(
  tx: Tx,
  clubId: string,
): Promise<{ id: string; name: string }[]> {
  return tx
    .select({ id: groups.id, name: groups.name })
    .from(groups)
    .where(and(eq(groups.clubId, clubId), isNull(groups.archivedAt)));
}

/** The club's active groups by name, for choosing several (invitations, P1.15 A4). */
export async function activeGroupsOfClub(
  tx: Tx,
  clubId: string,
): Promise<{ id: string; name: string; kind: GroupRow["kind"] }[]> {
  return tx
    .select({ id: groups.id, name: groups.name, kind: groups.kind })
    .from(groups)
    .where(and(eq(groups.clubId, clubId), isNull(groups.archivedAt)))
    .orderBy(groups.name, groups.id);
}

// --- P1.10a: capacity, seasons, archiving -----------------------------------------------

export interface GroupCapacity {
  /** This season's capacity of the group, else its own; null is unlimited. */
  capacity: number | null;
  /** Open `member` functions, outstanding offers and accepted entries (leaders never count). */
  occupied: number;
}

/**
 * The group's places today (app.group_places, one statement): the capacity of
 * the season covering today in the club's time zone, else the group's own;
 * occupied = open `member` functions, outstanding offers and accepted
 * waiting-list entries (P1.10b).
 */
export async function capacityOf(tx: Tx, groupId: string): Promise<GroupCapacity> {
  const { rows } = await tx.execute<{ capacity: number | null; occupied: number }>(
    sql`SELECT capacity, occupied FROM app.group_places(${groupId})`,
  );
  const row = rows[0];
  return { capacity: row?.capacity ?? null, occupied: row?.occupied ?? 0 };
}

/** People waiting for the group (the group page shows the number). */
export async function waitingCountOf(tx: Tx, groupId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.group_waitlist_entries
    WHERE group_id = ${groupId} AND status = 'waiting'`);
  return rows[0]?.n ?? 0;
}

/** The club's seasons, newest first. */
export async function listSeasons(tx: Tx, clubId: string): Promise<SeasonRow[]> {
  return tx
    .select()
    .from(seasons)
    .where(eq(seasons.clubId, clubId))
    .orderBy(sql`${seasons.startsOn} DESC`, seasons.id)
    .limit(100);
}

/** The group's season with this day, the latest begun first. */
export async function seasonOn(
  tx: Tx,
  groupId: string,
  on: string,
): Promise<{ from: string; to: string } | null> {
  const { rows } = await tx.execute<{ starts_on: string; ends_on: string }>(sql`
    SELECT s.starts_on::text, s.ends_on::text
    FROM public.group_seasons gs JOIN public.seasons s ON s.id = gs.season_id
    WHERE gs.group_id = ${groupId}::uuid
      AND s.starts_on <= ${on}::date AND s.ends_on >= ${on}::date
    ORDER BY s.starts_on DESC LIMIT 1`);
  const r = rows[0];
  return r ? { from: r.starts_on, to: r.ends_on } : null;
}

export async function findSeason(tx: Tx, id: string): Promise<SeasonRow | null> {
  const [row] = await tx.select().from(seasons).where(eq(seasons.id, id));
  return row ?? null;
}

/** The group's per-season settings. */
export async function groupSeasonsOf(
  tx: Tx,
  groupId: string,
): Promise<{ seasonId: string; capacity: number | null; notes: string | null }[]> {
  return tx
    .select({
      seasonId: groupSeasons.seasonId,
      capacity: groupSeasons.capacity,
      notes: groupSeasons.notes,
    })
    .from(groupSeasons)
    .where(eq(groupSeasons.groupId, groupId));
}

export async function activeChildrenCount(tx: Tx, id: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.groups WHERE parent_group_id = ${id} AND archived_at IS NULL`);
  return rows[0]?.n ?? 0;
}

const OPEN_WAITLIST = ["waiting", "offered", "accepted"] as const;

export async function openWaitlistCount(tx: Tx, groupId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.group_waitlist_entries
    WHERE group_id = ${groupId} AND status IN ('waiting', 'offered', 'accepted')`);
  return rows[0]?.n ?? 0;
}

/**
 * Closes the group's open waiting-list entries by the club (archiving):
 * `removed` with the reason, decided now by the actor. Their IDs.
 */
export async function closeOpenWaitlistEntries(
  tx: Tx,
  groupId: string,
  reason: WaitlistClosedReason,
  decidedBy: string | null,
): Promise<string[]> {
  const rows = await tx
    .update(groupWaitlistEntries)
    .set({
      status: "removed",
      closedReason: reason,
      decidedAt: sql`now()`,
      decidedByPersonId: decidedBy,
      offerExpiresAt: null,
    })
    .where(
      and(
        eq(groupWaitlistEntries.groupId, groupId),
        inArray(groupWaitlistEntries.status, [...OPEN_WAITLIST]),
      ),
    )
    .returning({ id: groupWaitlistEntries.id });
  return rows.map((r) => r.id);
}

/** Brings the group's default chat channel (if made yet) up to its members (P2.10). */
export async function syncDefaultChannel(tx: Tx, groupId: string): Promise<void> {
  await tx.execute(sql`
    SELECT app.chat_sync_group(g.id) FROM public.groups g
    WHERE g.id = ${groupId}::uuid
      AND EXISTS (SELECT 1 FROM public.chats c WHERE c.default_for_group_id = g.id)`);
}

// --- Sections and collections (P3.20, ADR 0069) --------------------------------------

/** A Postgres array literal of UUIDs (validated IDs only). */
const uuids = (ids: readonly string[]): string => `{${ids.join(",")}}`;

/**
 * The groups whose reach a move of the group under the new parent changes:
 * the groups above it now and above the new parent (and the parent itself),
 * and the collections that include one of them. Read before the move.
 */
export async function reachAffectedByMove(
  tx: Tx,
  groupId: string,
  newParentId: string | null,
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    WITH above AS MATERIALIZED (
      SELECT a.ancestor_id AS id FROM public.group_ancestors a
      WHERE a.group_id = ${groupId}::uuid AND a.depth > 0
      UNION
      SELECT a.ancestor_id FROM public.group_ancestors a
      WHERE a.group_id = ${newParentId}::uuid)
    SELECT id FROM above
    UNION
    SELECT m.collection_id FROM public.group_collection_members m
    WHERE m.group_id IN (SELECT id FROM above)
    UNION
    SELECT r.collection_id FROM public.group_collection_rules r
    JOIN public.groups g ON g.id IN (SELECT id FROM above)
    WHERE r.club_id = app.current_club_id() AND app.collection_rule_matches(r, g)`);
  return rows.map((r) => r.id);
}

/** The collections that include the group (picked or by their rule). */
export async function collectionsIncluding(tx: Tx, groupId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT m.collection_id AS id FROM public.group_collection_members m
    WHERE m.group_id = ${groupId}::uuid
    UNION
    SELECT r.collection_id FROM public.group_collection_rules r
    JOIN public.groups g ON g.id = ${groupId}::uuid
    WHERE r.club_id = app.current_club_id() AND app.collection_rule_matches(r, g)`);
  return rows.map((r) => r.id);
}

export interface TreeRow {
  id: string;
  parentGroupId: string | null;
  name: string;
  kind: GroupRow["kind"];
  depth: number;
  memberCount: number;
}

/**
 * A page of the groups below a group (by group_ancestors from the group), or
 * of a collection's groups and the groups below them (depth 1 for its
 * groups), active ones only, by depth, name and id; the member counts for
 * the page only. `cursorFound` is false when the cursor is not in the tree.
 */
export async function treePage(
  tx: Tx,
  group: { id: string; kind: GroupRow["kind"] },
  page: { cursor: string | null; limit: number },
): Promise<{ rows: TreeRow[]; cursorFound: boolean }> {
  const below =
    group.kind === "collection"
      ? sql`
        SELECT a.group_id AS id, min(a.depth) + 1 AS depth
        FROM app.collection_groups(${group.id}::uuid) c
        JOIN public.group_ancestors a
          ON a.club_id = app.current_club_id() AND a.ancestor_id = c.group_id
        GROUP BY a.group_id`
      : sql`
        SELECT a.group_id AS id, a.depth FROM public.group_ancestors a
        WHERE a.club_id = app.current_club_id() AND a.ancestor_id = ${group.id}::uuid
          AND a.depth > 0`;
  const { rows } = await tx.execute<{
    id: string;
    parent_group_id: string | null;
    name: string;
    kind: GroupRow["kind"];
    depth: number;
    member_count: number;
    cursor_found: boolean;
  }>(sql`
    WITH tree AS MATERIALIZED (
      SELECT g.id, g.parent_group_id, g.name, g.kind, b.depth::int AS depth
      FROM (${below}) b JOIN public.groups g ON g.id = b.id
      WHERE g.archived_at IS NULL),
    anchor AS (SELECT depth, name, id FROM tree WHERE id = ${page.cursor}::uuid),
    items AS (
      SELECT t.* FROM tree t
      WHERE ${page.cursor}::uuid IS NULL
        OR (t.depth, t.name, t.id) > (SELECT depth, name, id FROM anchor)
      ORDER BY t.depth, t.name, t.id
      LIMIT ${page.limit})
    SELECT i.id, i.parent_group_id, i.name, i.kind, i.depth,
      (SELECT count(DISTINCT gm.person_id)::int FROM public.group_memberships gm
       WHERE gm.group_id = i.id AND gm.valid_to IS NULL) AS member_count,
      (${page.cursor}::uuid IS NULL OR EXISTS (SELECT 1 FROM anchor)) AS cursor_found
    FROM items i
    UNION ALL
    SELECT NULL, NULL, NULL, NULL, NULL, NULL,
      (${page.cursor}::uuid IS NULL OR EXISTS (SELECT 1 FROM anchor))
    WHERE NOT EXISTS (SELECT 1 FROM items)
    ORDER BY 5, 3, 1`);
  const cursorFound = rows[0]?.cursor_found ?? true;
  return {
    cursorFound,
    rows: rows
      .filter((r) => r.id !== null)
      .map((r) => ({
        id: r.id,
        parentGroupId: r.parent_group_id,
        name: r.name,
        kind: r.kind,
        depth: r.depth,
        memberCount: r.member_count,
      })),
  };
}

export type CollectionRuleRow = {
  kinds: GroupRow["kind"][] | null;
  sport: string | null;
  genderCategory: GroupRow["genderCategory"];
  birthYearFrom: number | null;
  birthYearTo: number | null;
  level: string | null;
};

/** A collection's picks (by group id) and rule. */
export async function collectionParts(
  tx: Tx,
  collectionId: string,
): Promise<{ groupIds: string[]; rule: CollectionRuleRow | null }> {
  const { rows: picks } = await tx.execute<{ groupId: string }>(sql`
    SELECT group_id AS "groupId" FROM public.group_collection_members
    WHERE collection_id = ${collectionId}::uuid ORDER BY group_id`);
  const { rows: rules } = await tx.execute<CollectionRuleRow>(sql`
    SELECT kinds, sport, gender_category AS "genderCategory",
      birth_year_from AS "birthYearFrom", birth_year_to AS "birthYearTo", level
    FROM public.group_collection_rules WHERE collection_id = ${collectionId}::uuid`);
  return { groupIds: picks.map((p) => p.groupId), rule: rules[0] ?? null };
}

/** The groups a collection gives today (picks or rule), by name. */
export async function collectionGroupLabels(
  tx: Tx,
  collectionId: string,
): Promise<{ id: string; name: string; kind: GroupRow["kind"] }[]> {
  const { rows } = await tx.execute<{ id: string; name: string; kind: GroupRow["kind"] }>(sql`
    SELECT g.id, g.name, g.kind FROM app.collection_groups(${collectionId}::uuid) c
    JOIN public.groups g ON g.id = c.group_id
    ORDER BY g.name, g.id`);
  return rows;
}

/** How many of the ids are active groups of the club that are not collections. */
export async function countPickableGroups(tx: Tx, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.groups
    WHERE id = ANY (${uuids(ids)}::uuid[]) AND club_id = app.current_club_id()
      AND kind <> 'collection' AND archived_at IS NULL`);
  return rows[0]?.n ?? 0;
}

/**
 * Replaces a collection's picks or rule (picks: the others removed, new ones
 * added; a rule: upserted). Picks and rule are exclusive, so the other part
 * goes first. True if anything changed.
 */
export async function replaceCollectionParts(
  tx: Tx,
  clubId: string,
  collectionId: string,
  parts: { groupIds: readonly string[] } | { rule: CollectionRuleRow },
): Promise<boolean> {
  if ("groupIds" in parts) {
    const dropped = await tx.execute(sql`
      WITH d1 AS (
        DELETE FROM public.group_collection_rules WHERE collection_id = ${collectionId}::uuid
        RETURNING 1),
      d2 AS (
        DELETE FROM public.group_collection_members
        WHERE collection_id = ${collectionId}::uuid
          AND NOT (group_id = ANY (${uuids(parts.groupIds)}::uuid[]))
        RETURNING 1)
      SELECT (SELECT count(*) FROM d1) + (SELECT count(*) FROM d2) AS n`);
    const added = await tx.execute(sql`
      INSERT INTO public.group_collection_members (id, club_id, collection_id, group_id)
      SELECT uuidv7(), ${clubId}::uuid, ${collectionId}::uuid, x
      FROM unnest(${uuids(parts.groupIds)}::uuid[]) AS x
      ON CONFLICT (collection_id, group_id) DO NOTHING
      RETURNING 1`);
    return Number((dropped.rows[0] as { n: string | number }).n) > 0 || added.rows.length > 0;
  }
  const r = parts.rule;
  const { rows: dropped } = await tx.execute(sql`
    DELETE FROM public.group_collection_members WHERE collection_id = ${collectionId}::uuid
    RETURNING 1`);
  const { rows } = await tx.execute(sql`
    INSERT INTO public.group_collection_rules
      (id, club_id, collection_id, kinds, sport, gender_category, birth_year_from, birth_year_to, level)
    VALUES (uuidv7(), ${clubId}::uuid, ${collectionId}::uuid,
      ${r.kinds ? `{${r.kinds.join(",")}}` : null}::text[], ${r.sport}, ${r.genderCategory},
      ${r.birthYearFrom}::int, ${r.birthYearTo}::int, ${r.level})
    ON CONFLICT (collection_id) DO UPDATE SET
      kinds = EXCLUDED.kinds, sport = EXCLUDED.sport, gender_category = EXCLUDED.gender_category,
      birth_year_from = EXCLUDED.birth_year_from, birth_year_to = EXCLUDED.birth_year_to,
      level = EXCLUDED.level
    WHERE (group_collection_rules.kinds, group_collection_rules.sport,
           group_collection_rules.gender_category, group_collection_rules.birth_year_from,
           group_collection_rules.birth_year_to, group_collection_rules.level)
      IS DISTINCT FROM (EXCLUDED.kinds, EXCLUDED.sport, EXCLUDED.gender_category,
           EXCLUDED.birth_year_from, EXCLUDED.birth_year_to, EXCLUDED.level)
    RETURNING 1`);
  return dropped.length > 0 || rows.length > 0;
}
