// SPDX-License-Identifier: AGPL-3.0-only
// The training library's pictures (P3.13, ADR 0078):
// - training:process_picture (outbox: a picture was uploaded): checks it and
//   makes its images (content-pictures.ts); the upload is deleted either way.
// - training:delete_picture_objects (outbox: pictures were deleted).
// - training:cleanup_pictures (nightly): deletes the pictures that no version
//   has had for a day (never saved in an item, or their draft was deleted).
// IDs only in logs; never images.

import { type Database, outbox, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  TRAINING_PICTURE_SIZES,
  trainingPictureObjectKey,
  type TrainingPictureSize,
  trainingPictureUploadKey,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { processContentPicture } from "../content-pictures.ts";

interface Deps {
  db: Database;
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
}

export function trainingPicturesHandler(): OutboxHandler {
  return {
    name: "training-pictures",
    types: ["training.picture.uploaded", "training.pictures.deleted"],
    async handle(event, tx) {
      if (event.type === "training.picture.uploaded") {
        const payload = DOMAIN_EVENTS["training.picture.uploaded"].parse(event.payload);
        await tx.execute(sql`
          SELECT graphile_worker.add_job('training:process_picture', ${JSON.stringify(payload)}::json,
            job_key := ${`training:process_picture:${payload.pictureId}`}, max_attempts := 10)`);
        return;
      }
      const payload = DOMAIN_EVENTS["training.pictures.deleted"].parse(event.payload);
      await tx.execute(sql`
        SELECT graphile_worker.add_job('training:delete_picture_objects',
          ${JSON.stringify(payload)}::json, max_attempts := 10)`);
    },
  };
}

const ProcessPayload = z.object({ clubId: z.uuid(), pictureId: z.uuid() });
export type TrainingPictureOutcome = "ready" | "infected" | "failed" | "skipped";

/** Processes one uploaded picture; "skipped" if it is not waiting (any more). */
export async function processTrainingPicture(
  { db, storage, scanner }: Deps,
  { clubId, pictureId }: z.infer<typeof ProcessPayload>,
): Promise<TrainingPictureOutcome> {
  const job = "training:process_picture";
  const { rows } = await db.withSystem(job, { clubId }, (tx) =>
    tx.execute<{ content_type: string; size: number }>(sql`
      SELECT content_type, size FROM public.training_pictures
      WHERE id = ${pictureId}::uuid AND status = 'processing'`),
  );
  const row = rows[0];
  if (!row) return "skipped";
  if (!storage) throw new Error(`${job} needs object storage (S3_*)`);
  const outcome = await processContentPicture(
    { storage, scanner },
    {
      upload: {
        key: trainingPictureUploadKey(pictureId),
        contentType: row.content_type,
        size: row.size,
      },
      variants: TRAINING_PICTURE_SIZES,
      keyOf: (size) => trainingPictureObjectKey(pictureId, size),
    },
  );
  const { rows: saved } = await db.withSystem(job, { clubId }, (tx) =>
    tx.execute(
      outcome.result === "ready"
        ? sql`
            UPDATE public.training_pictures
            SET status = 'ready', width = ${outcome.width}, height = ${outcome.height}
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`
        : sql`
            UPDATE public.training_pictures SET status = 'failed'
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`,
    ),
  );
  if (saved.length === 0) {
    // Deleted meanwhile: its images and the upload go too.
    await deleteTrainingPictureObjects(storage, [pictureId]);
    return "skipped";
  }
  await storage.deleteObject(trainingPictureUploadKey(pictureId));
  return outcome.result;
}

export function processTrainingPictureTask(deps: Deps): Task {
  return async (payload, helpers) => {
    const input = ProcessPayload.parse(payload);
    const outcome = await processTrainingPicture(deps, input);
    helpers.logger.info("training picture processed", { pictureId: input.pictureId, outcome });
  };
}

/** Deletes the images of deleted pictures (and an upload left behind). */
export async function deleteTrainingPictureObjects(
  storage: ObjectStorage | null,
  pictureIds: readonly string[],
): Promise<void> {
  if (!storage) return;
  for (const id of pictureIds) {
    for (const size of Object.keys(TRAINING_PICTURE_SIZES) as TrainingPictureSize[])
      await storage.deleteObject(trainingPictureObjectKey(id, size));
    await storage.deleteObject(trainingPictureUploadKey(id));
  }
}

const DeletePayload = z.object({ pictureIds: z.array(z.uuid()) });
export function deleteTrainingPictureObjectsTask(storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { pictureIds } = DeletePayload.parse(payload);
    await deleteTrainingPictureObjects(storage, pictureIds);
    helpers.logger.info("training pictures' images deleted", { pictures: pictureIds.length });
  };
}

const UNUSED_KEPT = "1 day";
const CLEANUP_BATCH = 500;

/** Deletes pictures that no version has had for a day. Returns how many. */
export async function cleanupTrainingPictures(db: Database): Promise<number> {
  const job = "training:cleanup_pictures";
  const { rows: clubs } = await db.withSystem(job, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
  );
  let deleted = 0;
  for (const { id: clubId } of clubs) {
    deleted += await db.withSystem(job, { clubId }, async (tx) => {
      // A deleted draft's picture that a copy of it still has.
      await tx.execute(sql`
        UPDATE public.training_pictures p SET unused_since = NULL
        WHERE p.club_id = ${clubId}::uuid AND p.unused_since < now() - ${UNUSED_KEPT}::interval
          AND EXISTS (SELECT 1 FROM public.training_version_pictures vp WHERE vp.picture_id = p.id)`);
      const { rows } = await tx.execute<{ id: string }>(sql`
        DELETE FROM public.training_pictures
        WHERE unused_since < now() - ${UNUSED_KEPT}::interval AND id IN (
          SELECT id FROM public.training_pictures
          WHERE club_id = ${clubId}::uuid AND unused_since < now() - ${UNUSED_KEPT}::interval
          ORDER BY unused_since LIMIT ${CLEANUP_BATCH})
        RETURNING id`);
      if (rows.length > 0)
        await outbox.publish(tx, "training.pictures.deleted", {
          pictureIds: rows.map((r) => r.id),
        });
      return rows.length;
    });
  }
  return deleted;
}

export function cleanupTrainingPicturesTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await cleanupTrainingPictures(db);
    if (deleted > 0) helpers.logger.info("unused training pictures deleted", { pictures: deleted });
  };
}
