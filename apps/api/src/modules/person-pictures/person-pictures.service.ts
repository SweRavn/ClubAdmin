// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures (P3.3, ADR 0061).
//
// - A person sets their common picture and, in a club they belong to, the
//   club's own picture: from the consent age themselves, below it only a
//   guardian who acts for them.
// - An upload is a short-lived pre-signed PUT of exactly the declared size
//   to uploads/pictures/<person>/<picture>; when the client says it is done,
//   the worker checks, scans and resizes it and then shows it (replacing the
//   earlier picture of the scope).
// - The person or a guardian removes a picture at once (the worker deletes
//   the images). A leader takes a picture away in their club: the club's
//   own picture is deleted, the common one hidden in the club; the person is
//   told why and it is audited.
// Audit payloads carry IDs only, never the image.

import { ageOn } from "@clubadmin/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  type TenantContext,
  type Tx,
} from "@clubadmin/db";
import type { ObjectStorage } from "@clubadmin/server-kit/object-storage";
import {
  type PictureRemovalReason,
  pictureUploadKey,
  type StartPictureUploadInput,
  StartPictureUploadSchema,
  uuidv7,
} from "@clubadmin/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { AccountsService } from "../accounts/index.ts";
import * as repo from "./person-pictures.repository.ts";

/** An upload link is valid this long. */
export const PICTURE_UPLOAD_SECONDS = 15 * 60;
/** At most this many uploads per person in a day (against abuse). */
export const PICTURE_UPLOADS_PER_DAY = 20;

export interface UploadStarted {
  pictureId: string;
  uploadUrl: string;
  headers: Record<string, string>;
  uploadExpiresAt: Date;
}

export interface PictureStateView {
  pictureId: string | null;
  upload: { id: string; status: "uploading" | "processing" | "failed"; createdAt: Date } | null;
  hiddenInClub: boolean;
}

export class PersonPicturesService {
  private readonly db: Database;
  private readonly storage: ObjectStorage | null;
  private readonly accounts: AccountsService;

  constructor(db: Database, deps: { storage: ObjectStorage | null; accounts: AccountsService }) {
    this.db = db;
    this.storage = deps.storage;
    this.accounts = deps.accounts;
  }

  /**
   * The caller may set and remove the person's pictures: themselves from the
   * (strictest of their clubs') consent age, or a guardian who acts for them.
   */
  private async requireChanger(tx: Tx, me: string, personId: string): Promise<void> {
    const changer = await repo.changerOf(tx, me, personId);
    if (!changer || (!changer.self && !changer.guardian)) throw new DomainError("not_found");
    if (changer.guardian || !changer.birthDate) return;
    const rules = await this.accounts.ageRulesInTx(tx, personId);
    if (ageOn(changer.birthDate) < rules.consentAge) {
      throw new DomainError("picture_child_needs_guardian");
    }
  }

  /** A new picture: its upload link (the earlier picture shows until it is ready). */
  startUpload(
    context: ActorContext,
    personId: string,
    input: StartPictureUploadInput,
  ): Promise<UploadStarted> {
    const me = actorPersonId(context);
    if (!this.storage) throw new DomainError("pictures_storage_unavailable");
    const storage = this.storage;
    const data = parseInput(StartPictureUploadSchema, input);
    const clubId = data.clubId ?? null;
    return this.db.withActor(context, async (tx) => {
      await this.requireChanger(tx, me, personId);
      if (clubId && !(await repo.hasClubProfile(tx, clubId, personId))) {
        throw new DomainError("not_found");
      }
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      if ((await repo.uploadsSince(tx, personId, since)) >= PICTURE_UPLOADS_PER_DAY) {
        throw new DomainError("picture_upload_limit");
      }
      const pictureId = uuidv7();
      await repo.insertPicture(tx, {
        id: pictureId,
        personId,
        clubId,
        contentType: data.contentType,
        size: data.size,
        uploadedBy: me,
      });
      return {
        pictureId,
        uploadUrl: storage.presignUpload(pictureUploadKey(pictureId), {
          expiresSeconds: PICTURE_UPLOAD_SECONDS,
          size: data.size,
          contentType: data.contentType,
        }),
        headers: { "content-type": data.contentType, "content-length": String(data.size) },
        uploadExpiresAt: new Date(Date.now() + PICTURE_UPLOAD_SECONDS * 1000),
      };
    });
  }

