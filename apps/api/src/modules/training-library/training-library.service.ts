// SPDX-License-Identifier: AGPL-3.0-only
// The club's training library (P3.13 part A, ADR 0078): exercises and
// session plans, written by the club's leaders.
// - Saving writes a version and never changes one; whatever points at a
//   version keeps it until someone chooses a newer.
// - A draft is its author's alone. Shown to the club, every leader reads and
//   copies it; the author and `club.training_library.manage` change it.
// - A session that is shown shows the author's drafts in it too: the leaders
//   read its exercises through it.
// - Pictures are uploaded with a pre-signed link and processed by the
//   worker. Links to videos are stored as they are and never fetched.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type CopyTrainingItemInput,
  CopyTrainingItemSchema,
  type CreateTrainingItemInput,
  CreateTrainingItemSchema,
  fitsTrainingKind,
  type PutTrainingItemInput,
  PutTrainingItemSchema,
  type StartTrainingPictureInput,
  StartTrainingPictureSchema,
  type TrainingContent,
  type TrainingCredit,
  type TrainingItem,
  type TrainingItemKind,
  type TrainingItemList,
  type TrainingItemsQuery,
  type TrainingItemSummary,
  type TrainingPicture,
  trainingPictureObjectKey,
  type TrainingPictureSize,
  trainingPictureUploadKey,
  trainingTextPictures,
  type TrainingVersion,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import * as repo from "./training-library.repository.ts";

const DAY_SECONDS = 24 * 60 * 60;
/** An upload link is valid this long. */
const UPLOAD_SECONDS = 15 * 60;
/** At most this many pictures per person in a day (against abuse). */
export const TRAINING_PICTURES_PER_DAY = 60;
/** The item page names so many of the plans that have an exercise. */
const USED_IN_MAX = 20;

/** A request: its tenant, and whether the caller manages everybody's items. */
export interface TrainingContext {
  tenant: TenantContext;
  manages: boolean;
}
/** An item without its author's name: the controller presents that (ADR 0022). */
export type TrainingItemView = Omit<TrainingItem, "author"> & { authorId: string | null };

export interface TrainingUploadStarted {
  pictureId: string;
  uploadUrl: string;
  headers: Record<string, string>;
  uploadExpiresAt: Date;
}

/** What a version is written from. */
interface Parts {
  content: TrainingContent;
  pictures: { id: string; alt: string | null }[];
  blocks: { minutes: number; text: string | null; exerciseVersionId: string | null }[];
}
function partsOf({
  pictures,
  blocks,
  ...content
}: TrainingContent & Omit<Parts, "content">): Parts {
  // What a text says that its picture shows is the picture's description too,
  // unless it has one of its own (sharing outside the club needs it, ADR 0078).
  const said = new Map(trainingTextPictures(content).map((p) => [p.id, p.alt.slice(0, 300)]));
  return {
    content,
    pictures: pictures.map(({ id, alt }) => ({ id, alt: alt ?? (said.get(id)?.trim() || null) })),
    blocks,
  };
}

export class TrainingLibraryService {
  private readonly db: Database;
  private readonly storage: ObjectStorage | null;

  constructor(db: Database, deps: { storage: ObjectStorage | null }) {
    this.db = db;
    this.storage = deps.storage;
  }

  list(context: TrainingContext, query: TrainingItemsQuery): Promise<TrainingItemList> {
    const me = actorPersonId(context.tenant);
    return this.db.withTenant(context.tenant, async (tx) => {
      const rows = await repo.listItems(tx, context.tenant.clubId, me, query, query.limit + 1);
      const items = rows.slice(0, query.limit);
      return {
        items: items.map((row) => summaryOf(row, me)),
        nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null,
      };
    });
  }

  get(context: TrainingContext, itemId: string): Promise<TrainingItemView> {
    return this.db.withTenant(context.tenant, (tx) => this.viewInTx(tx, context, itemId));
  }

  /** A new item, a draft of the caller's. */
  create(context: TrainingContext, input: CreateTrainingItemInput): Promise<TrainingItemView> {
    const { kind, ...rest } = parseInput(CreateTrainingItemSchema, input);
    return this.db.withTenant(context.tenant, async (tx) => {
      const parts = partsOf(rest);
      await this.checkPartsInTx(tx, context, parts, null);
      return this.viewInTx(tx, context, await this.insertInTx(tx, context, kind, parts, []));
    });
  }

