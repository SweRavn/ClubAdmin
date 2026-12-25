// SPDX-License-Identifier: AGPL-3.0-only
// The hosting organisation's logo, at the bottom of every web page:
// - hosting:process_logo (outbox: a logo was uploaded): checks it and draws
//   it again (content-pictures.ts); it then replaces the earlier logo.
// - hosting:delete_logo (outbox: a logo was removed): its stored images go.
// IDs only in logs; never images.
import { type Database, outbox, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  HOSTING_LOGO_SIZES,
  hostingLogoObjectKey,
  hostingLogoUploadKey,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { processContentPicture } from "../content-pictures.ts";

interface Deps {
  db: Database;
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
}

export function hostingHandler(): OutboxHandler {
  return {
    name: "hosting",
    types: ["hosting.logo.uploaded", "hosting.logo.deleted"],
    async handle(event, tx) {
      const uploaded = event.type === "hosting.logo.uploaded";
      const payload = DOMAIN_EVENTS[
        uploaded ? "hosting.logo.uploaded" : "hosting.logo.deleted"
      ].parse(event.payload);
      const job = uploaded ? "hosting:process_logo" : "hosting:delete_logo";
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${job}, ${JSON.stringify(payload)}::json,
          job_key := ${`${job}:${payload.logoId}`}, max_attempts := 10)`);
    },
  };
}

export type HostingLogoOutcome = "ready" | "infected" | "failed" | "skipped";

/** Processes one uploaded logo; "skipped" if it is not waiting (any more). */
export async function processHostingLogo(
  { db, storage, scanner }: Deps,
  logoId: string,
): Promise<HostingLogoOutcome> {
  const job = "hosting:process_logo";
  const { rows } = await db.withSystem(job, {}, (tx) =>
    tx.execute<{ content_type: string; size: number }>(sql`
      SELECT upload_content_type AS content_type, upload_size AS size
      FROM public.hosting_organizations
      WHERE upload_id = ${logoId}::uuid AND upload_status = 'processing'`),
  );
  const row = rows[0];
  if (!row) return "skipped";
  if (!storage) throw new Error(`${job} needs object storage (S3_*)`);
  const outcome = await processContentPicture(
    { storage, scanner },
    {
      upload: { key: hostingLogoUploadKey(logoId), contentType: row.content_type, size: row.size },
      variants: HOSTING_LOGO_SIZES,
      keyOf: () => hostingLogoObjectKey(logoId),
    },
  );
  const saved = await db.withSystem(job, {}, async (tx) => {
    const waiting = await tx.execute<{ logo_id: string | null }>(sql`
      SELECT logo_id FROM public.hosting_organizations
      WHERE upload_id = ${logoId}::uuid AND upload_status = 'processing' FOR UPDATE`);
    const current = waiting.rows[0];
    if (!current) return false;
    if (outcome.result !== "ready") {
      await tx.execute(sql`
        UPDATE public.hosting_organizations SET upload_status = 'failed'
        WHERE upload_id = ${logoId}::uuid`);
      return true;
    }
    await tx.execute(sql`
      UPDATE public.hosting_organizations
      SET logo_id = upload_id, logo_width = ${outcome.width}, logo_height = ${outcome.height},
        upload_id = NULL, upload_status = NULL, upload_content_type = NULL, upload_size = NULL
      WHERE upload_id = ${logoId}::uuid`);
    if (current.logo_id)
      await outbox.publish(tx, "hosting.logo.deleted", { logoId: current.logo_id });
    return true;
  });
  if (!saved) {
    // Removed or replaced meanwhile: its image and the upload go too.
    await deleteHostingLogo(storage, logoId);
    return "skipped";
  }
  await storage.deleteObject(hostingLogoUploadKey(logoId));
  return outcome.result;
}

export async function deleteHostingLogo(
  storage: ObjectStorage | null,
  logoId: string,
): Promise<void> {
  await storage?.deleteObject(hostingLogoObjectKey(logoId));
  await storage?.deleteObject(hostingLogoUploadKey(logoId));
}

const Payload = DOMAIN_EVENTS["hosting.logo.uploaded"];

export function processHostingLogoTask(deps: Deps): Task {
  return async (payload, helpers) => {
    const { logoId } = Payload.parse(payload);
    const outcome = await processHostingLogo(deps, logoId);
    helpers.logger.info("hosting logo processed", { logoId, outcome });
  };
}

export function deleteHostingLogoTask(storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { logoId } = Payload.parse(payload);
    await deleteHostingLogo(storage, logoId);
    helpers.logger.info("hosting logo's images deleted", { logoId });
  };
}
