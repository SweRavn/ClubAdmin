// SPDX-License-Identifier: AGPL-3.0-only
// Shared training content without an account, reports of it, and operators'
// decisions (P3.13 part D, ADR 0078 decision 10).
// - The public pages read as an anonymous visitor: row-level security lets
//   them see only what a club shares with everyone. Pictures are asked for
//   at every request, so what is hidden is gone at once.
// - A report is written for the reporter, without their identity. Nothing is
//   hidden because it is reported: an operator decides, with a reason that
//   the club that shared it and the reporter read.
import { type ActorContext, audit, type Database, outbox, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type DecideSharedContentReportInput,
  DecideSharedContentReportSchema,
  PICTURE_MAX_BYTES,
  type PublicTrainingItem,
  type PublicTrainingItemList,
  type ReportedItem,
  type ReportSharedContentInput,
  ReportSharedContentSchema,
  type SharedContentReport,
  type SharedContentReportList,
  type SharedContentReportsQuery,
  type SharedContentReportSummary,
  type SharedTrainingItemsQuery,
  sharedTrainingPictureObjectKey,
  type TrainingCredit,
  type TrainingPicture,
  type TrainingPictureSize,
  type TrainingVersion,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import { hiddenView, type TrainingLibraryService } from "./training-library.service.ts";
import * as repo from "./training-sharing.repository.ts";

const VISITOR: ActorContext = { actorKind: "anonymous" };
const ACTIONS = {
  hide: "shared_content.hidden",
  keep: "shared_content.kept",
  restore: "shared_content.restored",
} as const;

export class SharedContentService {
  private readonly db: Database;
  private readonly library: TrainingLibraryService;
  private readonly storage: ObjectStorage | null;
  private readonly webUrl: string;

  constructor(
    db: Database,
    deps: { library: TrainingLibraryService; storage: ObjectStorage | null; webUrl: string },
  ) {
    this.db = db;
    this.library = deps.library;
    this.storage = deps.storage;
    this.webUrl = deps.webUrl.replace(/\/$/, "");
  }

  // --- The public pages -------------------------------------------------------------

  list(query: SharedTrainingItemsQuery): Promise<PublicTrainingItemList> {
    return this.db.withActor(VISITOR, async (tx) => {
      const { items: found, lookedTo } = await repo.listPublic(tx, query, query.limit + 1);
      const items = found.slice(0, query.limit);
      return {
        items,
        nextCursor: found.length > query.limit ? (items.at(-1)?.id ?? null) : lookedTo,
      };
    });
  }

  get(slug: string): Promise<PublicTrainingItem> {
    return this.db.withActor(VISITOR, async (tx) => {
      const item = await repo.findPublic(tx, slug);
      const [version] = item
        ? await this.library.versionsInTx(tx, [item.versionId], { shared: true })
        : [];
      if (!item || !version) throw new DomainError("not_found");
      const slugs = await repo.publicSlugs(tx, creditedItems(version));
      return { ...item, version: this.forVisitors(slug, version, slugs) };
    });
  }

  /** Links to pictures and sources that lead somewhere without an account. */
  private forVisitors(
    slug: string,
    version: TrainingVersion,
    slugs: ReadonlyMap<string, string>,
  ): TrainingVersion {
    const pictures = (list: readonly TrainingPicture[]) =>
      list.map((p) => {
        const url = (size: TrainingPictureSize) =>
          `${this.webUrl}/training/${slug}/media/${p.id}/${size}`;
        return {
          ...p,
          images: p.status === "ready" ? { small: url("small"), large: url("large") } : null,
        };
      });
    const credits = (list: readonly TrainingCredit[]) =>
      list.map((c) => {
        const id = sharedItemOf(c);
        const target = id && slugs.get(id);
        return id ? { ...c, url: target ? `${this.webUrl}/training/${target}` : null } : c;
      });
    return {
      ...version,
      pictures: pictures(version.pictures),
      credits: credits(version.credits),
      blocks: version.blocks.map((b) =>
        b.exercise
          ? {
              ...b,
              exercise: {
                ...b.exercise,
                pictures: pictures(b.exercise.pictures),
                credits: credits(b.exercise.credits),
              },
            }
          : b,
      ),
    };
  }

  /** Refuses a picture that the page does not show now. */
  async requirePicture(slug: string, pictureId: string): Promise<void> {
    const shown = await this.db.withActor(VISITOR, (tx) =>
      repo.pictureIsPublic(tx, slug, pictureId),
    );
    if (!shown) throw new DomainError("not_found");
  }

  async picture(slug: string, pictureId: string, size: TrainingPictureSize): Promise<Buffer> {
    await this.requirePicture(slug, pictureId);
    const bytes = await this.storage?.getObject(sharedTrainingPictureObjectKey(pictureId, size), {
      maxBytes: PICTURE_MAX_BYTES,
    });
    if (!bytes) throw new DomainError("not_found");
    return bytes;
  }

  // --- Reports ------------------------------------------------------------------------

  /** By anyone who can read it. An item with many waiting reports gets no more, and nobody is told. */
  async report(
    item: { id: string } | { slug: string },
    input: ReportSharedContentInput,
  ): Promise<void> {
    const { reason, text, email, locale } = parseInput(ReportSharedContentSchema, input);
    // As the system: a report must not say whose it is, not even to operators.
    const reported = await this.db.withSystem("shared-content:report", {}, (tx) =>
      repo.insertReport(tx, item, {
        reason,
        text: text ?? null,
        email: email ?? null,
        locale: locale ?? "sv",
      }),
    );
    if (!reported) throw new DomainError("not_found");
  }

  // --- Operators ----------------------------------------------------------------------

  /** Reports nobody has decided yet, for the console's first page. */
  waitingInTx(tx: Tx): Promise<number> {
    return repo.countOpenReports(tx);
  }

  reports(
    operator: ActorContext,
    query: SharedContentReportsQuery,
  ): Promise<SharedContentReportList> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await repo.listReports(tx, query, query.limit + 1);
      const items = rows.slice(0, query.limit).map(toReport);
      return { items, nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null };
    });
  }

  getReport(operator: ActorContext, reportId: string): Promise<SharedContentReport> {
    return this.db.withActor(operator, async (tx) => {
      const row = await repo.findReport(tx, reportId);
      const [version] = row
        ? await this.library.versionsInTx(tx, [row.item.versionId], { shared: true })
        : [];
      if (!row || !version) throw new DomainError("not_found");
      const parts = new Map(
        (await repo.reportedItems(tx, partsOf(version))).map((i) => [i.id, toItem(i)]),
      );
      return {
        ...toReport(row),
        openReports: row.openReports,
        version,
        parts: partsOf(version).flatMap((id) => parts.get(id) ?? []),
      };
    });
  }

  async decide(
    operator: ActorContext,
    reportId: string,
    input: DecideSharedContentReportInput,
  ): Promise<void> {
    const { decision, ground, reason, itemIds } = parseInput(
      DecideSharedContentReportSchema,
      input,
    );
    await this.db.withActor(operator, async (tx) => {
      const report = await repo.lockReport(tx, reportId);
      if (!report) throw new DomainError("not_found");
      const chosen = new Set(itemIds ?? [report.itemId]);
      if (chosen.size > 1 || !chosen.has(report.itemId)) {
        const [version] = await this.library.versionsInTx(tx, [report.versionId], { shared: true });
        const known = new Set([report.itemId, ...(version ? partsOf(version) : [])]);
        if ([...chosen].some((id) => !known.has(id))) throw new DomainError("invalid_input");
      }
      const items = [...chosen];
      const changed =
        decision === "hide" && ground
          ? await repo.hide(tx, items, { ground, reason })
          : decision === "restore"
            ? await repo.unhide(tx, items)
            : [];
      // Decided meanwhile, or there is nothing to hide or to show again.
      if (decision === "keep" ? report.status !== "open" : changed.length === 0)
        throw new DomainError("shared_report_decided");
      // What is shown again answers no other report than this one.
      const answered = decision === "restore" ? [] : [report.itemId, ...items];
      const answers = await repo.decideReports(tx, reportId, answered, { decision, reason });
      const action = ACTIONS[decision];
      const about = decision === "keep" ? [report.itemId] : changed.map((c) => c.id);
      await audit.recordMany(
        tx,
        about.map((resourceId) => ({
          action,
          resourceType: "shared_training_item",
          resourceId,
          changedFields: decision === "keep" ? [] : ["status"],
        })),
      );
      if (action !== "shared_content.kept")
        await outbox.publishMany(
          tx,
          action,
          changed.map(({ id, clubId }) => ({ clubId, sharedItemId: id })),
        );
      await outbox.publishMany(
        tx,
        "shared_content_report.decided",
        answers.map((id) => ({ reportId: id })),
      );
    });
  }
}

