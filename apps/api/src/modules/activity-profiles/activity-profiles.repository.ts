// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles and the clubs' tool settings (P3.23, ADR 0073).
import { sql, type Tx } from "@laganda/db";
import type { ActivityProfileContent, ToolSwitch } from "@laganda/shared";

const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

export interface ProfileRow {
  id: string;
  content: ActivityProfileContent;
  archived: boolean;
}

/** The club's own profiles by name. */
export async function profiles(
  tx: Tx,
  clubId: string,
  options: { id?: string; archived: boolean },
): Promise<ProfileRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    content: ActivityProfileContent;
    archived: boolean;
  }>(sql`
    SELECT id, content, archived_at IS NOT NULL AS archived FROM public.activity_profiles
    WHERE club_id = ${clubId} ${options.id ? sql`AND id = ${options.id}` : sql``}
      ${options.archived ? sql`` : sql`AND archived_at IS NULL`}
    ORDER BY lower(name), id`);
  return rows;
}

/** One change to a club's profiles at a time, so that the limit holds. */
export async function lockProfiles(tx: Tx, clubId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('activity_profiles:' || ${clubId}, 0))`,
  );
}

export async function saveProfile(
  tx: Tx,
  clubId: string,
  id: string | null,
  value: { content: ActivityProfileContent; archived: boolean },
): Promise<string> {
  const content = JSON.stringify(value.content);
  const { rows } = await tx.execute<{ id: string }>(
    id === null
      ? sql`
        INSERT INTO public.activity_profiles (club_id, name, content)
        VALUES (${clubId}, ${value.content.name}, ${content}::jsonb) RETURNING id`
      : sql`
        UPDATE public.activity_profiles SET name = ${value.content.name}, content = ${content}::jsonb,
          archived_at = CASE WHEN ${value.archived} THEN coalesce(archived_at, now()) END
        WHERE id = ${id} RETURNING id`,
  );
  return rows[0]!.id;
}

/** What the club has said about its tools. */
export async function toolSwitches(tx: Tx, clubId: string): Promise<ToolSwitch[]> {
  const { rows } = await tx.execute<ToolSwitch & Record<string, unknown>>(sql`
    SELECT tool, enabled, CASE WHEN profile_key IS NOT NULL THEN jsonb_build_object('key', profile_key)
      WHEN profile_id IS NOT NULL THEN jsonb_build_object('id', profile_id) END AS profile
    FROM public.club_tool_settings WHERE club_id = ${clubId}`);
  return rows;
}

/** Says it, or (null) forgets it; whether anything changed. */
export async function setToolSwitch(
  tx: Tx,
  clubId: string,
  tool: string,
  profile: { key: string | null; id: string | null },
  enabled: boolean | null,
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(
    enabled === null
      ? sql`
        DELETE FROM public.club_tool_settings WHERE club_id = ${clubId} AND tool = ${tool}
          AND profile_key IS NOT DISTINCT FROM ${profile.key}::text
          AND profile_id IS NOT DISTINCT FROM ${profile.id}::uuid RETURNING id`
      : sql`
        INSERT INTO public.club_tool_settings AS s (club_id, tool, profile_key, profile_id, enabled)
        VALUES (${clubId}, ${tool}, ${profile.key}, ${profile.id}, ${enabled})
        ON CONFLICT (club_id, tool, profile_key, profile_id) DO UPDATE SET enabled = EXCLUDED.enabled
          WHERE s.enabled <> EXCLUDED.enabled
        RETURNING id`,
  );
  return rows.length > 0;
}

export interface GroupProfileRow {
  groupId: string;
  key: string | null;
  id: string | null;
  /** The club's own profile's content. */
  content: ActivityProfileContent | null;
  /** The group it comes from; null: the club, or nowhere (`chosen` false). */
  from: { id: string; name: string } | null;
  chosen: boolean;
  switches: ToolSwitch[];
  /** What the sport is called, in the club's language (`app.shipped_sport_name`, or its own); null unless asked for. */
  sport: string | null;
}

/** What applies to each of these groups, with the club's tool settings (one statement). */
export async function groupProfiles(
  tx: Tx,
  groupIds: readonly string[],
  options: { sport?: boolean } = {},
): Promise<GroupProfileRow[]> {
  const { rows } = await tx.execute<{
    group_id: string;
    profile_key: string | null;
    profile_id: string | null;
    content: ActivityProfileContent | null;
    from_group_id: string | null;
    from_group_name: string | null;
    chosen: boolean;
    switches: ToolSwitch[];
    sport: string | null;
  }>(sql`
    SELECT g.id AS group_id, gp.profile_key, gp.profile_id, p.content, gp.from_group_id,
      gp.from_group_name, gp.group_id IS NOT NULL AS chosen,
      coalesce((SELECT jsonb_agg(jsonb_build_object('tool', s.tool, 'enabled', s.enabled, 'profile',
          CASE WHEN s.profile_key IS NOT NULL THEN jsonb_build_object('key', s.profile_key)
            WHEN s.profile_id IS NOT NULL THEN jsonb_build_object('id', s.profile_id) END))
        FROM public.club_tool_settings s WHERE s.club_id = g.club_id), '[]') AS switches,
      ${
        options.sport
          ? sql`CASE WHEN gp.profile_id IS NOT NULL THEN p.content->>'sport'
              WHEN gp.profile_key IS NOT NULL THEN app.shipped_sport_name(gp.profile_key,
                (SELECT c.default_locale FROM public.clubs c WHERE c.id = g.club_id)) END`
          : sql`NULL`
      } AS sport
    FROM public.groups g
    LEFT JOIN app.group_profiles(${uuidArray(groupIds)}::uuid[]) gp ON gp.group_id = g.id
    LEFT JOIN public.activity_profiles p ON p.id = gp.profile_id
    WHERE g.id = ANY (${uuidArray(groupIds)}::uuid[])`);
  return rows.map((r) => ({
    groupId: r.group_id,
    key: r.profile_key,
    id: r.profile_id,
    content: r.content,
    from: r.from_group_id ? { id: r.from_group_id, name: r.from_group_name! } : null,
    chosen: r.chosen,
    switches: r.switches,
    sport: r.sport,
  }));
}
