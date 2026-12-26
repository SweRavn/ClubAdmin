// SPDX-License-Identifier: AGPL-3.0-only
// Training content shared between clubs (P3.13 part C, ADR 0078). Sharing
// writes a snapshot under a licence to global tables; nothing that changes
// in the club is seen outside before it is shared again.
// - A session's own exercises are shared with it, each under a licence of its
//   own; other clubs' exercises stay references to their snapshots.
// - `view-only` can be read and put in a plan or a session, not copied.
//   Something built on share-alike content is shared share-alike.
// - A copy is a draft of the caller's with what it builds on as its credits.
// - The credit is the club's name: no person is in a snapshot (ADR 0022).
// - What is shared with everyone is read by the public pages without an
//   account; an operator can hide anything that is shared
//   (shared-content.service.ts).

import { createHash } from "node:crypto";

import { type ActorContext, audit, type Database, outbox, type Tx } from "@laganda/db";
import {
  allowsCopies,
  type CopySharedTrainingItemInput,
  CopySharedTrainingItemSchema,
  licencesFor,
  remapTrainingPictures,
  type SharedTrainingItem,
  type SharedTrainingItemList,
  type SharedTrainingItemsQuery,
  type ShareTrainingItemInput,
  ShareTrainingItemSchema,
  TRAINING_CREDITS_MAX,
  type TrainingCredit,
  type TrainingLicence,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ClubsService } from "../clubs/index.ts";
import * as library from "./training-library.repository.ts";
import type {
  TrainingContext,
  TrainingItemView,
  TrainingLibraryService,
} from "./training-library.service.ts";
import * as repo from "./training-sharing.repository.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** At most this many versions per club in a day, a session's exercises included (against floods). */
export const SHARED_PER_DAY = 150;

type Pictures = { from: string; id: string }[];

export class TrainingSharingService {
  private readonly db: Database;
  private readonly library: TrainingLibraryService;
  private readonly clubs: ClubsService;

  constructor(db: Database, deps: { library: TrainingLibraryService; clubs: ClubsService }) {
    this.db = db;
    this.library = deps.library;
    this.clubs = deps.clubs;
  }

  /** What the installation's clubs have shared, the newest first. */
  list(context: ActorContext, query: SharedTrainingItemsQuery): Promise<SharedTrainingItemList> {
    return this.db.withActor(context, async (tx) => {
      const { items: found, lookedTo } = await repo.listShared(tx, query, query.limit + 1);
      const items = found.slice(0, query.limit);
      return {
        items,
        nextCursor: found.length > query.limit ? (items.at(-1)?.id ?? null) : lookedTo,
      };
    });
  }

  get(context: ActorContext, sharedItemId: string): Promise<SharedTrainingItem> {
    return this.db.withActor(context, async (tx) => {
      const item = await repo.findShared(tx, { itemId: sharedItemId });
      const [version] = item
        ? await this.library.versionsInTx(tx, [item.versionId], { shared: true })
        : [];
      if (!item || !version) throw new DomainError("not_found");
      return { ...item, version };
    });
  }

  /** A draft of the caller's made from what a club has shared. */
  copy(context: TrainingContext, input: CopySharedTrainingItemInput): Promise<TrainingItemView> {
    const { sharedVersionId, title } = parseInput(CopySharedTrainingItemSchema, input);
    const { clubId } = context.tenant;
    return this.db.withTenant(context.tenant, async (tx) => {
      const listed = await repo.findShared(tx, { versionId: sharedVersionId });
      const [source] = listed ? await repo.sharedVersions(tx, [sharedVersionId]) : [];
      if (!source) throw new DomainError("not_found");
      if (!allowsCopies(source.shared.licence)) throw new DomainError("licence_forbids_copy");
      const blocks = await repo.sharedBlocks(tx, [source]);
      const pictures = source.pictures.map((p) => ({ from: p.id, id: uuidv7(), alt: p.alt }));
      await repo.insertCopiedPictures(tx, clubId, pictures);
      const sources = oncePerSource(
        this.library.creditsOf(source.credits, source.id, source.content, source.shared),
      );
      // Nothing is taken out of the chain (ADR 0078 decision 6): it ends here instead.
      if (sources.length > TRAINING_CREDITS_MAX) throw new DomainError("invalid_input");
      const itemId = await this.library.insertInTx(
        tx,
        context.tenant,
        source.kind,
        {
          content: {
            ...remapTrainingPictures(
              source.content,
              new Map(pictures.map(({ from, id }) => [from, id])),
            ),
            ...(title ? { title } : {}),
          },
          pictures: pictures.map(({ id, alt }) => ({ id, alt })),
          blocks: blocks.flatMap((b) => {
            // An exercise that is gone leaves its note, if there is one.
            const exerciseVersionId = b.exerciseContent ? b.exerciseVersionId : null;
            return exerciseVersionId || b.text
              ? [{ minutes: b.minutes, text: b.text, exerciseVersionId }]
              : [];
          }),
        },
        sources,
      );
      await copyImages(tx, clubId, "club", pictures);
      return this.library.viewInTx(tx, context, itemId);
    });
  }

