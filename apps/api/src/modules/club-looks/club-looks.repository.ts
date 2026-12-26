// SPDX-License-Identifier: AGPL-3.0-only
// The clubs' looks and the pictures of their logos (P3.32, ADR 0092). In
// `public_pictures` the rows with purpose "logo" are this module's, the
// pictures of posts are the public pages'.
import { sql, type Tx } from "@laganda/db";
import { shippedProfile, variantOfFamily, z } from "@laganda/shared";

type PictureStatus = "uploading" | "processing" | "ready" | "failed";

/** The answer of app.club_look (migration 0147). */
const RawLookSchema = z.object({
  /** As stored; null: none chosen. */
  variant: z.string().nullable(),
  primaryColour: z.string().nullable(),
  accentColour: z.string().nullable(),
  logo: z.object({ id: z.string(), width: z.number(), height: z.number() }).nullable(),
  profileKey: z.string().nullable(),
  family: z.string().nullable(),
});
export type RawClubLook = z.infer<typeof RawLookSchema>;

/** The answer of app.club_look_of, which comes with the clubs: the logo without its size. */
const ListedLookSchema = RawLookSchema.extend({ logo: z.object({ id: z.string() }).nullable() });
export const parseListedLook = (value: unknown): z.infer<typeof ListedLookSchema> =>
  ListedLookSchema.parse(value);

export const parseLook = (value: unknown): RawClubLook => RawLookSchema.parse(value);

/** The variant that follows from what the club does: the family of its activity profile. */
export const activityVariantOf = (look: Pick<RawClubLook, "profileKey" | "family">) =>
  variantOfFamily(
    look.family ?? (look.profileKey ? shippedProfile(look.profileKey)?.content.family : null),
  );

export interface LookSettings {
  look: RawClubLook;
  /** What became of the newest upload that is not the logo (yet); null: there is none. */
  upload: PictureStatus | null;
}

/** For the settings, in one statement; null: no such club. */
export async function lookSettings(tx: Tx, clubId: string): Promise<LookSettings | null> {
  const { rows } = await tx.execute<{ look: unknown; upload: PictureStatus | null }>(sql`
    SELECT app.club_look(${clubId}::uuid) AS look,
      (SELECT p.status FROM public.public_pictures p
       WHERE p.club_id = ${clubId}::uuid AND p.purpose = 'logo'
         AND NOT EXISTS (SELECT 1 FROM public.club_looks l
           WHERE l.club_id = p.club_id AND l.logo_picture_id = p.id)
       ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS upload`);
  const row = rows[0];
  return row?.look ? { look: parseLook(row.look), upload: row.upload } : null;
}

export interface LookRow {
  id: string;
  variant: string | null;
  primaryColour: string | null;
  accentColour: string | null;
  logoPictureId: string | null;
}

/** The club's own look, made (empty) the first time it is changed. */
export async function lockLook(tx: Tx, clubId: string): Promise<LookRow> {
  await tx.execute(sql`
    INSERT INTO public.club_looks (club_id) VALUES (${clubId}) ON CONFLICT (club_id) DO NOTHING`);
  const { rows } = await tx.execute<LookRow & Record<string, unknown>>(sql`
    SELECT id, variant, primary_colour AS "primaryColour", accent_colour AS "accentColour",
      logo_picture_id AS "logoPictureId"
    FROM public.club_looks WHERE club_id = ${clubId} FOR UPDATE`);
  return rows[0]!;
}

export async function updateLook(tx: Tx, look: Omit<LookRow, "logoPictureId">): Promise<void> {
  await tx.execute(sql`
    UPDATE public.club_looks SET variant = ${look.variant}, primary_colour = ${look.primaryColour},
      accent_colour = ${look.accentColour}
    WHERE id = ${look.id}`);
}

/** What the look had; null: there was none. */
export async function deleteLook(tx: Tx, clubId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.club_looks WHERE club_id = ${clubId} RETURNING id`);
  return rows.length > 0;
}

export async function clearLogo(tx: Tx, clubId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.club_looks SET logo_picture_id = NULL
    WHERE club_id = ${clubId} AND logo_picture_id IS NOT NULL`);
}

// --- The logo's pictures -------------------------------------------------------------

export async function uploadsSince(tx: Tx, clubId: string, since: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.public_pictures
    WHERE club_id = ${clubId} AND purpose = 'logo' AND created_at > ${since}`);
  return rows[0]!.n;
}

export async function insertPicture(
  tx: Tx,
  row: { id: string; clubId: string; contentType: string; size: number; uploadedBy: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.public_pictures (id, club_id, purpose, content_type, size, uploaded_by_person_id)
    VALUES (${row.id}, ${row.clubId}, 'logo', ${row.contentType}, ${row.size}, ${row.uploadedBy})`);
}

/** The picture's status, locked. */
export async function lockPicture(
  tx: Tx,
  clubId: string,
  id: string,
): Promise<PictureStatus | null> {
  const { rows } = await tx.execute<{ status: PictureStatus }>(sql`
    SELECT status FROM public.public_pictures
    WHERE id = ${id} AND club_id = ${clubId} AND purpose = 'logo' FOR UPDATE`);
  return rows[0]?.status ?? null;
}

export async function markProcessing(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_pictures SET status = 'processing' WHERE id = ${id}`);
}

/** Every picture of the club's logo, also unfinished ones; their IDs. */
export async function deleteLogoPictures(tx: Tx, clubId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.public_pictures WHERE club_id = ${clubId} AND purpose = 'logo' RETURNING id`);
  return rows.map((r) => r.id);
}
