// SPDX-License-Identifier: AGPL-3.0-only
// Person names in emails (CLAUDE.md rule 4, ADR 0022): the worker's
// counterpart of the API's PersonPresenter for the transactional emails.

import { sql, type Tx } from "@laganda/db";

import { clubHolders } from "../holders.ts";

const NO_CLUB = "00000000-0000-0000-0000-000000000000";

/** A person's display name, or null if they are protected in the club (ADR 0022). */
export async function visibleName(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ name: string; protected: boolean }>(sql`
    SELECT p.given_name || ' ' || p.family_name AS name,
      p.protected_identity OR coalesce((
        SELECT cp.protected_identity_club FROM public.club_profiles cp
        WHERE cp.club_id = ${clubId} AND cp.person_id = p.id), false) AS protected
    FROM public.people p WHERE p.id = ${personId}`);
  const row = rows[0];
  return row && !row.protected ? row.name : null;
}

/**
 * Names of the people a notice is about, for one recipient (ADR 0022); null
 * for a person protected globally or in the club, unless the recipient is
 * their family or
 * holds `club.people.protected` there. An email is read outside the app, so
 * a leader of the person's group is not told either: the app shows them.
 *
 * Deliveries go through many clubs in one transaction, which is in none:
 * club profiles are only readable in their club, so this enters it and
 * leaves it again.
 */
export async function namesForRecipient(
  tx: Tx,
  notice: { clubId: string | null; recipientId: string; personIds: readonly string[] },
  options: { privileged: boolean } = { privileged: true },
): Promise<(string | null)[]> {
  const inClub = (clubId: string) =>
    tx.execute(sql`SELECT set_config('app.club_id', ${clubId}, true)`);
  if (notice.clubId) await inClub(notice.clubId);
  const { rows } = await tx.execute<{ id: string; name: string; visible: boolean }>(sql`
    SELECT p.id, p.given_name || ' ' || p.family_name AS name,
      NOT (p.protected_identity OR coalesce(cp.protected_identity_club, false))
      OR (${options.privileged} AND (
        p.id = ${notice.recipientId}::uuid
        OR EXISTS (SELECT 1 FROM public.guardianships g
          WHERE g.status = 'active' AND g.valid_to IS NULL
            AND ((g.guardian_person_id = ${notice.recipientId}::uuid AND g.ward_person_id = p.id)
              OR (g.ward_person_id = ${notice.recipientId}::uuid AND g.guardian_person_id = p.id)))
        OR (${notice.clubId}::uuid IS NOT NULL AND ${notice.recipientId}::uuid IN (
          ${clubHolders(notice.clubId ?? NO_CLUB, "club.people.protected")})))) AS visible
    FROM public.people p
    LEFT JOIN public.club_profiles cp
      ON cp.club_id = ${notice.clubId}::uuid AND cp.person_id = p.id
    WHERE p.id = ANY (${`{${notice.personIds.join(",")}}`}::uuid[])`);
  if (notice.clubId) await inClub("");
  const byId = new Map(rows.map((r) => [r.id, r]));
  return notice.personIds.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row.visible ? row.name : null] : [];
  });
}

/** The name for recipients who may see the person (themselves, family, managers). */
export async function nameFor(tx: Tx, personId: string): Promise<string> {
  const { rows } = await tx.execute<{ name: string }>(
    sql`SELECT given_name || ' ' || family_name AS name FROM public.people WHERE id = ${personId}`,
  );
  return rows[0]?.name ?? "";
}

/**
 * Names outside a club (family emails, P1.3): the display name and the given
 * name, or null for a person with global protected identity, for recipients
 * who are not (yet) family of them, such as an invitee.
 */
export async function unprotectedNames(
  tx: Tx,
  personId: string,
): Promise<{ name: string; first: string } | null> {
  const { rows } = await tx.execute<{ name: string; given: string; protected: boolean }>(sql`
    SELECT given_name || ' ' || family_name AS name, given_name AS given, protected_identity AS protected
    FROM public.people WHERE id = ${personId}`);
  const row = rows[0];
  return row && !row.protected ? { name: row.name, first: row.given } : null;
}

/** The given name, for the person's own emails (an own-login invitation). */
export async function givenNameFor(tx: Tx, personId: string): Promise<string> {
  const { rows } = await tx.execute<{ given: string }>(
    sql`SELECT given_name AS given FROM public.people WHERE id = ${personId}`,
  );
  return rows[0]?.given ?? "";
}