  /** Saves the item as a new version, unless someone else saved it meanwhile. */
  update(
    context: TrainingContext,
    itemId: string,
    input: PutTrainingItemInput,
  ): Promise<TrainingItemView> {
    const { ifVersion, ...rest } = parseInput(PutTrainingItemSchema, input);
    const parts = partsOf(rest);
    return this.db.withTenant(context.tenant, async (tx) => {
      const item = await this.lockEditableInTx(tx, context, itemId);
      if (item.status === "archived") throw new DomainError("training_item_archived");
      if (item.versionId !== ifVersion) throw new DomainError("item_changed");
      if (!fitsTrainingKind(item.kind, rest)) throw new DomainError("training_parts_invalid");
      const [before] = await repo.versions(tx, [item.versionId]);
      if (!before) throw new DomainError("not_found");
      await this.checkPartsInTx(tx, context, parts, item.versionId);
      const versionId = uuidv7();
      await repo.insertVersion(tx, {
        id: versionId,
        clubId: context.tenant.clubId,
        itemId,
        number: before.number + 1,
        ...parts,
        // The chain of sources goes on; nobody can take a link out of it.
        credits: before.credits,
        createdBy: actorPersonId(context.tenant),
      });
      await repo.setCurrent(tx, itemId, versionId, parts.content);
      if (item.status === "club") await this.showDraftsInTx(tx, versionId);
      return this.viewInTx(tx, context, itemId);
    });
  }

  /** Shows a draft to the club's leaders, or takes an archived item back into use. */
  show(context: TrainingContext, itemId: string): Promise<TrainingItemView> {
    return this.db.withTenant(context.tenant, async (tx) => {
      const item = await this.lockEditableInTx(tx, context, itemId);
      if (item.status !== "club") {
        await repo.show(tx, itemId);
        await this.recordInTx(tx, "training_item.shown", itemId, ["status"]);
        await this.showDraftsInTx(tx, item.versionId);
      }
      return this.viewInTx(tx, context, itemId);
    });
  }

  /** No longer offered; what points at it keeps it. A draft that nothing has is deleted. */
  remove(context: TrainingContext, itemId: string): Promise<void> {
    return this.db.withTenant(context.tenant, async (tx) => {
      const item = await this.lockEditableInTx(tx, context, itemId);
      if (item.status === "archived") return;
      if (item.status === "draft" && !(await repo.isUsed(tx, itemId))) {
        await repo.deleteItem(tx, itemId);
        await this.recordInTx(tx, "training_item.deleted", itemId, []);
        return;
      }
      await repo.archive(tx, itemId);
      await this.recordInTx(tx, "training_item.archived", itemId, ["status"]);
    });
  }

  /** The caller's own draft with the same content, pictures, blocks and credits. */
  copy(
    context: TrainingContext,
    itemId: string,
    input: CopyTrainingItemInput,
  ): Promise<TrainingItemView> {
    const { title } = parseInput(CopyTrainingItemSchema, input);
    return this.db.withTenant(context.tenant, async (tx) => {
      const me = actorPersonId(context.tenant);
      const item = await repo.findItem(tx, context.tenant.clubId, me, itemId);
      const [source] = item ? await repo.versions(tx, [item.versionId]) : [];
      if (!source) throw new DomainError("not_found");
      const blocks = await repo.blocks(tx, [source.id]);
      const copy: Parts = {
        content: { ...source.content, ...(title ? { title } : {}) },
        pictures: source.pictures.map(({ id, alt }) => ({ id, alt })),
        blocks: blocks.map(({ minutes, text, exerciseVersionId }) => ({
          minutes,
          text,
          exerciseVersionId,
        })),
      };
      const id = await this.insertInTx(tx, context, source.kind, copy, source.credits);
      return this.viewInTx(tx, context, id);
    });
  }

