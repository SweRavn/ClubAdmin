// SPDX-License-Identifier: AGPL-3.0-only
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { renderPicture } from "./pictures.ts";

/** A JPEG photo with EXIF (camera, GPS-like comment) and a rotation. */
async function photo(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .jpeg()
    .withExif({
      IFD0: { Make: "TestCam", Model: "Secret Model", ImageDescription: "59.3293N 18.0686E" },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

describe("renderPicture", () => {
  it("makes three square WebP images of 64, 192 and 512 px", async () => {
    const images = await renderPicture(await photo(800, 600));
    for (const [size, px] of [
      ["small", 64],
      ["medium", 192],
      ["large", 512],
    ] as const) {
      const meta = await sharp(images[size]).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(px);
      expect(meta.height).toBe(px);
    }
  });

  it("strips every piece of metadata", async () => {
    const input = await photo(600, 400);
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const images = await renderPicture(input);
    for (const image of Object.values(images)) {
      const meta = await sharp(image).metadata();
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
      expect(image.toString("latin1")).not.toContain("Secret Model");
      expect(image.toString("latin1")).not.toContain("59.3293N");
    }
  });

  it("refuses data that is not an image", async () => {
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]);
    await expect(renderPicture(fake)).rejects.toThrow();
  });
});
