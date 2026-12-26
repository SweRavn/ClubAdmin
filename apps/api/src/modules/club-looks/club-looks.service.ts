// SPDX-License-Identifier: AGPL-3.0-only
// The club's own look (P3.32, ADR 0092): colours, the ready-made variant and
// the logo, used on the club's pages for members, in the app and on its
// public page. Without a choice the variant follows from what the club does.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type ClubLook,
  type ClubLookSettings,
  LOOK_VARIANTS,
  type LookBase,
  lookTheme,
  type LookVariant,
  pictureUploadKey,
  publicPictureKey,
  type PutClubLookInput,
  PutClubLookSchema,
  type StartClubLogoUploadInput,
  StartClubLogoUploadSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import * as repo from "./club-looks.repository.ts";

export const LOGO_UPLOAD_SECONDS = 15 * 60;
/** At most this many logo uploads per club in a day (against abuse). */
export const LOGO_UPLOADS_PER_DAY = 20;
const DAY_SECONDS = 24 * 60 * 60;

export interface LogoUpload {
  pictureId: string;
  uploadUrl: string;
  headers: Record<string, string>;
  uploadExpiresAt: Date;
}

/** A variant that this version knows; null: none, or one of a later version's. */
const known = (variant: string | null): LookVariant | null =>
  LOOK_VARIANTS.find((v) => v === variant) ?? null;

/** What a look is computed from: what the club chose, else the variant of what it does. */
export const lookBase = (raw: Omit<repo.RawClubLook, "logo">): LookBase => ({
  variant: known(raw.variant) ?? repo.activityVariantOf(raw),
  primaryColour: raw.primaryColour,
  accentColour: raw.accentColour,
});

export class ClubLooksService {
  private readonly db: Database;
  private readonly storage: ObjectStorage | null;

  constructor(db: Database, deps: { storage: ObjectStorage | null }) {
    this.db = db;
    this.storage = deps.storage;
  }

  // --- For others ----------------------------------------------------------------------

  /** A look as clients get it, from what the database answered with the club. */
  present(value: unknown): ClubLook {
    const raw = repo.parseListedLook(value);
    return { ...lookBase(raw), logo: raw.logo ? this.logoLinks(raw.logo.id) : null };
  }

  /**
   * Signed at the start of the UTC day and valid for two, as people's
   * pictures: the same address all day, so that browsers and phones keep it.
   */
  private logoLinks(id: string): ClubLook["logo"] {
    if (!this.storage) return null;
    const signedAt = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const url = (size: 128 | 512) =>
      this.storage!.presignView(publicPictureKey(id, size), {
        expiresSeconds: 2 * DAY_SECONDS,
        signedAt,
      });
    return { id, small: url(128), large: url(512) };
  }

  /** The look and how its newest upload goes, for the page with the public page's settings. */
  async lookInTx(
    tx: Tx,
    clubId: string,
  ): Promise<{ look: repo.RawClubLook; logoUpload: ClubLookSettings["logoUpload"] }> {
    const row = await repo.lookSettings(tx, clubId);
    if (!row) throw new DomainError("not_found");
    return { look: row.look, logoUpload: row.upload === "ready" ? null : row.upload };
  }

  // --- The settings ----------------------------------------------------------------------

  settings(context: TenantContext): Promise<ClubLookSettings> {
    return this.db.withTenant(context, (tx) => this.settingsInTx(tx, context.clubId));
  }

  private async settingsInTx(tx: Tx, clubId: string): Promise<ClubLookSettings> {
    const { look: raw, logoUpload } = await this.lookInTx(tx, clubId);
    const look = this.present(raw);
    return {
      clubId,
      look,
      chosenVariant: known(raw.variant),
      activityVariant: repo.activityVariantOf(raw),
      adjusted: look.primaryColour ? lookTheme(look.primaryColour, look.accentColour).adjusted : [],
      logoUpload,
    };
  }

  update(context: TenantContext, input: PutClubLookInput): Promise<ClubLookSettings> {
    return this.db.withTenant(context, async (tx) => {
      await this.updateInTx(tx, context.clubId, input);
      return this.settingsInTx(tx, context.clubId);
    });
  }