const SHARED_URL = /\/shared-training\/([0-9a-f-]{36})$/;
/** The shared item a credit leads to, when it is one of this installation's. */
const sharedItemOf = (credit: TrainingCredit): string | undefined =>
  SHARED_URL.exec(credit.url ?? "")?.[1];
const creditedItems = (version: TrainingVersion): string[] =>
  [version, ...version.blocks.flatMap((b) => b.exercise ?? [])].flatMap((v) =>
    v.credits.flatMap((c) => sharedItemOf(c) ?? []),
  );
/** A session's exercises, each once. */
const partsOf = (version: TrainingVersion): string[] => [
  ...new Set(version.blocks.flatMap((b) => b.exercise?.shared?.itemId ?? [])),
];

const iso = (value: Date | null) => value && new Date(value).toISOString();
const toItem = ({ updatedAt, hidden, ...item }: repo.ReportedItemRow): ReportedItem => ({
  ...item,
  updatedAt: new Date(updatedAt).toISOString(),
  hidden: hiddenView(hidden),
});
const toReport = (row: repo.ReportRow): SharedContentReportSummary => ({
  id: row.id,
  reason: row.reason,
  text: row.text,
  wantsAnswer: row.wantsAnswer,
  status: row.status,
  decision: row.decision,
  decisionReason: row.decisionReason,
  decidedAt: iso(row.decidedAt),
  createdAt: new Date(row.createdAt).toISOString(),
  item: toItem(row.item),
});
