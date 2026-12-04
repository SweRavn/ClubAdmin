// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures' jobs (P3.3, ADR 0061):
// - pictures:process (outbox: a picture was uploaded): reads the upload,
//   checks its size and that its first bytes match its type, scans it with
//   ClamAV, then decodes it with sharp and writes three square WebP images
//   (64, 192 and 512 px). Re-encoding drops every piece of metadata (EXIF,
//   location, comments, profiles). The upload is deleted either way. A
//   ready picture replaces the scope's earlier one (people.picture_id or
//   club_profiles.picture_id) unless a newer one is already shown.
// - pictures:delete_objects (outbox: pictures were deleted): deletes their
//   images (and an upload left behind).
// - pictures:cleanup (hourly): uploads never completed are marked failed
//   (their objects deleted); failed rows go after a week.
// IDs only in logs; never images.

import { audit, type Database, outbox, type OutboxHandler, sql } from "@clubadmin/db";
import type { ObjectStorage } from "@clubadmin/server-kit/object-storage";
import type { VirusScanner } from "@clubadmin/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  PICTURE_SIZES,
  pictureObjectKey,
  type PictureSize,
  pictureUploadKey,
  z,
} from "@clubadmin/shared";
import type { Task } from "graphile-worker";
import sharp from "sharp";

import { matchesType } from "./documents.ts";

/** The largest image decoded (pixels; a 50-megapixel photo), against decompression bombs. */
const MAX_INPUT_PIXELS = 50_000_000;
const WEBP_QUALITY = 82;

export function picturesHandler(): OutboxHandler {
  return {
    name: "pictures",
    types: ["person.picture.uploaded", "person.pictures.deleted"],
    async handle(event, tx) {
      if (event.type === "person.picture.uploaded") {
        const { pictureId } = DOMAIN_EVENTS["person.picture.uploaded"].parse(event.payload);
        await tx.execute(sql`
          SELECT graphile_worker.add_job('pictures:process', ${JSON.stringify({ pictureId })}::json,
            job_key := ${`pictures:process:${pictureId}`}, max_attempts := 10)`);
        return;
      }
      const { pictureIds } = DOMAIN_EVENTS["person.pictures.deleted"].parse(event.payload);
      if (pictureIds.length === 0) return;
      await tx.execute(sql`
        SELECT graphile_worker.add_job('pictures:delete_objects',
          ${JSON.stringify({ pictureIds })}::json, max_attempts := 10)`);
    },
  };
}

/**
 * The three square WebP images of a picture: oriented by its EXIF
 * orientation, cropped to the centre, metadata not carried over.
 * Throws if the data is not a decodable image.
 */