  /** Shares the item as it is, with a session's own exercises, or offers it again. */
  share(
    context: TrainingContext,
    itemId: string,
    input: ShareTrainingItemInput,
  ): Promise<TrainingItemView> {
    const { ifVersion, reach, licence, confirmPicturesShowNobody } = parseInput(
      ShareTrainingItemSchema,
      input,
    );
    const { clubId } = context.tenant;
    const me = actorPersonId(context.tenant);
    return this.db.withTenant(context.tenant, async (tx) => {
      const item = await library.findItem(tx, clubId, me, itemId, { lock: true });
      if (!item) throw new DomainError("not_found");
      if (item.status === "archived") throw new DomainError("training_item_archived");
      if (item.versionId !== ifVersion) throw new DomainError("item_changed");
      const blocks = item.kind === "session" ? await library.blocks(tx, [ifVersion]) : [];
      for (const b of blocks)
        if (
          b.exerciseVersionId &&
          (!b.exerciseContent || (b.shared && !allowsCopies(b.shared.licence)))
        )
          throw new DomainError("training_share_part_not_allowed");
      const others = new Set(blocks.flatMap((b) => b.shared?.itemId ?? []));
      if (reach === "public" && (await repo.publicSlugs(tx, [...others])).size < others.size)
        throw new DomainError("training_share_part_not_public");
      const own = blocks.flatMap((b) => (b.exerciseItemId && b.exerciseVersionId) || []);
      const versions = await library.versions(tx, [ifVersion, ...own]);
      const pictured = versions.some((v) => v.pictures.length > 0);
      if (pictured && !confirmPicturesShowNobody)
        throw new DomainError("training_share_pictures_unconfirmed");
      // The session last: its blocks name its exercises' snapshots.
      versions.sort(
        (a, b) => Number(a.id === ifVersion) - Number(b.id === ifVersion) || a.number - b.number,
      );
      await repo.lockItems(
        tx,
        versions.map((v) => v.itemId).filter((id) => id !== itemId),
      );
      const before = new Map(
        (
          await repo.published(
            tx,
            versions.map((v) => v.id),
          )
        ).map((p) => [`${p.itemId}.${p.askedVersionId}`, p]),
      );

      const snapshots: repo.NewSnapshot[] = [];
      const copied: Pictures = [];
      const offered = new Set<string>();
      let mainItemId = "";
      /** The shared version of each own version, for the session's blocks. */
      const sharedAs = new Map<string, string>();
      for (const v of versions) {
        const main = v.id === ifVersion;
        const wanted = licenceOf(v.credits, licence, main);
        const had = before.get(`${v.itemId}.${v.id}`);
        if (had?.status === "hidden") throw new DomainError("training_share_hidden");
        const same = had?.sameVersion;
        // The same text under the same licence is offered again as it is. An
        // exercise that is free already stays so, whatever the session's licence.
        const again =
          same &&
          (main
            ? same.licence === wanted && same.id === had.currentVersionId
            : same.licence === wanted || allowsCopies(same.licence));
        if (again) {
          sharedAs.set(v.id, same.id);
          offered.add(had.sharedItemId);
          if (main) mainItemId = had.sharedItemId;
          continue;
        }
        for (const p of v.pictures) {
          if (p.status !== "ready") throw new DomainError("training_share_picture_not_ready");
          if (!p.alt) throw new DomainError("training_share_alt_missing");
        }
        // Two versions of one exercise in a session are versions of one shared item.
        const sibling = snapshots.findLast((s) => s.itemId === v.itemId);
        const current = main || v.number >= (had?.shownNumber ?? 0);
        if (sibling && current) sibling.current = false;
        const sharedItemId = sibling?.sharedItemId ?? had?.sharedItemId ?? uuidv7();
        const sharedVersionId = uuidv7();
        const pictures = v.pictures.map((p) => ({
          from: p.id,
          id: uuidv7(),
          alt: p.alt!,
          width: p.width!,
          height: p.height!,
        }));
        const content = {
          content: v.content,
          credits: v.credits,
          blocks: main
            ? blocks.map((b) => ({
                minutes: b.minutes,
                text: b.text,
                sharedVersionId: b.exerciseVersionId
                  ? (sharedAs.get(b.exerciseVersionId) ?? b.exerciseVersionId)
                  : null,
              }))
            : [],
        };
        snapshots.push({
          ...content,
          content: remapTrainingPictures(
            v.content,
            new Map(pictures.map(({ from, id }) => [from, id])),
          ),
          sharedItemId,
          first: !had && !sibling,
          // An earlier version in a session does not replace a later one.
          current,
          sharedVersionId,
          number: (sibling?.number ?? had?.lastNumber ?? 0) + 1,
          itemId: v.itemId,
          versionId: v.id,
          kind: v.kind,
          licence: wanted,
          checksum: checksumOf({
            ...content,
            licence: wanted,
            pictures: pictures.map((p) => p.from),
          }),
          pictures: pictures.map(({ from: _, ...p }) => p),
        });
        copied.push(...pictures.map(({ from, id }) => ({ from, id })));
        sharedAs.set(v.id, sharedVersionId);
        offered.add(sharedItemId);
        if (main) mainItemId = sharedItemId;
      }

      const since = new Date(Date.now() - DAY_MS);
      if ((await repo.sharedSince(tx, clubId, since)) + snapshots.length > SHARED_PER_DAY)
        throw new DomainError("training_share_limit");
      if (item.status === "draft") await this.library.showInTx(tx, itemId, ifVersion);
      const { name } = await this.clubs.getClubInTx(tx, clubId);
      await repo.insertSnapshots(tx, { clubId, name, reach }, snapshots);
      await repo.list(tx, [...offered], { name, reach, main: mainItemId });
      await copyImages(tx, clubId, "shared", copied);
      await recordInTx(tx, "training_item.shared", itemId, [
        "publication",
        // Someone has said that nobody can be recognised in the pictures.
        ...(pictured ? ["confirm_pictures_show_nobody"] : []),
      ]);
      return this.library.viewInTx(tx, context, itemId);
    });
  }

