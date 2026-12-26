// SPDX-License-Identifier: AGPL-3.0-only
// The public club pages' jobs (P3.11, ADR 0077):
// - public_pages:process_picture (outbox: a logo was uploaded): checks its
//   size, first bytes and viruses, then writes WebP images with a longest
//   side of 128 and 512 px, transparency kept and metadata dropped. The
//   upload is deleted either way. A ready logo replaces the earlier one
//   unless a newer one is already shown.
//   A post's picture takes its own way (public-posts.ts).
// - public_pages:delete_objects (outbox: pictures were deleted): their files.
// - public_pages:cleanup (hourly): logo uploads never completed are marked failed;
//   failed ones go after a week.
// The handler also removes the marks of deleted activities and events.
// IDs only in logs.

import { audit, type Database, inClub, outbox, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  pictureUploadKey,
  PUBLIC_LOGO_SIZES,
  PUBLIC_POST_PICTURE_SIZES,
  type PublicLogoSize,
  publicPictureKey,
  publicUploadKey,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";
import sharp from "sharp";

import { matchesType } from "./documents.ts";
import { addCheck, processPostPicture } from "./public-posts.ts";

/** Against decompression bombs. */
const MAX_INPUT_PIXELS = 50_000_000;
const WEBP_QUALITY = 88;
const LARGEST = Math.max(...PUBLIC_LOGO_SIZES) as PublicLogoSize;

export function publicPagesHandler(): OutboxHandler {
  return {
    name: "public_pages",
    types: [
      "public_picture.uploaded",
      "public_pictures.deleted",
      "public_post.submitted",
      "activity.changed",
      "event.changed",
    ],
    async handle(event, tx) {
      switch (event.type) {
        case "public_picture.uploaded": {
          const payload = DOMAIN_EVENTS["public_picture.uploaded"].parse(event.payload);
          await tx.execute(sql`
            SELECT graphile_worker.add_job('public_pages:process_picture',
              ${JSON.stringify(payload)}::json,
              job_key := ${`public_pages:process_picture:${payload.pictureId}`}, max_attempts := 10)`);
          return;
        }
        case "public_pictures.deleted": {
          const { pictureIds } = DOMAIN_EVENTS["public_pictures.deleted"].parse(event.payload);
          await tx.execute(sql`
            SELECT graphile_worker.add_job('public_pages:delete_objects',
              ${JSON.stringify({ pictureIds })}::json, max_attempts := 10)`);
          return;
        }
        case "public_post.submitted":
          await addCheck(tx, DOMAIN_EVENTS["public_post.submitted"].parse(event.payload));
          return;
        case "activity.changed": {
          const p = DOMAIN_EVENTS["activity.changed"].parse(event.payload);
          if (p.change === "deleted") await removeMark(tx, p.clubId, "results", p.activityId);
          return;
        }
        case "event.changed": {
          const p = DOMAIN_EVENTS["event.changed"].parse(event.payload);
          if (p.change === "deleted") await removeMark(tx, p.clubId, "events", p.eventId);
          return;
        }
      }
    },
  };
}

async function removeMark(
  tx: Parameters<OutboxHandler["handle"]>[1],
  clubId: string,
  item: "results" | "events",
  sourceId: string,
): Promise<void> {
  // The dispatcher has no club; row-level security needs one.
  await inClub(tx, clubId, () =>
    tx.execute(sql`
      DELETE FROM public.public_marks
      WHERE club_id = ${clubId}::uuid AND item = ${item} AND source_id = ${sourceId}::uuid`),
  );
}

/** The logo's images, inside the sizes and never enlarged; throws if it does not decode. */
export async function renderLogo(
  data: Buffer,
): Promise<{ width: number; height: number; images: Map<PublicLogoSize, Buffer> }> {
  const source = sharp(data, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate();
  const images = new Map<PublicLogoSize, Buffer>();
  let measured = { width: 0, height: 0 };
  for (const px of PUBLIC_LOGO_SIZES) {
    const { data: image, info } = await source
      .clone()
      .resize(px, px, { fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .webp({ quality: WEBP_QUALITY, alphaQuality: 100 })
      .toBuffer({ resolveWithObject: true });
    images.set(px, image);
    if (px === LARGEST) measured = { width: info.width, height: info.height };
  }
  return { ...measured, images };
}

async function deleteImages(storage: ObjectStorage, pictureId: string): Promise<void> {
  for (const size of [...PUBLIC_LOGO_SIZES, ...PUBLIC_POST_PICTURE_SIZES])
    await storage.deleteObject(publicPictureKey(pictureId, size));
}

export type LogoOutcome = "ready" | "infected" | "failed" | "stale" | "skipped" | "removed";

interface Deps {
  db: Database;
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
}

/** Processes one uploaded picture: a logo is shown at once, a post's is judged. */
export async function processPublicPicture(
  { db, storage, scanner }: Deps,
  { clubId, pictureId }: { clubId: string; pictureId: string },
): Promise<LogoOutcome> {
  const { rows } = await db.withSystem("public_pages:process_picture", { clubId }, (tx) =>
    tx.execute<{ content_type: string; size: number; purpose: string }>(sql`
      SELECT content_type, size, purpose FROM public.public_pictures
      WHERE club_id = ${clubId}::uuid AND id = ${pictureId}::uuid AND status = 'processing'`),
  );
  const row = rows[0];
  if (!row) {
    // A post's picture that was taken away: an upload that came late goes too.
    await storage?.deleteObject(publicUploadKey(pictureId));
    return "skipped";
  }
  if (!storage) throw new Error("public_pages:process_picture needs object storage (S3_*)");
  if (row.purpose === "post") {
    return processPostPicture({ db, storage, scanner }, { clubId, pictureId });
  }
  const uploadKey = pictureUploadKey(pictureId);
  const data = await storage.getObject(uploadKey, { maxBytes: row.size });
  let outcome: "ready" | "infected" | "failed" = "failed";
  let measured = { width: 0, height: 0 };
  if (data && data.length === row.size && matchesType(row.content_type, data)) {
    const verdict = scanner ? (await scanner.scan(data)).result : "clean";
    if (verdict === "infected") outcome = "infected";
    else if (verdict === "clean") {
      const logo = await renderLogo(data).catch(() => null);
      if (logo) {
        for (const [size, image] of logo.images) {
          await storage.putObject(publicPictureKey(pictureId, size), image, "image/webp");
        }
        measured = logo;
        outcome = "ready";
      }
    }
  }
  await storage.deleteObject(uploadKey);
  const result = await db.withSystem(
    "public_pages:process_picture",
    { clubId },
    async (tx): Promise<LogoOutcome> => {
      // The logo is the club's look (ADR 0092); the row is there since the upload began.
      const { rows: looks } = await tx.execute<{ id: string }>(sql`
        INSERT INTO public.club_looks AS l (club_id) VALUES (${clubId}::uuid)
        ON CONFLICT (club_id) DO UPDATE SET club_id = l.club_id RETURNING id`);
      const { rows: current } = await tx.execute(sql`
        SELECT 1 FROM public.public_pictures
        WHERE club_id = ${clubId}::uuid AND id = ${pictureId}::uuid AND status = 'processing'
        FOR UPDATE`);
      // Removed meanwhile: its images go too.
      if (current.length === 0 || !looks[0]) return "stale";
      if (outcome !== "ready") {
        await tx.execute(sql`
          UPDATE public.public_pictures SET status = 'failed'
          WHERE club_id = ${clubId}::uuid AND id = ${pictureId}::uuid`);
        return outcome;
      }
      // IDs are UUIDv7: a later upload has a greater one.
      const { rows: newer } = await tx.execute(sql`
        SELECT 1 FROM public.public_pictures
        WHERE club_id = ${clubId}::uuid AND purpose = 'logo' AND status = 'ready'
          AND id > ${pictureId}::uuid`);
      if (newer.length > 0) {
        await tx.execute(sql`
          DELETE FROM public.public_pictures
          WHERE club_id = ${clubId}::uuid AND id = ${pictureId}::uuid`);
        return "stale";
      }
      await tx.execute(sql`
        UPDATE public.public_pictures
        SET status = 'ready', width = ${measured.width}, height = ${measured.height}
        WHERE club_id = ${clubId}::uuid AND id = ${pictureId}::uuid`);
      await tx.execute(sql`
        UPDATE public.club_looks SET logo_picture_id = ${pictureId}::uuid
        WHERE id = ${looks[0].id}::uuid`);
      const { rows: earlier } = await tx.execute<{ id: string }>(sql`
        DELETE FROM public.public_pictures
        WHERE club_id = ${clubId}::uuid AND purpose = 'logo' AND status = 'ready'
          AND id <> ${pictureId}::uuid
        RETURNING id`);
      await audit.record(tx, {
        action: "club.look.changed",
        resourceType: "club",
        resourceId: clubId,
        changedFields: ["logo"],
      });
      if (earlier.length > 0) {
        await outbox.publish(tx, "public_pictures.deleted", {
          clubId,
          pictureIds: earlier.map((e) => e.id),
        });
      }
      await outbox.publish(tx, "club.public_site.changed", { clubId });
      return "ready";
    },
  );
  if (outcome === "ready" && result !== "ready") await deleteImages(storage, pictureId);
  return result;
}

const ProcessPayload = z.object({ clubId: z.uuid(), pictureId: z.uuid() });

export function processPublicPictureTask(deps: Deps): Task {
  return async (payload, helpers) => {
    const ids = ProcessPayload.parse(payload);
    const outcome = await processPublicPicture(deps, ids);
    helpers.logger.info("public picture processed", { pictureId: ids.pictureId, outcome });
  };
}

const DeletePayload = z.object({ pictureIds: z.array(z.uuid()) });

/** Deletes the files of deleted pictures (and an upload left behind). */
export async function deletePublicPictureObjects(
  storage: ObjectStorage | null,
  pictureIds: readonly string[],
): Promise<void> {
  if (!storage) return;
  for (const pictureId of pictureIds) {
    await deleteImages(storage, pictureId);
    await storage.deleteObject(pictureUploadKey(pictureId));
    await storage.deleteObject(publicUploadKey(pictureId));
  }
}

export function deletePublicPictureObjectsTask(storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { pictureIds } = DeletePayload.parse(payload);
    await deletePublicPictureObjects(storage, pictureIds);
    helpers.logger.info("public pictures' files removed", { pictures: pictureIds.length });
  };
}

/** Upload links last 15 minutes; an upload not completed after this is abandoned. */
const ABANDONED_AFTER = "1 hour";
/** Failed uploads are kept this long (the club sees that it failed). */
const FAILED_KEPT = "7 days";
const CLEANUP_BATCH = 500;

/** Abandoned uploads become failed; old failed ones are deleted. Returns the count. */
export async function cleanupPublicPictures(
  db: Database,
  storage: ObjectStorage | null,
): Promise<number> {
  if (!storage) return 0;
  const { rows } = await db.withSystem("public_pages:cleanup", {}, (tx) =>
    tx.execute<{ id: string; club_id: string; status: string }>(sql`
      SELECT id, club_id, status FROM public.public_pictures
      WHERE purpose = 'logo' AND status <> 'ready'
        AND (status = 'uploading' AND created_at < now() - ${ABANDONED_AFTER}::interval
          OR status = 'failed' AND created_at < now() - ${FAILED_KEPT}::interval)
      ORDER BY created_at LIMIT ${CLEANUP_BATCH}`),
  );
  for (const { id, club_id: clubId, status } of rows) {
    if (status === "uploading") await storage.deleteObject(pictureUploadKey(id));
    await db.withSystem("public_pages:cleanup", { clubId }, (tx) =>
      status === "uploading"
        ? tx.execute(sql`
            UPDATE public.public_pictures SET status = 'failed'
            WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid AND status = 'uploading'`)
        : tx.execute(sql`
            DELETE FROM public.public_pictures
            WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid AND status = 'failed'`),
    );
  }
  return rows.length;
}

export function cleanupPublicPicturesTask(db: Database, storage: ObjectStorage | null): Task {
  return async (_payload, helpers) => {
    const cleaned = await cleanupPublicPictures(db, storage);
    if (cleaned > 0) helpers.logger.info("public uploads cleaned up", { pictures: cleaned });
  };
}
