// SPDX-License-Identifier: AGPL-3.0-only
// The settings behind the public pages (P3.11, ADR 0077), in the club's own
// context. What visitors read comes from the functions of migration 0104.
import { sql, type Tx } from "@laganda/db";
import type { PublicGroupItem, PublicMarkItem, PublicShows, PublicTheme } from "@laganda/shared";

const array = (values: readonly string[]) => `{${values.join(",")}}`;

export interface SiteRow {
  id: string;
  turnedOnAt: string | null;
  theme: PublicTheme;
  /** The old column, written alongside the club's look (migration 0147). */
  storedColour: string;
  about: string | null;
  blocks: { key: string; shown: boolean }[];
  groupItems: PublicGroupItem[];
  indexed: boolean;
}
const SITE = sql.raw(`id, turned_on_at AS "turnedOnAt", theme, primary_colour AS "storedColour",
  about, blocks, group_items AS "groupItems", indexed`);

export async function findSite(tx: Tx, clubId: string): Promise<SiteRow | null> {
  const { rows } = await tx.execute<SiteRow & Record<string, unknown>>(sql`
    SELECT ${SITE} FROM public.club_public_sites WHERE club_id = ${clubId}`);
  return rows[0] ?? null;
}

/** The club's page, made (off, with its groups' addresses) the first time it is needed. */
export async function lockSite(tx: Tx, clubId: string): Promise<SiteRow> {
  const read = async () => {
    const { rows } = await tx.execute<SiteRow & Record<string, unknown>>(sql`
      SELECT ${SITE} FROM public.club_public_sites WHERE club_id = ${clubId} FOR UPDATE`);
    return rows[0];
  };
  const site = await read();
  if (site) return site;
  await tx.execute(sql`
    INSERT INTO public.club_public_sites (club_id) VALUES (${clubId}) ON CONFLICT DO NOTHING`);
  await tx.execute(sql`SELECT app.ensure_group_public_settings(${clubId})`);
  return (await read())!;
}

export async function updateSite(
  tx: Tx,
  site: Omit<SiteRow, "turnedOnAt" | "storedColour">,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.club_public_sites SET theme = ${site.theme},
      about = ${site.about}, blocks = ${JSON.stringify(site.blocks)}::jsonb,
      group_items = ${array(site.groupItems)}::text[], indexed = ${site.indexed}
    WHERE id = ${site.id}`);
}

export async function setOn(tx: Tx, siteId: string, by: string | null): Promise<void> {
  await tx.execute(sql`
    UPDATE public.club_public_sites
    SET turned_on_at = CASE WHEN ${by}::uuid IS NULL THEN NULL ELSE now() END,
      turned_on_by_person_id = ${by}
    WHERE id = ${siteId}`);
}

// --- Groups ------------------------------------------------------------------------

export interface GroupSettingsRow {
  groupId: string;
  slug: string;
  items: PublicGroupItem[];
  shows: PublicShows;
  introduction: string | null;
  memberPosts: boolean;
  /** Hidden by a mark of the club or the group. */
  hidden: boolean;
}

export async function groupSettings(
  tx: Tx,
  clubId: string,
  options: { groupId?: string; lock?: boolean } = {},
): Promise<GroupSettingsRow[]> {
  const { rows } = await tx.execute<GroupSettingsRow & Record<string, unknown>>(sql`
    SELECT s.group_id AS "groupId", s.slug, s.items, s.shows, s.introduction,
      s.member_posts AS "memberPosts",
      EXISTS (SELECT 1 FROM public.public_marks m WHERE m.club_id = s.club_id
        AND m.item = 'groups' AND m.source_id = s.group_id AND NOT m.shown) AS hidden
    FROM public.group_public_settings s
    WHERE s.club_id = ${clubId}
      AND (${options.groupId ?? null}::uuid IS NULL OR s.group_id = ${options.groupId ?? null}::uuid)
    ${options.lock ? sql`FOR UPDATE OF s` : sql``}`);
  return rows;
}

export async function updateGroupSettings(
  tx: Tx,
  row: Pick<GroupSettingsRow, "groupId" | "items" | "shows" | "introduction" | "memberPosts">,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.group_public_settings SET items = ${array(row.items)}::text[],
      shows = ${row.shows}, introduction = ${row.introduction}, member_posts = ${row.memberPosts}
    WHERE group_id = ${row.groupId}`);
}

// --- Marks -------------------------------------------------------------------------

export async function findMark(
  tx: Tx,
  clubId: string,
  item: PublicMarkItem,
  sourceId: string,
): Promise<boolean | null> {
  const { rows } = await tx.execute<{ shown: boolean }>(sql`
    SELECT shown FROM public.public_marks
    WHERE club_id = ${clubId} AND item = ${item} AND source_id = ${sourceId}`);
  return rows[0]?.shown ?? null;
}

/** Sets a mark; its ID when something changed. */
export async function putMark(
  tx: Tx,
  mark: { clubId: string; item: PublicMarkItem; sourceId: string; shown: boolean; by: string },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.public_marks AS m (club_id, item, source_id, shown, marked_by_person_id)
    VALUES (${mark.clubId}, ${mark.item}, ${mark.sourceId}, ${mark.shown}, ${mark.by})
    ON CONFLICT (club_id, item, source_id) DO UPDATE
      SET shown = excluded.shown, marked_by_person_id = excluded.marked_by_person_id
      WHERE m.shown <> excluded.shown
    RETURNING id`);
  return rows[0]?.id ?? null;
}

// --- Contacts ----------------------------------------------------------------------

export interface ContactRow {
  id: string;
  groupId: string | null;
  roleId: string | null;
  label: string | null;
  email: string | null;
  phone: string | null;
  position: number;
}
const CONTACT = sql.raw(
  `id, group_id AS "groupId", role_id AS "roleId", label, email, phone, position`,
);

export async function contacts(
  tx: Tx,
  clubId: string,
  options: { id?: string; limit: number },
): Promise<ContactRow[]> {
  const { rows } = await tx.execute<ContactRow & Record<string, unknown>>(sql`
    SELECT ${CONTACT} FROM public.public_contacts
    WHERE club_id = ${clubId} AND (${options.id ?? null}::uuid IS NULL OR id = ${options.id ?? null}::uuid)
    ORDER BY group_id NULLS FIRST, position, id LIMIT ${options.limit}`);
  return rows;
}

export async function insertContact(
  tx: Tx,
  row: Omit<ContactRow, "id"> & { clubId: string },
): Promise<ContactRow> {
  const { rows } = await tx.execute<ContactRow & Record<string, unknown>>(sql`
    INSERT INTO public.public_contacts (club_id, group_id, role_id, label, email, phone, position)
    VALUES (${row.clubId}, ${row.groupId}, ${row.roleId}, ${row.label}, ${row.email}, ${row.phone},
      ${row.position})
    RETURNING ${CONTACT}`);
  return rows[0]!;
}

export async function updateContact(tx: Tx, row: ContactRow): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_contacts SET label = ${row.label}, email = ${row.email},
      phone = ${row.phone}, position = ${row.position}
    WHERE id = ${row.id}`);
}

export async function deleteContact(tx: Tx, clubId: string, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.public_contacts WHERE id = ${id} AND club_id = ${clubId} RETURNING id`);
  return rows.length > 0;
}
