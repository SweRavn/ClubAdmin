// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures' tables (P3.3, ADR 0061): person_pictures and the picture
// columns of people and club_profiles. IDs only; no names.

import { sql, type Tx } from "@clubadmin/db";

export type PictureStatus = "uploading" | "processing" | "ready" | "failed";

export interface PictureRow {
  id: string;
  personId: string;
  clubId: string | null;
  status: PictureStatus;
  createdAt: Date;
}

interface RawPicture {
  id: string;
  person_id: string;
  club_id: string | null;
  status: PictureStatus;
  created_at: Date;
  [key: string]: unknown;
}

const toRow = (r: RawPicture): PictureRow => ({
  id: r.id,
  personId: r.person_id,
  clubId: r.club_id,
  status: r.status,
  createdAt: new Date(r.created_at),
});

/**
 * Whether `me` may set and remove the person's pictures: themselves (from
 * the consent age), or a guardian who acts for them (act_on_behalf; parents
 * and legal guardians), as for clothing sizes.
 */
export async function changerOf(
  tx: Tx,
  me: string,
  personId: string,
): Promise<{ self: boolean; guardian: boolean; birthDate: string | null } | null> {
  const { rows } = await tx.execute<{ birth_date: string | null; guardian: boolean }>(sql`
    SELECT p.birth_date::text AS birth_date,
      EXISTS (
        SELECT 1 FROM public.guardianships g
        WHERE g.guardian_person_id = ${me}::uuid AND g.ward_person_id = p.id
          AND g.status = 'active' AND g.valid_to IS NULL
          AND ('act_on_behalf' = ANY (g.rights) OR g.kind IN ('parent', 'legal_guardian'))
      ) AS guardian
    FROM public.people p WHERE p.id = ${personId}::uuid`);
  const row = rows[0];
  if (!row) return null;
  return { self: me === personId, guardian: row.guardian, birthDate: row.birth_date };
}

/** The person is a member (or former member with a profile) of the club. */
export async function hasClubProfile(tx: Tx, clubId: string, personId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.club_profiles WHERE club_id = ${clubId}::uuid AND person_id = ${personId}::uuid`);
  return rows.length > 0;
}

/** Uploads of the person started since `since` (a limit against abuse). */
export async function uploadsSince(tx: Tx, personId: string, since: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.person_pictures
    WHERE person_id = ${personId}::uuid AND created_at >= ${since.toISOString()}::timestamptz`);
  return rows[0]?.n ?? 0;
}

export async function insertPicture(
  tx: Tx,
  input: {
    id: string;
    personId: string;
    clubId: string | null;
    contentType: string;
    size: number;
    uploadedBy: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.person_pictures (id, person_id, club_id, content_type, size, uploaded_by_person_id)
    VALUES (${input.id}::uuid, ${input.personId}::uuid, ${input.clubId}::uuid, ${input.contentType},
      ${input.size}, ${input.uploadedBy}::uuid)`);
}

export async function findPicture(tx: Tx, pictureId: string): Promise<PictureRow | null> {
  const { rows } = await tx.execute<RawPicture>(sql`
    SELECT id, person_id, club_id, status, created_at FROM public.person_pictures
    WHERE id = ${pictureId}::uuid`);
  return rows[0] ? toRow(rows[0]) : null;
}

/** uploading → processing; false if it was not uploading. */
export async function markProcessing(tx: Tx, pictureId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.person_pictures SET status = 'processing'
    WHERE id = ${pictureId}::uuid AND status = 'uploading' RETURNING id`);
  return rows.length > 0;
}

/**
 * The picture shown in the scope (the club's own, or the common one) and,
 * for a club, whether the common picture is taken away there.
 */
export async function currentPicture(
  tx: Tx,
  personId: string,
  clubId: string | null,
): Promise<{ pictureId: string | null; hiddenInClub: boolean }> {
  if (!clubId) {
    const { rows } = await tx.execute<{ picture_id: string | null }>(sql`
      SELECT picture_id FROM public.people WHERE id = ${personId}::uuid`);
    return { pictureId: rows[0]?.picture_id ?? null, hiddenInClub: false };
  }
  const { rows } = await tx.execute<{ picture_id: string | null; hidden: boolean }>(sql`
    SELECT cp.picture_id,
      (cp.hidden_picture_id IS NOT NULL AND cp.hidden_picture_id = p.picture_id) AS hidden
    FROM public.club_profiles cp JOIN public.people p ON p.id = cp.person_id
    WHERE cp.club_id = ${clubId}::uuid AND cp.person_id = ${personId}::uuid`);
  return { pictureId: rows[0]?.picture_id ?? null, hiddenInClub: rows[0]?.hidden === true };
}

/** The newest upload in the scope that is not (yet) a picture. */
export async function latestUnfinished(
  tx: Tx,
  personId: string,
  clubId: string | null,
): Promise<PictureRow | null> {
  const { rows } = await tx.execute<RawPicture>(sql`
    SELECT id, person_id, club_id, status, created_at FROM public.person_pictures
    WHERE person_id = ${personId}::uuid AND club_id IS NOT DISTINCT FROM ${clubId}::uuid
      AND status <> 'ready'
    ORDER BY created_at DESC LIMIT 1`);
  return rows[0] ? toRow(rows[0]) : null;
}

/** Deletes every picture of the scope (the shown one and unfinished uploads); returns their IDs. */
export async function deleteScope(
  tx: Tx,
  personId: string,
  clubId: string | null,
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.person_pictures
    WHERE person_id = ${personId}::uuid AND club_id IS NOT DISTINCT FROM ${clubId}::uuid
    RETURNING id`);
  return rows.map((r) => r.id);
}

/** A leader takes the club's own picture away: deletes it; returns its ID. */
export async function deleteClubPicture(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.person_pictures pp
    USING public.club_profiles cp
    WHERE cp.club_id = ${clubId}::uuid AND cp.person_id = ${personId}::uuid
      AND pp.id = cp.picture_id
    RETURNING pp.id`);
  return rows[0]?.id ?? null;
}

/** A leader takes the common picture away in the club; false if there is none (or it already is). */
export async function hideCommonPicture(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.club_profiles cp SET hidden_picture_id = p.picture_id
    FROM public.people p
    WHERE cp.club_id = ${clubId}::uuid AND cp.person_id = ${personId}::uuid AND p.id = cp.person_id
      AND p.picture_id IS NOT NULL AND cp.hidden_picture_id IS DISTINCT FROM p.picture_id
    RETURNING cp.id`);
  return rows.length > 0;
}

/** The person is in the group now (a member, leader or guest). */
export async function inGroup(
  tx: Tx,
  clubId: string,
  groupId: string,
  personId: string,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.group_memberships
    WHERE club_id = ${clubId}::uuid AND group_id = ${groupId}::uuid
      AND person_id = ${personId}::uuid AND valid_to IS NULL
    LIMIT 1`);
  return rows.length > 0;
}
