// SPDX-License-Identifier: AGPL-3.0-only
// Names a post of the public page holds that were typed by hand (P3.11 part
// B, ADR 0077, decision 9). They are compared here and in packages/shared
// (typedNames) and go nowhere else: not to a log, a notice or an answer.

import { sql, type Tx } from "@laganda/db";
import { type NamedPerson, possibleNames } from "@laganda/shared";

/**
 * The club's people whose names may stand in the text: in the team by one of
 * their names, elsewhere by both. One statement; only those found are read.
 */
export async function namedPeople(
  tx: Tx,
  clubId: string,
  post: { groupId: string | null; authorPersonId: string | null },
  text: string,
): Promise<NamedPerson[]> {
  const words = possibleNames(text);
  if (words.length === 0) return [];
  const { rows } = await tx.execute<{
    person_id: string;
    given_name: string;
    family_name: string;
    in_team: boolean;
    child: boolean;
    may_be_shown: boolean;
  }>(sql`
    WITH words AS MATERIALIZED (SELECT ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(words)}::jsonb)) AS list),
    team AS MATERIALIZED (
      SELECT DISTINCT m.person_id FROM public.group_memberships m
      WHERE m.club_id = ${clubId}::uuid AND m.group_id = ${post.groupId}::uuid AND m.valid_to IS NULL),
    found AS MATERIALIZED (
      SELECT p.id, p.given_name, p.family_name, p.birth_date,
        EXISTS (SELECT 1 FROM team t WHERE t.person_id = p.id) AS in_team,
        string_to_array(lower(p.given_name), ' ') && w.list AS given,
        string_to_array(lower(p.family_name), ' ') && w.list AS family
      FROM public.club_profiles cp JOIN public.people p ON p.id = cp.person_id, words w
      WHERE cp.club_id = ${clubId}::uuid AND p.merged_into_person_id IS NULL
        AND p.anonymized_at IS NULL)
    SELECT f.id AS person_id, f.given_name, f.family_name, f.in_team,
      coalesce(f.birth_date > (now() AT TIME ZONE c.time_zone)::date
        - make_interval(years => app.adult_age(c.country)), true) AS child,
      a.person_id IS NOT NULL AS may_be_shown
    FROM found f JOIN public.clubs c ON c.id = ${clubId}::uuid
    LEFT JOIN app.publishable_people(${clubId}::uuid, 'name_publication',
      ARRAY(SELECT id FROM found WHERE given OR family)) a ON a.person_id = f.id
    WHERE CASE WHEN f.in_team THEN f.given OR f.family ELSE f.given AND f.family END`);
  return (
    rows
      // A grown-up who writes their own name has said so themselves.
      .filter((r) => r.person_id !== post.authorPersonId)
      .map((r) => ({
        personId: r.person_id,
        givenName: r.given_name,
        familyName: r.family_name,
        inTeam: r.in_team,
        child: r.child,
        mayBeShown: r.may_be_shown,
      }))
  );
}
