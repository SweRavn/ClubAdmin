// SPDX-License-Identifier: AGPL-3.0-only
// Checks that bytes are a JPEG picture by walking through its parts, and
// leaves out what does not draw the picture: camera data, the place it was
// taken, comments, thumbnails and anything after the end. The browser has
// already drawn the picture anew; this makes it certain whoever sends it.

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const COM = 0xfe;
/** APP0 (JFIF), APP2 (colour profile) and APP14 (how colours are stored) are kept. */
const KEPT_APPS = new Set([0xe0, 0xe2, 0xee]);
/** The parts that state the size: baseline, extended and progressive. */
const FRAMES = new Set([0xc0, 0xc1, 0xc2]);

/** { data, width, height }, or null when the bytes are not a picture we take. */
export function cleanJpeg(bytes, maxSide) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return null;
  const kept = [bytes.subarray(0, 2)];
  let size = null;
  let scans = 0;
  let i = 2;
  while (i + 1 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i++; // padding between parts
      continue;
    }
    if (marker === EOI) {
      if (!size || !scans) return null;
      kept.push(bytes.subarray(i, i + 2));
      return { data: Buffer.concat(kept), ...size };
    }
    if (i + 4 > bytes.length) return null;
    const length = bytes.readUInt16BE(i + 2);
    let end = i + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    if (FRAMES.has(marker)) {
      if (size || length < 8) return null;
      const height = bytes.readUInt16BE(i + 5);
      const width = bytes.readUInt16BE(i + 7);
      const colours = bytes[i + 9];
      if (!width || !height || width > maxSide || height > maxSide) return null;
      if (colours !== 1 && colours !== 3) return null; // the report can draw these
      size = { width, height };
    } else if (marker === SOS) {
      if (!size) return null;
      scans++;
      // The picture's own data: up to the next real marker (FF00 and FFD0-FFD7 belong to it).
      while (
        end + 1 < bytes.length &&
        !(
          bytes[end] === 0xff &&
          bytes[end + 1] !== 0 &&
          !(bytes[end + 1] >= 0xd0 && bytes[end + 1] <= 0xd7)
        )
      )
        end++;
    }
    const app = marker >= 0xe0 && marker <= 0xef;
    if (marker !== COM && (!app || KEPT_APPS.has(marker))) kept.push(bytes.subarray(i, end));
    i = end;
  }
  return null; // no end: cut off on the way
}
