// SPDX-License-Identifier: AGPL-3.0-only
// Content pictures: a drawing or a photo in an exercise (P3.13), a logo, a
// picture on a page. Unlike a profile picture (tasks/pictures.ts) it keeps
// its shape: the longest side is made to fit, nothing is cropped or enlarged,
// and a transparent background stays. The checks are the same (ADR 0061):
// size, first bytes, ClamAV, then every image is written again as WebP, which
// drops all metadata (EXIF, location, comments, profiles).
//
// A module's job calls `processContentPicture`, stores the outcome in its own
// table and then deletes the upload. Never log or store more than IDs.

import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import sharp from "sharp";

import { matchesType } from "./tasks/documents.ts";

/** The largest image decoded (pixels; a 50-megapixel photo), against decompression bombs. */
export const MAX_INPUT_PIXELS = 50_000_000;
export const WEBP_QUALITY = 82;

export interface PictureDeps {
  storage: ObjectStorage;
  scanner: VirusScanner | null;
}
/** An upload as its table declared it. */
export interface PictureUpload {
  key: string;
  contentType: string;
  size: number;
}

/** The upload's bytes, once size, type and virus scan are fine; else what was wrong. */
export async function readCheckedUpload(
  { storage, scanner }: PictureDeps,
  upload: PictureUpload,
): Promise<Buffer | "infected" | "failed"> {
  const data = await storage.getObject(upload.key, { maxBytes: upload.size });
  if (!data || data.length !== upload.size || !matchesType(upload.contentType, data))
    return "failed";
  const verdict = scanner ? (await scanner.scan(data)).result : "clean";
  if (verdict === "infected") return "infected";
  return verdict === "clean" ? data : "failed";
}

export interface RenderedPicture {
  data: Buffer;
  width: number;
  height: number;
}

/**
 * One WebP image per variant, turned as its EXIF orientation says, with its
 * longest side at most so many pixels. Throws if it is not an image.
 */
export async function renderContentPicture<V extends string>(
  data: Buffer,
  variants: Readonly<Record<V, number>>,
): Promise<Record<V, RenderedPicture>> {
  const source = sharp(data, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate();
  const entries = await Promise.all(
    (Object.entries(variants) as [V, number][]).map(async ([name, px]) => {
      const { data: image, info } = await source
        .clone()
        .resize(px, px, { fit: "inside", withoutEnlargement: true })
        .toColourspace("srgb")
        .webp({ quality: WEBP_QUALITY })
        .toBuffer({ resolveWithObject: true });
      return [name, { data: image, width: info.width, height: info.height }] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<V, RenderedPicture>;
}

export type ContentPictureOutcome =
  /** The size of the largest image, for the page's layout. */
  { result: "ready"; width: number; height: number } | { result: "infected" | "failed" };

/**
 * Checks an upload and stores its images. The upload itself stays: delete it
 * when the outcome is saved, so that a job that runs again finds it.
 */
export async function processContentPicture<V extends string>(
  deps: PictureDeps,
  input: {
    upload: PictureUpload;
    /** The longest side of each image, in pixels. */
    variants: Readonly<Record<V, number>>;
    /** Where an image is stored. */
    keyOf: (variant: V) => string;
  },
): Promise<ContentPictureOutcome> {
  const data = await readCheckedUpload(deps, input.upload);
  if (typeof data === "string") return { result: data };
  let images: Record<V, RenderedPicture>;
  try {
    images = await renderContentPicture(data, input.variants);
  } catch {
    // Not a decodable image (or beyond the pixel limit).
    return { result: "failed" };
  }
  let largest = { width: 0, height: 0 };
  for (const [variant, image] of Object.entries(images) as [V, RenderedPicture][]) {
    await deps.storage.putObject(input.keyOf(variant), image.data, "image/webp");
    if (image.width > largest.width || image.height > largest.height) largest = image;
  }
  return { result: "ready", width: largest.width, height: largest.height };
}