export async function renderPicture(data: Buffer): Promise<Record<PictureSize, Buffer>> {
  const source = sharp(data, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate();
  const entries = await Promise.all(
    (Object.entries(PICTURE_SIZES) as [PictureSize, number][]).map(async ([size, px]) => {
      const image = await source
        .clone()
        .resize(px, px, { fit: "cover", position: "attention" })
        .toColourspace("srgb")
        .webp({ quality: WEBP_QUALITY })
        .toBuffer();
      return [size, image] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<PictureSize, Buffer>;
}

export type ProcessOutcome = "ready" | "infected" | "failed" | "stale" | "skipped";

const ProcessPayload = z.object({ pictureId: z.uuid() });

async function deleteImages(storage: ObjectStorage, pictureId: string): Promise<void> {
  for (const size of Object.keys(PICTURE_SIZES) as PictureSize[]) {
    await storage.deleteObject(pictureObjectKey(pictureId, size));
  }
}

/** Processes one uploaded picture and shows it. */
export async function processPicture(
  deps: { db: Database; storage: ObjectStorage | null; scanner: VirusScanner | null },
  pictureId: string,
): Promise<ProcessOutcome> {
  const { db, storage, scanner } = deps;
  const { rows } = await db.withSystem("pictures:process", {}, (tx) =>
    tx.execute<{ club_id: string | null; content_type: string; size: number }>(sql`
      SELECT club_id, content_type, size FROM public.person_pictures
      WHERE id = ${pictureId}::uuid AND status = 'processing'`),
  );
  const row = rows[0];
  if (!row) return "skipped";
  if (!storage) throw new Error("pictures:process needs object storage (S3_*)");
  const uploadKey = pictureUploadKey(pictureId);
  const data = await storage.getObject(uploadKey, { maxBytes: row.size });
  let outcome: "ready" | "infected" | "failed" = "failed";
  if (data && data.length === row.size && matchesType(row.content_type, data)) {
    const verdict = scanner ? (await scanner.scan(data)).result : "clean";
    if (verdict === "infected") outcome = "infected";
    else if (verdict === "clean") {
      try {
        const images = await renderPicture(data);
        for (const [size, image] of Object.entries(images) as [PictureSize, Buffer][]) {
          await storage.putObject(pictureObjectKey(pictureId, size), image, "image/webp");
        }
        outcome = "ready";
      } catch {
        // Not a decodable image (or beyond the pixel limit).
        outcome = "failed";
      }
    }
  }
  await storage.deleteObject(uploadKey);
  const clubId = row.club_id;
  const result = await db.withSystem(
    "pictures:process",
    clubId ? { clubId } : {},
    async (tx): Promise<ProcessOutcome> => {
      const { rows: current } = await tx.execute<{ person_id: string; created_at: Date }>(sql`
        SELECT person_id, created_at FROM public.person_pictures
        WHERE id = ${pictureId}::uuid AND status = 'processing' FOR UPDATE`);
      const picture = current[0];
      // Removed meanwhile: its images go too.
      if (!picture) return "stale";
      const personId = picture.person_id;
      if (outcome !== "ready") {
        await tx.execute(sql`
          UPDATE public.person_pictures SET status = 'failed', processed_at = now()
          WHERE id = ${pictureId}::uuid`);
        return outcome;
      }
      // A newer picture of the scope is already shown: this one is not kept.
      const { rows: newer } = await tx.execute(sql`
        SELECT 1 FROM public.person_pictures
        WHERE person_id = ${personId}::uuid AND club_id IS NOT DISTINCT FROM ${clubId}::uuid
          AND status = 'ready' AND created_at > ${new Date(picture.created_at).toISOString()}::timestamptz`);
      if (newer.length > 0) {
        await tx.execute(sql`DELETE FROM public.person_pictures WHERE id = ${pictureId}::uuid`);
        return "stale";
      }
      await tx.execute(sql`
        UPDATE public.person_pictures SET status = 'ready', processed_at = now()
        WHERE id = ${pictureId}::uuid`);
      if (clubId) {
        await tx.execute(sql`
          UPDATE public.club_profiles SET picture_id = ${pictureId}::uuid
          WHERE club_id = ${clubId}::uuid AND person_id = ${personId}::uuid`);
      } else {
        await tx.execute(sql`
          UPDATE public.people SET picture_id = ${pictureId}::uuid WHERE id = ${personId}::uuid`);
      }
      const { rows: earlier } = await tx.execute<{ id: string }>(sql`
        DELETE FROM public.person_pictures
        WHERE person_id = ${personId}::uuid AND club_id IS NOT DISTINCT FROM ${clubId}::uuid
          AND status = 'ready' AND id <> ${pictureId}::uuid
        RETURNING id`);
      await audit.record(tx, {
        action: "person.picture.verified",
        resourceType: "person",
        resourceId: personId,
        changedFields: [clubId ? "club_picture" : "picture"],
      });
      if (earlier.length > 0) {
        await outbox.publish(tx, "person.pictures.deleted", {
          personId,
          pictureIds: earlier.map((e) => e.id),
        });
      }
      if (clubId) await outbox.publish(tx, "club.pictures.changed", { clubId });
      return "ready";
    },
  );
  if (outcome === "ready" && result !== "ready") await deleteImages(storage, pictureId);
  return result;
}

export function processTask(deps: {
  db: Database;
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
}): Task {
  return async (payload, helpers) => {
    const { pictureId } = ProcessPayload.parse(payload);
    const outcome = await processPicture(deps, pictureId);
    helpers.logger.info("picture processed", { pictureId, outcome });
  };
}

const DeletePayload = z.object({ pictureIds: z.array(z.uuid()) });

/** Deletes the images of deleted pictures (and an upload left behind). */
export async function deletePictureObjects(
  storage: ObjectStorage | null,
  pictureIds: readonly string[],
): Promise<number> {
  if (!storage) return 0;
  for (const pictureId of pictureIds) {
    await deleteImages(storage, pictureId);
    await storage.deleteObject(pictureUploadKey(pictureId));
  }
  return pictureIds.length;
}

export function deleteObjectsTask(storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { pictureIds } = DeletePayload.parse(payload);
    const deleted = await deletePictureObjects(storage, pictureIds);
    helpers.logger.info("deleted pictures' images removed", { pictures: deleted });
  };
}

/** Upload links last 15 minutes; an upload not completed after this is abandoned. */
const ABANDONED_AFTER = "1 hour";
/** Failed uploads are kept this long (the person sees that it failed). */
const FAILED_KEPT = "7 days";
const CLEANUP_BATCH = 500;

/** Abandoned uploads become failed; old failed ones are deleted. Returns the count. */
export async function cleanupPictures(
  db: Database,
  storage: ObjectStorage | null,
): Promise<number> {
  if (!storage) return 0;
  const { rows } = await db.withSystem("pictures:cleanup", {}, (tx) =>
    tx.execute<{ id: string }>(sql`
      UPDATE public.person_pictures SET status = 'failed'
      WHERE id IN (
        SELECT id FROM public.person_pictures
        WHERE status = 'uploading' AND created_at < now() - ${ABANDONED_AFTER}::interval
        ORDER BY created_at LIMIT ${CLEANUP_BATCH})
      RETURNING id`),
  );
  for (const row of rows) await storage.deleteObject(pictureUploadKey(row.id));
  const { rows: gone } = await db.withSystem("pictures:cleanup", {}, (tx) =>
    tx.execute<{ id: string }>(sql`
      DELETE FROM public.person_pictures
      WHERE id IN (
        SELECT id FROM public.person_pictures
        WHERE status = 'failed' AND created_at < now() - ${FAILED_KEPT}::interval
        ORDER BY created_at LIMIT ${CLEANUP_BATCH})
      RETURNING id`),
  );
  return rows.length + gone.length;
}

export function cleanupTask(db: Database, storage: ObjectStorage | null): Task {
  return async (_payload, helpers) => {
    const cleaned = await cleanupPictures(db, storage);
    if (cleaned > 0) helpers.logger.info("picture uploads cleaned up", { pictures: cleaned });
  };
}