  /** What is left out is as before; without a first colour there is no second. */
  async updateInTx(tx: Tx, clubId: string, input: PutClubLookInput): Promise<void> {
    const data = definedOnly(parseInput(PutClubLookSchema, input));
    const current = await repo.lockLook(tx, clubId);
    const next = { ...current, ...data };
    if (next.primaryColour === null) {
      if (data.accentColour) throw new DomainError("invalid_input");
      next.accentColour = null;
    }
    const changed = (["variant", "primaryColour", "accentColour"] as const).filter(
      (key) => next[key] !== current[key],
    );
    if (changed.length === 0) return;
    await repo.updateLook(tx, next);
    await this.changedInTx(tx, clubId, changed);
  }

  /** Back to the variant: no colours, no logo and no choice of the club's own. */
  reset(context: TenantContext): Promise<ClubLookSettings> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const had = await repo.deleteLook(tx, clubId);
      await this.deletePicturesInTx(tx, clubId);
      if (had) {
        await audit.record(tx, {
          action: "club.look.removed",
          resourceType: "club",
          resourceId: clubId,
        });
        await outbox.publish(tx, "club.public_site.changed", { clubId });
      }
      return this.settingsInTx(tx, clubId);
    });
  }

  private async changedInTx(tx: Tx, clubId: string, changedFields: string[]): Promise<void> {
    await audit.record(tx, {
      action: "club.look.changed",
      resourceType: "club",
      resourceId: clubId,
      changedFields,
    });
    // The public page has the same look: its cached answers are dropped.
    await outbox.publish(tx, "club.public_site.changed", { clubId });
  }

  private async deletePicturesInTx(tx: Tx, clubId: string): Promise<boolean> {
    const pictureIds = await repo.deleteLogoPictures(tx, clubId);
    if (pictureIds.length === 0) return false;
    await outbox.publish(tx, "public_pictures.deleted", { clubId, pictureIds });
    return true;
  }

  // --- The logo ----------------------------------------------------------------------------

  startLogoUpload(context: TenantContext, input: StartClubLogoUploadInput): Promise<LogoUpload> {
    const by = actorPersonId(context);
    const storage = this.storage;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    const data = parseInput(StartClubLogoUploadSchema, input);
    return this.db.withTenant(context, async (tx) => {
      // Serialises the count.
      await repo.lockLook(tx, context.clubId);
      const since = new Date(Date.now() - DAY_SECONDS * 1000);
      if ((await repo.uploadsSince(tx, context.clubId, since)) >= LOGO_UPLOADS_PER_DAY) {
        throw new DomainError("picture_upload_limit");
      }
      const pictureId = uuidv7();
      await repo.insertPicture(tx, {
        id: pictureId,
        clubId: context.clubId,
        contentType: data.contentType,
        size: data.size,
        uploadedBy: by,
      });
      return {
        pictureId,
        uploadUrl: storage.presignUpload(pictureUploadKey(pictureId), {
          expiresSeconds: LOGO_UPLOAD_SECONDS,
          size: data.size,
          contentType: data.contentType,
        }),
        headers: { "content-type": data.contentType, "content-length": String(data.size) },
        uploadExpiresAt: new Date(Date.now() + LOGO_UPLOAD_SECONDS * 1000),
      };
    });
  }

  /** The file is uploaded: the worker checks and resizes it, then it is the logo. */
  completeLogoUpload(context: TenantContext, pictureId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const status = await repo.lockPicture(tx, context.clubId, pictureId);
      if (!status) throw new DomainError("not_found");
      if (status === "processing" || status === "ready") return;
      if (status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.markProcessing(tx, pictureId);
      await audit.record(tx, {
        action: "club.look.logo_added",
        resourceType: "club",
        resourceId: context.clubId,
      });
      await outbox.publish(tx, "public_picture.uploaded", { clubId: context.clubId, pictureId });
    });
  }

  removeLogo(context: TenantContext): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await repo.clearLogo(tx, context.clubId);
      if (await this.deletePicturesInTx(tx, context.clubId)) {
        await this.changedInTx(tx, context.clubId, ["logo"]);
      }
    });
  }
}
