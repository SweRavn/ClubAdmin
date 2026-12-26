// SPDX-License-Identifier: AGPL-3.0-only
import { asc, eq, getTableColumns, inArray, schema, sql, type Tx } from "@laganda/db";

const { clubs, clubPhoneNumbers } = schema;

export type PhoneNumberRow = typeof clubPhoneNumbers.$inferSelect;

export type ClubRow = typeof clubs.$inferSelect;
export type NewClubRow = typeof clubs.$inferInsert;

export async function insertClub(tx: Tx, values: NewClubRow): Promise<void> {
  await tx.insert(clubs).values(values);
}

export async function findClub(tx: Tx, id: string): Promise<ClubRow | null> {
  const [row] = await tx.select().from(clubs).where(eq(clubs.id, id));
  return row ?? null;
}

export async function findClubs(tx: Tx, ids: readonly string[]): Promise<ClubRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select()
    .from(clubs)
    .where(inArray(clubs.id, [...ids]));
}

/** A club with its look (ADR 0092), as `app.club_look_of` answers it; the club-looks module reads it. */
export type ClubWithLook = ClubRow & { look: unknown };

/** The same with their looks, in the same statement: every page asks for them. */
export async function findClubsWithLooks(tx: Tx, ids: readonly string[]): Promise<ClubWithLook[]> {
  if (ids.length === 0) return [];
  return tx
    .select({
      ...getTableColumns(clubs),
      look: sql<unknown>`app.club_look_of(${clubs.id}, ${clubs.profileKey}, ${clubs.profileId})`,
    })
    .from(clubs)
    .where(inArray(clubs.id, [...ids]));
}

/** Row lock serialising manager changes and member numbers of one club. */
export async function lockClub(tx: Tx, id: string): Promise<ClubRow | null> {
  const [row] = await tx.select().from(clubs).where(eq(clubs.id, id)).for("update");
  return row ?? null;
}

export async function updateClub(tx: Tx, id: string, values: Partial<NewClubRow>): Promise<void> {
  await tx.update(clubs).set(values).where(eq(clubs.id, id));
}

export async function listClubs(tx: Tx): Promise<ClubRow[]> {
  return tx.select().from(clubs).orderBy(clubs.name);
}

/** The club's phone numbers in the order shown (P1.6b). */
export async function phoneNumbers(tx: Tx, clubId: string): Promise<PhoneNumberRow[]> {
  return tx
    .select()
    .from(clubPhoneNumbers)
    .where(eq(clubPhoneNumbers.clubId, clubId))
    .orderBy(asc(clubPhoneNumbers.sortOrder));
}

/** Replaces the club's phone numbers (at most ten rows: delete and insert). */
export async function replacePhoneNumbers(
  tx: Tx,
  clubId: string,
  numbers: readonly { label: string; number: string }[],
): Promise<void> {
  await tx.delete(clubPhoneNumbers).where(eq(clubPhoneNumbers.clubId, clubId));
  if (numbers.length === 0) return;
  await tx
    .insert(clubPhoneNumbers)
    .values(numbers.map((n, i) => ({ clubId, label: n.label, number: n.number, sortOrder: i })));
}

/** What an operator sees of a club: never its email, phone numbers or people (P3.26). */
export interface OperatorClubRow {
  id: string;
  name: string;
  country: string;
  accessState: string;
  accessStateSource: string | null;
  createdAt: Date;
  graceUntil: Date | null;
  graceExtended: boolean;
}

const OPERATOR_CLUB_COLUMNS = sql`c.id, c.name, c.country, c.access_state, c.access_state_source,
  c.created_at::text, c.administrators_grace_until::text AS grace_until,
  c.administrators_grace_extended_at IS NOT NULL AS grace_extended`;

type OperatorClubDb = {
  id: string;
  name: string;
  country: string;
  access_state: string;
  access_state_source: string | null;
  created_at: string;
  grace_until: string | null;
  grace_extended: boolean;
};

const operatorClub = (r: OperatorClubDb): OperatorClubRow => ({
  id: r.id,
  name: r.name,
  country: r.country,
  accessState: r.access_state,
  accessStateSource: r.access_state_source,
  createdAt: new Date(r.created_at),
  graceUntil: r.grace_until ? new Date(r.grace_until) : null,
  graceExtended: r.grace_extended,
});

/**
 * Clubs for the operators' list, newest first (by ID), through the
 * ops_clubs lookup. A search uses the trigram index on the name;
 * `noManager` starts from last night's count (club_stats_no_manager_idx).
 */
export async function operatorClubs(
  tx: Tx,
  filter: {
    q?: string | undefined;
    accessState?: string | undefined;
    noManager: boolean;
    /** With an open invitation from an operator. */
    invited: boolean;
  },
  cursor: string | null,
  limit: number,
): Promise<OperatorClubRow[]> {
  const pattern = filter.q ? `%${filter.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%` : null;
  await tx.execute(sql`SELECT set_config('app.lookup', 'ops_clubs', true)`);
  const { rows } = await tx.execute<OperatorClubDb>(sql`
    SELECT ${OPERATOR_CLUB_COLUMNS} FROM public.clubs c
    WHERE true
      ${cursor ? sql`AND c.id < ${cursor}::uuid` : sql``}
      ${pattern ? sql`AND lower(c.name) LIKE ${pattern}` : sql``}
      ${filter.accessState ? sql`AND c.access_state = ${filter.accessState}` : sql``}
      ${
        filter.noManager
          ? sql`AND c.id IN (SELECT n.club_id FROM ops.club_stats n WHERE n.managers = 0)`
          : sql``
      }
      ${filter.invited ? sql`AND c.id IN (SELECT ops.clubs_with_operator_invitation())` : sql``}
    ORDER BY c.id DESC LIMIT ${limit}`);
  return rows.map(operatorClub);
}

/**
 * Names of clubs for an operator who writes to them (`messages`, P3.26 part
 * C), through the ops_messages lookup; the search uses the trigram index.
 */
export async function clubNamesForMessages(
  tx: Tx,
  filter: { ids: readonly string[] } | { q: string; limit: number },
): Promise<{ id: string; name: string }[]> {
  await tx.execute(sql`SELECT set_config('app.lookup', 'ops_messages', true)`);
  const { rows } = await tx.execute<{ id: string; name: string }>(
    "ids" in filter
      ? sql`SELECT id, name FROM public.clubs WHERE id = ANY (${`{${filter.ids.join(",")}}`}::uuid[])
          ORDER BY name, id`
      : sql`SELECT id, name FROM public.clubs
          WHERE status <> 'archived'
            AND lower(name) LIKE ${`%${filter.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`}
          ORDER BY name, id LIMIT ${filter.limit}`,
  );
  return rows;
}

/** One club for an operator, in the club's own context. */
export async function operatorClubById(tx: Tx, clubId: string): Promise<OperatorClubRow | null> {
  const { rows } = await tx.execute<OperatorClubDb>(sql`
    SELECT ${OPERATOR_CLUB_COLUMNS} FROM public.clubs c WHERE c.id = ${clubId}::uuid`);
  return rows[0] ? operatorClub(rows[0]) : null;
}
