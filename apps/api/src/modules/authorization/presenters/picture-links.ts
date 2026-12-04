// SPDX-License-Identifier: AGPL-3.0-only
// Links to profile pictures (P3.3, ADR 0061): pre-signed GETs on the storage's
// public endpoint, signed locally (no request to the storage). Every link is
// signed at the start of the UTC day and valid for two days, so it is the
// same string all day (browsers cache the image) and still valid for at
// least a day after it was handed out. Memoised per day.

import type { ObjectStorage } from "@clubadmin/server-kit/object-storage";
import { type PersonPicture, pictureObjectKey } from "@clubadmin/shared";

const DAY_SECONDS = 24 * 60 * 60;
/** Memoised links are forgotten beyond this many (and every day). */
const MEMO_MAX = 50_000;

export class PictureLinks {
  private readonly storage: ObjectStorage;
  private day = "";
  private readonly memo = new Map<string, PersonPicture>();

  constructor(storage: ObjectStorage) {
    this.storage = storage;
  }

  link(pictureId: string, now: Date = new Date()): PersonPicture {
    const day = now.toISOString().slice(0, 10);
    if (day !== this.day || this.memo.size >= MEMO_MAX) {
      this.day = day;
      this.memo.clear();
    }
    const known = this.memo.get(pictureId);
    if (known) return known;
    const signedAt = new Date(`${day}T00:00:00Z`);
    const url = (size: "small" | "medium" | "large") =>
      this.storage.presignView(pictureObjectKey(pictureId, size), {
        expiresSeconds: 2 * DAY_SECONDS,
        signedAt,
      });
    const picture = {
      id: pictureId,
      small: url("small"),
      medium: url("medium"),
      large: url("large"),
    };
    this.memo.set(pictureId, picture);
    return picture;
  }
}
