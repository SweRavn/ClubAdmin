// SPDX-License-Identifier: AGPL-3.0-only
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { renderContentPicture } from "./content-pictures.ts";

const VARIANTS = { small: 480, large: 1600 } as const;
const blank = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 40, b: 200, alpha: 0 } },
  });

describe("renderContentPicture", () => {
  it("makes the longest side fit and keeps the shape", async () => {
    const wide = await renderContentPicture(await blank(3200, 1000).png().toBuffer(), VARIANTS);
    expect(wide.small).toMatchObject({ width: 480, height: 150 });
    expect(wide.large).toMatchObject({ width: 1600, height: 500 });
    const meta = await sharp(wide.large.data).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 1600, height: 500 });
    // A logo's transparent background stays.
    expect(meta.hasAlpha).toBe(true);
  });

  it("never enlarges", async () => {
    const images = await renderContentPicture(await blank(600, 200).png().toBuffer(), VARIANTS);
    expect(images.small).toMatchObject({ width: 480, height: 160 });
    expect(images.large).toMatchObject({ width: 600, height: 200 });
  });

  it("turns a photo as its orientation says and drops all metadata", async () => {
    const photo = await blank(800, 400)
      .jpeg()
      .withExif({ IFD0: { Model: "Secret Model", ImageDescription: "59.3293N 18.0686E" } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const { large } = await renderContentPicture(photo, VARIANTS);
    expect(large).toMatchObject({ width: 400, height: 800 });
    const meta = await sharp(large.data).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
  });

  it("refuses what is not an image", async () => {
    await expect(renderContentPicture(Buffer.from("%PDF-1.7"), VARIANTS)).rejects.toThrow();
  });
});