  /** A new picture: its upload link. It is the caller's until an item has it. */
  startPicture(
    context: TrainingContext,
    input: StartTrainingPictureInput,
  ): Promise<TrainingUploadStarted> {
    const storage = this.storage;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    const { contentType, size } = parseInput(StartTrainingPictureSchema, input);
    const { clubId } = context.tenant;
    const me = actorPersonId(context.tenant);
    return this.db.withTenant(context.tenant, async (tx) => {
      const since = new Date(Date.now() - DAY_SECONDS * 1000);
      if ((await repo.uploadsSince(tx, me, since)) >= TRAINING_PICTURES_PER_DAY)
        throw new DomainError("picture_upload_limit");
      const pictureId = uuidv7();
      await repo.insertPicture(tx, { id: pictureId, clubId, contentType, size, uploadedBy: me });
      return {
        pictureId,
        uploadUrl: storage.presignUpload(trainingPictureUploadKey(pictureId), {
          expiresSeconds: UPLOAD_SECONDS,
          size,
          contentType,
        }),
        headers: { "content-type": contentType, "content-length": String(size) },
        uploadExpiresAt: new Date(Date.now() + UPLOAD_SECONDS * 1000),
      };
    });
  }

  /** The picture is uploaded: the worker checks it and makes its images. */
  completePicture(context: TrainingContext, pictureId: string): Promise<void> {
    const { clubId } = context.tenant;
    const me = actorPersonId(context.tenant);
    return this.db.withTenant(context.tenant, async (tx) => {
      const status = await repo.lockUpload(tx, clubId, me, pictureId);
      if (!status) throw new DomainError("not_found");
      if (status === "processing" || status === "ready") return;
      if (status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.markProcessing(tx, pictureId);
      await outbox.publish(tx, "training.picture.uploaded", { clubId, pictureId });
    });
  }

  /**
   * Versions whole, with their blocks' exercises and pictures, in the order
   * asked: three statements however many they are. Whoever calls it has
   * checked that the caller may read them (an activity's plan).
   */
  async versionsInTx(tx: Tx, versionIds: readonly string[]): Promise<TrainingVersion[]> {
    const rows = new Map((await repo.versions(tx, versionIds)).map((v) => [v.id, v]));
    const sessions = [...rows.values()].filter((v) => v.kind === "session").map((v) => v.id);
    const blocks = await repo.blocks(tx, sessions);
    const withImages = (pictures: readonly repo.PictureRow[]) =>
      pictures.map((p) => ({ ...p, images: this.images(p) }));
    return versionIds.flatMap((id) => {
      const version = rows.get(id);
      if (!version) return [];
      return [
        {
          ...version,
          createdAt: version.createdAt.toISOString(),
          pictures: withImages(version.pictures),
          blocks: blocks
            .filter((b) => b.versionId === id)
            .map((b) => ({
              minutes: b.minutes,
              text: b.text,
              exercise:
                b.exerciseVersionId && b.exerciseContent
                  ? {
                      itemId: b.exerciseItemId,
                      versionId: b.exerciseVersionId,
                      content: b.exerciseContent,
                      pictures: withImages(b.exercisePictures),
                      credits: b.exerciseCredits ?? [],
                      newerVersionId: b.newerVersionId,
                    }
                  : null,
            })),
        },
      ];
    });
  }

  /**
   * The versions are put on an activity or a series: the caller may read
   * their items, and those that are the caller's drafts are shown to the
   * club's leaders, with the drafts in them.
   */
  async useInPlanInTx(
    tx: Tx,
    context: TenantContext,
    versionIds: readonly string[],
  ): Promise<void> {
    const wanted = new Set(versionIds);
    if (wanted.size === 0) return;
    const usable = await repo.lockUsableInPlan(
      tx,
      context.clubId,
      actorPersonId(context),
      versionIds,
    );
    if (usable.length < wanted.size) throw new DomainError("training_plan_unknown");
    const shown = new Set<string>();
    for (const { versionId, itemId, status } of usable) {
      if (status === "draft" && !shown.has(itemId)) {
        shown.add(itemId);
        await repo.show(tx, itemId);
        await this.recordInTx(tx, "training_item.shown", itemId, ["status"]);
      }
      if (status === "draft") await this.showDraftsInTx(tx, versionId);
    }
  }

  /** Links signed at the start of the day, so that a browser keeps the image all day. */
  private images(picture: repo.PictureRow) {
    const storage = this.storage;
    if (!storage || picture.status !== "ready") return null;
    const signedAt = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const url = (size: TrainingPictureSize) =>
      storage.presignView(trainingPictureObjectKey(picture.id, size), {
        expiresSeconds: 2 * DAY_SECONDS,
        signedAt,
      });
    return { small: url("small"), large: url("large") } satisfies TrainingPicture["images"];
  }

  private async viewInTx(
    tx: Tx,
    context: TrainingContext,
    itemId: string,
  ): Promise<TrainingItemView> {
    const me = actorPersonId(context.tenant);
    const item = await repo.findItem(tx, context.tenant.clubId, me, itemId);
    const [version] = item ? await this.versionsInTx(tx, [item.versionId]) : [];
    if (!item || !version) throw new DomainError("not_found");
    return {
      ...summaryOf(item, me),
      version,
      authorId: item.authorId,
      canEdit: canEdit(context, item, me),
      usedIn: item.kind === "exercise" ? await repo.usedIn(tx, me, itemId, USED_IN_MAX) : [],
    };
  }

  private async lockEditableInTx(
    tx: Tx,
    context: TrainingContext,
    itemId: string,
  ): Promise<repo.ItemRow> {
    const me = actorPersonId(context.tenant);
    const item = await repo.findItem(tx, context.tenant.clubId, me, itemId, { lock: true });
    if (!item) throw new DomainError("not_found");
    if (!canEdit(context, item, me)) throw new DomainError("not_allowed");
    return item;
  }

  private async insertInTx(
    tx: Tx,
    context: TrainingContext,
    kind: TrainingItemKind,
    parts: Parts,
    credits: readonly TrainingCredit[],
  ): Promise<string> {
    const { clubId } = context.tenant;
    const createdBy = actorPersonId(context.tenant);
    const itemId = uuidv7();
    const versionId = uuidv7();
    await repo.insertItem(tx, { id: itemId, clubId, kind, versionId, createdBy }, parts.content);
    await repo.insertVersion(tx, {
      id: versionId,
      clubId,
      itemId,
      number: 1,
      ...parts,
      credits,
      createdBy,
    });
    return itemId;
  }

  /** What was there already stays, also an exercise that has been archived since. */
  private async checkPartsInTx(
    tx: Tx,
    context: TrainingContext,
    { pictures, blocks }: Parts,
    before: string | null,
  ): Promise<void> {
    const { clubId } = context.tenant;
    const me = actorPersonId(context.tenant);
    const exercises = new Set(blocks.flatMap((b) => b.exerciseVersionId ?? []));
    if (exercises.size > 0) {
      const had = before ? await repo.blocks(tx, [before]) : [];
      for (const b of had) if (b.exerciseVersionId) exercises.delete(b.exerciseVersionId);
      const usable = await repo.usableExercises(tx, clubId, me, [...exercises]);
      if ([...exercises].some((id) => !usable.has(id)))
        throw new DomainError("training_exercise_unknown");
    }
    const added = new Set(pictures.map((p) => p.id));
    if (added.size > 0) {
      const [had] = before ? await repo.versions(tx, [before]) : [];
      for (const p of had?.pictures ?? []) added.delete(p.id);
      const own = await repo.ownPictures(tx, clubId, me, [...added]);
      if ([...added].some((id) => !own.has(id))) throw new DomainError("training_picture_unknown");
    }
  }

  private async showDraftsInTx(tx: Tx, versionId: string): Promise<void> {
    for (const id of await repo.showDraftsIn(tx, versionId))
      await this.recordInTx(tx, "training_item.shown", id, ["status"]);
  }

  private recordInTx(
    tx: Tx,
    action: "training_item.shown" | "training_item.archived" | "training_item.deleted",
    resourceId: string,
    changedFields: string[],
  ) {
    return audit.record(tx, { action, resourceType: "training_item", resourceId, changedFields });
  }
}

const canEdit = (context: TrainingContext, item: repo.ItemRow, me: string): boolean =>
  context.manages || item.authorId === me;

function summaryOf(row: repo.ItemRow, me: string): TrainingItemSummary {
  const { shown: _, authorId, updatedAt, ...rest } = row;
  return { ...rest, own: authorId === me, updatedAt: updatedAt.toISOString() };
}