  /** The client uploaded the picture: the worker processes it before it shows. */
  completeUpload(context: ActorContext, personId: string, pictureId: string): Promise<void> {
    const me = actorPersonId(context);
    return this.db.withActor(context, async (tx) => {
      await this.requireChanger(tx, me, personId);
      const picture = await repo.findPicture(tx, pictureId);
      if (!picture || picture.personId !== personId) throw new DomainError("not_found");
      if (picture.status === "processing" || picture.status === "ready") return;
      if (!(await repo.markProcessing(tx, pictureId))) {
        throw new DomainError("picture_upload_not_open");
      }
      await audit.record(tx, {
        action: "person.picture.added",
        resourceType: "person",
        resourceId: personId,
        changedFields: [picture.clubId ? "club_picture" : "picture"],
      });
      await outbox.publish(tx, "person.picture.uploaded", {
        personId,
        pictureId,
        clubId: picture.clubId,
      });
    });
  }

  /** The picture of the scope and the latest upload not yet shown. */
  state(context: ActorContext, personId: string, clubId: string | null): Promise<PictureStateView> {
    const me = actorPersonId(context);
    return this.db.withActor(context, async (tx) => {
      const changer = await repo.changerOf(tx, me, personId);
      if (!changer || (!changer.self && !changer.guardian)) throw new DomainError("not_found");
      if (clubId && !(await repo.hasClubProfile(tx, clubId, personId))) {
        throw new DomainError("not_found");
      }
      const current = await repo.currentPicture(tx, personId, clubId);
      const latest = await repo.latestUnfinished(tx, personId, clubId);
      const upload =
        latest && latest.status !== "ready"
          ? { id: latest.id, status: latest.status, createdAt: latest.createdAt }
          : null;
      return { pictureId: current.pictureId, upload, hiddenInClub: current.hiddenInClub };
    });
  }

  /** The person or a guardian removes the picture of the scope (and unfinished uploads). */
  remove(context: ActorContext, personId: string, clubId: string | null): Promise<void> {
    const me = actorPersonId(context);
    return this.db.withActor(context, async (tx) => {
      await this.requireChanger(tx, me, personId);
      const ids = await repo.deleteScope(tx, personId, clubId);
      if (ids.length === 0) return;
      await audit.record(tx, {
        action: "person.picture.removed",
        resourceType: "person",
        resourceId: personId,
        changedFields: [clubId ? "club_picture" : "picture"],
      });
      await outbox.publish(tx, "person.pictures.deleted", { personId, pictureIds: ids });
      if (clubId) await outbox.publish(tx, "club.pictures.changed", { clubId });
    });
  }

  /**
   * A leader takes the person's picture away in the club (or, with
   * `groupId`, as a leader of a group the person is in): the club's own
   * picture is deleted, the common one hidden in the club. Not found when
   * there was nothing to take away.
   */
  takeAway(
    context: TenantContext,
    personId: string,
    reason: PictureRemovalReason,
    options: { groupId?: string } = {},
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      if (options.groupId && !(await repo.inGroup(tx, context.clubId, options.groupId, personId))) {
        throw new DomainError("not_found");
      }
      if (!(await repo.hasClubProfile(tx, context.clubId, personId))) {
        throw new DomainError("not_found");
      }
      const deleted = await repo.deleteClubPicture(tx, context.clubId, personId);
      const hidden = await repo.hideCommonPicture(tx, context.clubId, personId);
      if (!deleted && !hidden) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "person.picture.moderated",
        resourceType: "person",
        resourceId: personId,
        changedFields: [
          ...(deleted ? ["club_picture"] : []),
          ...(hidden ? ["hidden_picture"] : []),
        ],
      });
      await outbox.publish(tx, "club.pictures.changed", { clubId: context.clubId });
      await outbox.publish(tx, "person.picture.removed", {
        clubId: context.clubId,
        personId,
        reason,
      });
      if (deleted) {
        await outbox.publish(tx, "person.pictures.deleted", { personId, pictureIds: [deleted] });
      }
    });
  }
}