  /**
   * No longer offered. Copies stay, and so do plans that have it under a
   * Creative Commons licence, which cannot be taken back; a plan with a
   * view-only item says that it is gone. A session's exercises are taken
   * back each for itself.
   */
  withdraw(context: TrainingContext, itemId: string): Promise<void> {
    const { clubId } = context.tenant;
    return this.db.withTenant(context.tenant, async (tx) => {
      const me = actorPersonId(context.tenant);
      const item = await library.findItem(tx, clubId, me, itemId, { lock: true });
      if (!item) throw new DomainError("not_found");
      if (await repo.withdraw(tx, itemId)) await recordInTx(tx, "training_item.withdrawn", itemId);
    });
  }
}

/** The item's own must allow it; an exercise in a session gets the one it must have. */
function licenceOf(
  credits: readonly TrainingCredit[],
  chosen: TrainingLicence,
  main: boolean,
): TrainingLicence {
  const allowed = licencesFor(credits);
  if (allowed.includes(chosen)) return chosen;
  if (main) throw new DomainError("licence_requires_share_alike");
  return allowed[0]!;
}

/** Each source once, the first first. */
const oncePerSource = (credits: readonly TrainingCredit[]): TrainingCredit[] => [
  ...new Map(credits.map((c) => [c.sharedVersionId, c])).values(),
];

const checksumOf = (value: object): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function copyImages(tx: Tx, clubId: string, to: "shared" | "club", pictures: Pictures) {
  if (pictures.length > 0)
    await outbox.publish(tx, "training.pictures.copied", {
      clubId,
      to,
      pictures: pictures.map(({ from, id }) => ({ from, id })),
    });
}

const recordInTx = (
  tx: Tx,
  action: "training_item.shared" | "training_item.withdrawn",
  resourceId: string,
  changedFields: readonly string[] = ["publication"],
) =>
  audit.record(tx, {
    action,
    resourceType: "training_item",
    resourceId,
    changedFields,
  });
