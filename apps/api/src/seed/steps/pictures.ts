// SPDX-License-Identifier: AGPL-3.0-only
// Demo profile pictures (P3.3, ADR 0061, docs/seed-data.md): Anna, Erik,
// Sara and Karin have a common picture, abstract compositions made for the
// demo (docs/demodata/pictures/, no people in them). No child and no
// protected persona has one, so the demo shows the generated avatars too.
// The images are written as the worker would have made them (the seed runs
// no worker) and only when the seed has object storage (S3_*): without it
// the links would not work, so nobody gets a picture.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "@clubadmin/db";
import { PICTURE_SIZES, pictureObjectKey, type PictureSize } from "@clubadmin/shared";

import { demoDataDir } from "../demodata.ts";
import type { DemoStep } from "../environment.ts";

/** The personas with a picture (adults without protected identity). */
export const DEMO_PICTURES = ["anna", "erik", "sara", "karin"] as const;

export const picturesDemoStep: DemoStep = {
  name: "pictures",
  async run(env, _data, core) {
    const storage = env.storage;
    if (!storage) return;
    const dir = join(demoDataDir(), "pictures");
    for (const persona of DEMO_PICTURES) {
      const personId = core.ids.get(persona);
      if (!personId) throw new Error(`pictures seed: unknown key ${persona}`);
      const images = Object.entries(PICTURE_SIZES).map(([size, px]) => ({
        size: size as PictureSize,
        data: readFileSync(join(dir, `${persona}-${px}.webp`)),
      }));
      const pictureId = await env.db.withSystem("seed:pictures", {}, async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(sql`
          INSERT INTO public.person_pictures (person_id, content_type, size, status,
            uploaded_by_person_id, processed_at)
          VALUES (${personId}::uuid, 'image/webp', ${images.at(-1)!.data.length}, 'ready',
            ${personId}::uuid, now())
          RETURNING id`);
        const id = rows[0]!.id;
        await tx.execute(sql`
          UPDATE public.people SET picture_id = ${id}::uuid WHERE id = ${personId}::uuid`);
        return id;
      });
      for (const image of images) {
        await storage.putObject(pictureObjectKey(pictureId, image.size), image.data, "image/webp");
      }
    }
  },
};
