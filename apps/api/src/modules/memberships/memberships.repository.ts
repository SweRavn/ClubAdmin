// SPDX-License-Identifier: AGPL-3.0-only
import { and, eq, inArray, isNull, registerConditions, schema, sql, type Tx } from "@laganda/db";
import type { GroupFunction, GroupKind, ProfileFieldValues } from "@laganda/shared";

const { clubMemberships, groupMemberships } = schema;

export type ClubMembershipRow = typeof clubMemberships.$inferSelect;
export type GroupMembershipRow = typeof groupMemberships.$inferSelect;

export async function insertMembership(
  tx: Tx,
  values: typeof clubMemberships.$inferInsert,
): Promise<ClubMembershipRow> {
  const [row] = await tx.insert(clubMemberships).values(values).returning();
  return row!;
}

export async function findOpenMembership(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<ClubMembershipRow | null> {
  const [row] = await tx
    .select()
    .from(clubMemberships)
    .where(
      and(
        eq(clubMemberships.clubId, clubId),
        eq(clubMemberships.personId, personId),
        isNull(clubMemberships.validTo),
      ),
    )
    .for("update");
  return row ?? null;
}

export async function findMembership(tx: Tx, id: string): Promise<ClubMembershipRow | null> {
  const [row] = await tx
    .select()
    .from(clubMemberships)
    .where(eq(clubMemberships.id, id))
    .for("update");
  return row ?? null;
}

/**
 * When a membership ending on `date` (in the club's time zone) ends: now for
 * today or no date, the end of an earlier day, null for a future day.
 */
/** The start of a calendar day in a time zone; null for a day after today there. */
export async function startOfDay(tx: Tx, date: string, timeZone: string): Promise<Date | null> {
  const { rows } = await tx.execute<{ start_at: string; future: boolean }>(sql`
    SELECT ${date}::date::timestamp AT TIME ZONE ${timeZone} AS start_at,
      ${date}::date > (now() AT TIME ZONE ${timeZone})::date AS future`);
  const row = rows[0]!;
  return row.future ? null : new Date(row.start_at);
}

export async function endOfDay(
  tx: Tx,
  date: string | null,
  timeZone: string,
): Promise<Date | null> {
  if (date === null) return new Date();
  const { rows } = await tx.execute<{ end_at: string; today: boolean; future: boolean }>(sql`
    SELECT (${date}::date + 1)::timestamp AT TIME ZONE ${timeZone} AS end_at,
      ${date}::date = (now() AT TIME ZONE ${timeZone})::date AS today,
      ${date}::date > (now() AT TIME ZONE ${timeZone})::date AS future`);
  const row = rows[0]!;
  if (row.future) return null;
  return row.today ? new Date() : new Date(row.end_at);
}

export async function updateMembership(
  tx: Tx,
  id: string,
  values: Partial<typeof clubMemberships.$inferInsert>,
): Promise<void> {
  await tx.update(clubMemberships).set(values).where(eq(clubMemberships.id, id));
}

export async function insertGroupMembership(
  tx: Tx,
  values: typeof groupMemberships.$inferInsert,
): Promise<GroupMembershipRow> {
  const [row] = await tx.insert(groupMemberships).values(values).returning();
  return row!;
}

export async function findGroupMembership(tx: Tx, id: string): Promise<GroupMembershipRow | null> {
  const [row] = await tx
    .select()
    .from(groupMemberships)
    .where(eq(groupMemberships.id, id))
    .for("update");
  return row ?? null;
}

export async function endGroupMembership(tx: Tx, id: string): Promise<void> {
  await tx
    .update(groupMemberships)
    .set({ validTo: sql`now()` })
    .where(eq(groupMemberships.id, id));
}

/** The person's open leader roles (`group.lead`, P1.15) in the club's groups. */
export async function leaderFunctionsOfPerson(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<{ id: string; groupId: string; function: GroupFunction }[]> {
  return tx
    .select({
      id: groupMemberships.id,
      groupId: groupMemberships.groupId,
      function: groupMemberships.function,
    })
    .from(groupMemberships)
    .where(
      and(
        eq(groupMemberships.clubId, clubId),
        eq(groupMemberships.personId, personId),
        isNull(groupMemberships.validTo),
        eq(groupMemberships.leads, true),
      ),
    )
    .orderBy(groupMemberships.groupId, groupMemberships.function);
}

/** Ends all open group memberships of a person in the club; returns their IDs. */
export async function endGroupMembershipsOfPerson(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<string[]> {
  const ended = await tx
    .update(groupMemberships)
    .set({ validTo: sql`now()` })
    .where(
      and(
        eq(groupMemberships.clubId, clubId),
        eq(groupMemberships.personId, personId),
        isNull(groupMemberships.validTo),
      ),
    )
    .returning({ id: groupMemberships.id });
  return ended.map((r) => r.id);
}

/** "Members of group": active rows, served by group_memberships_group_idx. */
export function groupMembersQuery(tx: Tx, clubId: string, groupId: string) {
  return tx
    .select({
      id: groupMemberships.id,
      personId: groupMemberships.personId,
      function: groupMemberships.function,
      leads: groupMemberships.leads,
    })
    .from(groupMemberships)
    .where(
      and(
        eq(groupMemberships.clubId, clubId),
        eq(groupMemberships.groupId, groupId),
        isNull(groupMemberships.validTo),
      ),
    )
    .orderBy(groupMemberships.id);
}

/** "My clubs" (by person, across clubs): club_memberships_person_active_idx. */
export function clubsOfPersonQuery(tx: Tx, personId: string) {
  return tx
    .select({
      clubId: clubMemberships.clubId,
      membershipId: clubMemberships.id,
      status: clubMemberships.status,
    })
    .from(clubMemberships)
    .where(and(eq(clubMemberships.personId, personId), isNull(clubMemberships.validTo)))
    .orderBy(clubMemberships.clubId);
}

/** The clubs of several people's open memberships (by person, its index). */
export function clubsOfPeopleQuery(tx: Tx, personIds: readonly string[]) {
  return tx
    .select({ personId: clubMemberships.personId, clubId: clubMemberships.clubId })
    .from(clubMemberships)
    .where(and(inArray(clubMemberships.personId, [...personIds]), isNull(clubMemberships.validTo)));
}

/** "My groups" (by person, across clubs): group_memberships_person_idx. */
export function groupsOfPersonQuery(tx: Tx, personId: string) {
  return tx
    .select({
      clubId: groupMemberships.clubId,
      groupId: groupMemberships.groupId,
      function: groupMemberships.function,
    })
    .from(groupMemberships)
    .where(and(eq(groupMemberships.personId, personId), isNull(groupMemberships.validTo)))
    .orderBy(groupMemberships.groupId);
}

export async function activeMemberIds(tx: Tx, clubId: string): Promise<string[]> {
  const rows = await tx
    .select({ personId: clubMemberships.personId })
    .from(clubMemberships)
    .where(and(eq(clubMemberships.clubId, clubId), isNull(clubMemberships.validTo)));
  return rows.map((r) => r.personId);
}

export type GroupMember = {
  id: string;
  personId: string;
  function: GroupFunction;
  /** The role counts as the group's leader (`group.lead`, P1.15). */
  leads: boolean;
};

export interface GroupMembersPageRow {
  totalCount: number;
  cursorFound: boolean;
  items: {
    personId: string;
    functions: GroupFunction[];
    memberships: { id: string; function: GroupFunction; roleId: string }[];
    /** Only a guest of the group (P2.10). */
    guest: boolean;
    /** The values of the profile's fields (P3.23); null without any. */
    fields: ProfileFieldValues | null;
  }[];
}

/**
 * One page of a group's roster, ordered by name, from app.visible_group_members
 * (protected persons are left out unless the transaction is viewerPrivileged,
 * ADR 0022), plus the total number of members as an aggregate. One statement;
 * served by group_memberships_group_idx. Returns IDs only.
 */
export async function groupMembersPage(
  tx: Tx,
  clubId: string,
  groupId: string,
  page: { cursor: string | null; limit: number },
): Promise<GroupMembersPageRow> {
  const { rows } = await tx.execute<{
    total_count: number;
    cursor_found: boolean;
    items: GroupMembersPageRow["items"];
  }>(groupMembersPageQuery(clubId, groupId, page));
  const row = rows[0]!;
  return { totalCount: row.total_count, cursorFound: row.cursor_found, items: row.items };
}

/** The statement of groupMembersPage (query-plans test). */
export function groupMembersPageQuery(
  clubId: string,
  groupId: string,
  page: { cursor: string | null; limit: number },
) {
  return sql`
    WITH anchor AS (
      SELECT v.sort_given_name, v.person_id FROM app.visible_group_members v
      WHERE v.club_id = ${clubId} AND v.group_id = ${groupId} AND v.person_id = ${page.cursor}
      LIMIT 1
    ), page AS (
      SELECT v.person_id, array_agg(v.function ORDER BY v.function) AS functions,
        jsonb_agg(jsonb_build_object('id', v.id, 'function', v.function, 'roleId', v.role_id) ORDER BY v.function) AS memberships,
        -- Only a guest (P2.10): every membership has a guest role.
        bool_and(v.guest) AS guest,
        row_number() OVER (ORDER BY v.sort_given_name, v.person_id) AS ord
      FROM app.visible_group_members v
      WHERE v.club_id = ${clubId} AND v.group_id = ${groupId}
        AND (${page.cursor}::uuid IS NULL
          OR (v.sort_given_name, v.person_id) > (SELECT a.sort_given_name, a.person_id FROM anchor a))
      GROUP BY v.person_id, v.sort_given_name
      ORDER BY v.sort_given_name, v.person_id
      LIMIT ${page.limit}
    ), details AS (
      -- The profile's details (P3.23), from the membership that takes part.
      SELECT DISTINCT ON (gm.person_id) gm.person_id, gm.profile_fields AS fields
      FROM public.group_memberships gm
      WHERE gm.club_id = ${clubId} AND gm.group_id = ${groupId} AND gm.valid_to IS NULL
        AND gm.profile_fields <> '{}'
      ORDER BY gm.person_id, gm.participates DESC, gm.id
    )
    SELECT
      (SELECT count(DISTINCT gm.person_id)::int FROM public.group_memberships gm
       WHERE gm.club_id = ${clubId} AND gm.group_id = ${groupId} AND gm.valid_to IS NULL) AS total_count,
      (${page.cursor}::uuid IS NULL OR EXISTS (SELECT 1 FROM anchor)) AS cursor_found,
      coalesce((SELECT jsonb_agg(jsonb_build_object('personId', p.person_id, 'functions', p.functions, 'memberships', p.memberships, 'guest', p.guest,
        'fields', d.fields) ORDER BY p.ord) FROM page p LEFT JOIN details d ON d.person_id = p.person_id), '[]') AS items`;
}

// --- P1.10a: group administration ------------------------------------------------------

/** Ends every open membership of the group (archiving); the ended rows. */
export async function endOpenMembershipsOfGroup(
  tx: Tx,
  groupId: string,
): Promise<
  { id: string; personId: string; function: GroupFunction; participates: boolean; leads: boolean }[]
> {
  return tx
    .update(groupMemberships)
    .set({ validTo: sql`now()` })
    .where(and(eq(groupMemberships.groupId, groupId), isNull(groupMemberships.validTo)))
    .returning({
      id: groupMemberships.id,
      personId: groupMemberships.personId,
      function: groupMemberships.function,
      participates: groupMemberships.participates,
      leads: groupMemberships.leads,
    });
}

/** Open functions of the group by kind (the archive preview). */
export async function openMembershipCounts(
  tx: Tx,
  groupId: string,
): Promise<{ members: number; leaders: number }> {
  const { rows } = await tx.execute<{ members: number; leaders: number }>(sql`
    SELECT count(*) FILTER (WHERE participates)::int AS members,
      count(*) FILTER (WHERE leads)::int AS leaders
    FROM public.group_memberships WHERE group_id = ${groupId} AND valid_to IS NULL`);
  return rows[0] ?? { members: 0, leaders: 0 };
}

/**
 * Whether a person may own a group in the club (P1.10a): their open club
 * membership's status, their birth date and whether they have a login
 * (app.person_has_account: accounts are otherwise visible only to their
 * person). Null when they are not (or no longer) a member.
 */
export async function ownerFacts(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<{ status: string; birthDate: string | null; hasLogin: boolean } | null> {
  const { rows } = await tx.execute<{
    status: string;
    birth_date: string | null;
    has_login: boolean;
  }>(sql`
    SELECT m.status, p.birth_date::text AS birth_date, app.person_has_account(m.person_id) AS has_login
    FROM public.club_memberships m JOIN public.people p ON p.id = m.person_id
    WHERE m.club_id = ${clubId} AND m.person_id = ${personId} AND m.valid_to IS NULL
    LIMIT 1`);
  const row = rows[0];
  return row ? { status: row.status, birthDate: row.birth_date, hasLogin: row.has_login } : null;
}

export interface CandidateRow {
  personId: string;
  birthYear: number | null;
  memberNumber: number | null;
}

/**
 * Club members (active or paused) matching a name or member number who do
 * not hold the function in the group (P1.10a), ordered like the roster
 * (given name, person ID; keyset on that). From app.register_entries:
 * protected members only for privileged transactions (ADR 0022); the name
 * search uses people_name_trgm_idx.
 */
export async function groupCandidates(
  tx: Tx,
  clubId: string,
  groupId: string,
  query: { q: string; function: GroupFunction | null; cursor: string | null; limit: number },
): Promise<{ rows: CandidateRow[]; cursorFound: boolean }> {
  const conditions = registerConditions(clubId, { q: query.q });
  const { rows } = await tx.execute<{
    person_id: string;
    birth_year: number | null;
    member_number: number | null;
    cursor_found: boolean;
  }>(sql`
    WITH anchor AS (
      SELECT a.sort_given_name, a.person_id FROM app.register_entries a
      WHERE a.club_id = ${clubId} AND a.person_id = ${query.cursor}::uuid LIMIT 1
    )
    SELECT e.person_id, extract(year FROM e.birth_date)::int AS birth_year, e.member_number,
      (${query.cursor}::uuid IS NULL OR EXISTS (SELECT 1 FROM anchor)) AS cursor_found
    FROM app.register_entries e
    WHERE ${conditions} AND e.visible AND e.valid_to IS NULL
      AND (${query.function}::text IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.group_memberships gm
        WHERE gm.group_id = ${groupId} AND gm.person_id = e.person_id
          AND gm.function = ${query.function} AND gm.valid_to IS NULL))
      AND (${query.cursor}::uuid IS NULL
        OR (e.sort_given_name, e.person_id) > (SELECT a.sort_given_name, a.person_id FROM anchor a))
    ORDER BY e.sort_given_name, e.person_id
    LIMIT ${query.limit}`);
  if (query.cursor && rows.length === 0) {
    const { rows: found } = await tx.execute<{ ok: boolean }>(sql`
      SELECT true AS ok FROM app.register_entries
      WHERE club_id = ${clubId} AND person_id = ${query.cursor}::uuid LIMIT 1`);
    return { rows: [], cursorFound: found.length > 0 };
  }
  return {
    rows: rows.map((r) => ({
      personId: r.person_id,
      birthYear: r.birth_year,
      memberNumber: r.member_number,
    })),
    cursorFound: rows[0]?.cursor_found ?? true,
  };
}

/** Whether the person holds the function in the group now. */
/** Whether the person takes part in the group now (a role with `group.participate`, P1.15). */
export async function takesPartInGroup(
  tx: Tx,
  groupId: string,
  personId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: groupMemberships.id })
    .from(groupMemberships)
    .where(
      and(
        eq(groupMemberships.groupId, groupId),
        eq(groupMemberships.personId, personId),
        eq(groupMemberships.participates, true),
        isNull(groupMemberships.validTo),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Active members of the club found by name or member number (P2.10: called up
 * from other groups), visible to the viewer, by given name; at most `limit`.
 */
export async function activeMembersMatching(
  tx: Tx,
  clubId: string,
  q: string,
  limit: number,
): Promise<string[]> {
  const conditions = registerConditions(clubId, { q });
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT e.person_id FROM app.register_entries e
    WHERE ${conditions} AND e.visible AND e.valid_to IS NULL AND e.status = 'active'
    ORDER BY e.sort_given_name, e.person_id
    LIMIT ${limit}`);
  return rows.map((r) => r.person_id);
}

/** Which of these people have an active (not paused) open membership of the club. */
export async function activeMembers(
  tx: Tx,
  clubId: string,
  personIds: readonly string[],
): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT m.person_id FROM public.club_memberships m
    WHERE m.club_id = ${clubId} AND m.valid_to IS NULL AND m.status = 'active'
      AND m.person_id = ANY (${`{${[...new Set(personIds)].join(",")}}`}::uuid[])`);
  return new Set(rows.map((r) => r.person_id));
}

// --- P2.11: kit (sizes' lists and jersey numbers) ----------------------------------------

export interface KitRosterRow {
  personId: string;
  membershipId: string | null;
  jerseyNumber: number | null;
}

/**
 * A page of the people whose kit is listed, keyset by person: a group's
 * participants (open memberships, with the number), or the club's active
 * members (one group's participants with `groupId`).
 */
export async function kitRoster(
  tx: Tx,
  clubId: string,
  scope: { groupId: string; members: "group" | "club" } | { groupId: null; members: "club" },
  page: { cursor: string | null; limit: number },
): Promise<KitRosterRow[]> {
  const after = page.cursor ? sql`AND x.person_id > ${page.cursor}::uuid` : sql``;
  const { rows } = await tx.execute<{
    person_id: string;
    membership_id: string | null;
    jersey_number: number | null;
  }>(
    scope.members === "group" || scope.groupId
      ? sql`
          SELECT x.person_id, x.membership_id, x.jersey_number FROM (
            SELECT DISTINCT ON (gm.person_id) gm.person_id, gm.id AS membership_id, gm.jersey_number
            FROM public.group_memberships gm
            ${
              scope.members === "club"
                ? sql`JOIN public.club_memberships m ON m.club_id = gm.club_id
                    AND m.person_id = gm.person_id AND m.valid_to IS NULL AND m.status = 'active'`
                : sql``
            }
            WHERE gm.club_id = ${clubId}::uuid AND gm.group_id = ${scope.groupId}::uuid
              AND gm.valid_to IS NULL AND gm.participates
            ORDER BY gm.person_id, gm.jersey_number NULLS LAST) x
          WHERE true ${after}
          ORDER BY x.person_id LIMIT ${page.limit}`
      : sql`
          SELECT x.person_id, NULL::uuid AS membership_id, NULL::smallint AS jersey_number
          FROM public.club_memberships x
          WHERE x.club_id = ${clubId}::uuid AND x.valid_to IS NULL AND x.status = 'active' ${after}
          ORDER BY x.person_id LIMIT ${page.limit}`,
  );
  return rows.map((r) => ({
    personId: r.person_id,
    membershipId: r.membership_id,
    jerseyNumber: r.jersey_number,
  }));
}

/** Sets an open membership's jersey number; null when it is not the group's or ended. */
export async function setJerseyNumber(
  tx: Tx,
  groupId: string,
  membershipId: string,
  jerseyNumber: number | null,
): Promise<{ id: string; previous: number | null } | null> {
  const { rows } = await tx.execute<{ id: string; previous: number | null }>(sql`
    UPDATE public.group_memberships gm SET jersey_number = ${jerseyNumber}
    FROM (SELECT id, jersey_number AS previous FROM public.group_memberships
      WHERE id = ${membershipId}::uuid FOR UPDATE) old
    WHERE gm.id = old.id AND gm.group_id = ${groupId}::uuid AND gm.valid_to IS NULL
      AND gm.participates
    RETURNING gm.id, old.previous`);
  return rows[0] ?? null;
}

/** An open membership's values of the profile's fields, locked; null when it is not the group's. */
export async function lockMemberFields(
  tx: Tx,
  groupId: string,
  membershipId: string,
): Promise<ProfileFieldValues | null> {
  const { rows } = await tx.execute<{ profile_fields: ProfileFieldValues }>(sql`
    SELECT profile_fields FROM public.group_memberships
    WHERE id = ${membershipId} AND group_id = ${groupId} AND valid_to IS NULL FOR UPDATE`);
  return rows[0]?.profile_fields ?? null;
}

export async function setMemberFields(
  tx: Tx,
  membershipId: string,
  values: ProfileFieldValues,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.group_memberships SET profile_fields = ${JSON.stringify(values)}::jsonb
    WHERE id = ${membershipId}`);
}

// --- P3.20: reached members ------------------------------------------------------------

export interface ReachedMemberRow {
  /** One of the person's memberships in the group (the cursor). */
  membershipId: string;
  personId: string;
  groupId: string;
  groupName: string;
  groupKind: GroupKind;
  functions: GroupFunction[];
}

/**
 * A page of the people a section or collection reaches (app.reached_groups:
 * the group and everything below it, or a collection's groups and
 * everything below them), one item per person and group, by group name and
 * then person, from app.visible_group_members (protected people are left
 * out unless the transaction is viewerPrivileged, ADR 0022). One statement;
 * the reached groups by group_ancestors, their members by
 * group_memberships_group_idx. Bounded by the section's size, not the
 * club's. IDs only.
 */
export async function reachedMembersPage(
  tx: Tx,
  clubId: string,
  groupId: string,
  page: { cursor: string | null; limit: number },
): Promise<{ cursorFound: boolean; items: ReachedMemberRow[] }> {
  const { rows } = await tx.execute<{ cursor_found: boolean; items: ReachedMemberRow[] }>(sql`
    WITH reached AS MATERIALIZED (
      SELECT g.id, g.name, g.kind FROM app.reached_groups(${groupId}::uuid) r
      JOIN public.groups g ON g.id = r.group_id
      WHERE g.club_id = ${clubId}::uuid AND g.archived_at IS NULL),
    anchor AS (
      SELECT g.name, g.id AS group_id, v.sort_given_name, v.person_id
      FROM app.visible_group_members v JOIN reached g ON g.id = v.group_id
      WHERE v.club_id = ${clubId}::uuid AND v.id = ${page.cursor}::uuid
      LIMIT 1),
    page AS (
      SELECT min(v.id::text)::uuid AS membership_id, v.person_id, g.id AS group_id,
        g.name AS group_name, g.kind AS group_kind,
        array_agg(DISTINCT v.function) AS functions,
        row_number() OVER (ORDER BY g.name, g.id, v.sort_given_name, v.person_id) AS ord
      FROM reached g
      JOIN app.visible_group_members v ON v.club_id = ${clubId}::uuid AND v.group_id = g.id
      WHERE ${page.cursor}::uuid IS NULL
        OR (g.name, g.id, v.sort_given_name, v.person_id)
          > (SELECT a.name, a.group_id, a.sort_given_name, a.person_id FROM anchor a)
      GROUP BY g.name, g.id, g.kind, v.sort_given_name, v.person_id
      ORDER BY g.name, g.id, v.sort_given_name, v.person_id
      LIMIT ${page.limit})
    SELECT (${page.cursor}::uuid IS NULL OR EXISTS (SELECT 1 FROM anchor)) AS cursor_found,
      coalesce((SELECT jsonb_agg(jsonb_build_object(
        'membershipId', p.membership_id, 'personId', p.person_id, 'groupId', p.group_id,
        'groupName', p.group_name, 'groupKind', p.group_kind, 'functions', p.functions)
        ORDER BY p.ord) FROM page p), '[]') AS items`);
  const row = rows[0]!;
  return { cursorFound: row.cursor_found, items: row.items };
}
