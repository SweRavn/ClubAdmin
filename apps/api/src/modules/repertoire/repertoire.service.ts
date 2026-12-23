// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire (P3.23 part B, ADR 0073): a group's works, their sheet music
// and the order at a concert. A group uses the works of the groups above it;
// only its own are changed there. The archive decides who opens a document
// (ADR 0049): a reader never learns of one they may not open.

import { audit, type Database, type TenantContext, type Tx } from "@laganda/db";
import {
  type ActivityWorks,
  type CreateWorkInput,
  CreateWorkSchema,
  type PageQuery,
  type PutActivityWorksInput,
  PutActivityWorksSchema,
  type UpdateWorkInput,
  UpdateWorkSchema,
  uuidv7,
  type Work,
  WORK_DOCUMENTS_MAX,
  type WorkList,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { ActivityProfilesService } from "../activity-profiles/index.ts";
import type { DocumentReader, DocumentsService } from "../documents/index.ts";
import type { GroupsService } from "../groups/index.ts";
import * as repo from "./repertoire.repository.ts";

/** A request: its tenant, and which sheet music the caller may open. */
export interface RepertoireContext {
  tenant: TenantContext;
  reader: DocumentReader;
}

export class RepertoireService {
  private readonly db: Database;
  private readonly deps: {
    documents: DocumentsService;
    groups: GroupsService;
    profiles: ActivityProfilesService;
  };

  constructor(db: Database, deps: RepertoireService["deps"]) {
    this.db = db;
    this.deps = deps;
  }

  /** `manages`: the caller plans the group's activities; without the tool nobody changes anything. */
  list(
    context: RepertoireContext,
    groupId: string,
    page: PageQuery,
    manages: boolean,
  ): Promise<WorkList> {
    return this.db.withTenant(context.tenant, async (tx) => {
      const above = await this.deps.groups.ancestorIdsInTx(tx, groupId);
      const rows = await repo.works(tx, [groupId, ...above], {
        cursor: page.cursor,
        limit: page.limit + 1,
      });
      const items = rows.slice(0, page.limit);
      return {
        items: await this.viewInTx(tx, context, items),
        nextCursor: rows.length > page.limit ? (items.at(-1)?.id ?? null) : null,
        canManage: manages && (await this.offeredInTx(tx, [groupId])),
      };
    });
  }

  create(context: RepertoireContext, groupId: string, input: CreateWorkInput): Promise<Work> {
    const { documentIds, ...values } = parseInput(CreateWorkSchema, input);
    return this.db.withTenant(context.tenant, async (tx) => {
      await this.requireToolInTx(tx, [groupId]);
      await this.checkDocumentsInTx(tx, context, documentIds);
      const id = uuidv7();
      await repo.insertWork(tx, { id, clubId: context.tenant.clubId, groupId, ...values });
      if (documentIds.length > 0)
        await repo.setDocuments(tx, context.tenant.clubId, id, documentIds);
      await this.recordInTx(tx, "repertoire_work.created", id, Object.keys(values));
      return this.oneInTx(tx, context, id);
    });
  }

  update(
    context: RepertoireContext,
    groupId: string,
    workId: string,
    input: UpdateWorkInput,
  ): Promise<Work> {
    const { documentIds, ...values } = parseInput(UpdateWorkSchema, input);
    return this.db.withTenant(context.tenant, async (tx) => {
      await this.requireToolInTx(tx, [groupId]);
      const current = await repo.lockWork(tx, groupId, workId);
      if (!current) throw new DomainError("not_found");
      const given = <K extends keyof repo.WorkValues>(key: K): repo.WorkValues[K] =>
        key in values ? (values[key] as repo.WorkValues[K]) : current[key];
      await repo.updateWork(tx, workId, {
        title: given("title"),
        composer: given("composer"),
        arranger: given("arranger"),
        minutes: given("minutes"),
        notes: given("notes"),
      });
      if (documentIds) {
        const readable = await this.readableInTx(tx, context, current.documentIds);
        const added = documentIds.filter((id) => !current.documentIds.includes(id));
        await this.checkDocumentsInTx(tx, context, added);
        // Sheet music that this person may not open stays: they never saw it.
        const unseen = current.documentIds.filter((id) => !readable.has(id));
        const all = [...new Set([...documentIds, ...unseen])];
        if (all.length > WORK_DOCUMENTS_MAX) throw new DomainError("repertoire_documents_full");
        await repo.setDocuments(tx, context.tenant.clubId, workId, all);
      }
      await this.recordInTx(tx, "repertoire_work.changed", workId, [
        ...Object.keys(values),
        ...(documentIds ? ["documents"] : []),
      ]);
      return this.oneInTx(tx, context, workId);
    });
  }

  /** No longer offered; the concerts it was at keep it. */
  archive(context: RepertoireContext, groupId: string, workId: string): Promise<void> {
    return this.db.withTenant(context.tenant, async (tx) => {
      if (!(await repo.lockWork(tx, groupId, workId))) throw new DomainError("not_found");
      await repo.archiveWork(tx, workId);
      await this.recordInTx(tx, "repertoire_work.archived", workId, ["archived_at"]);
    });
  }

  activityWorks(context: RepertoireContext, activityId: string): Promise<ActivityWorks> {
    return this.db.withTenant(context.tenant, (tx) => this.orderInTx(tx, context, activityId));
  }

  setActivityWorks(
    context: RepertoireContext,
    activityId: string,
    groupIds: readonly string[],
    input: PutActivityWorksInput,
  ): Promise<ActivityWorks> {
    const { items } = parseInput(PutActivityWorksSchema, input);
    return this.db.withTenant(context.tenant, async (tx) => {
      await this.requireToolInTx(tx, groupIds);
      const before = new Set((await repo.activityWorks(tx, activityId)).map((w) => w.workId));
      const usable = new Set(groupIds);
      for (const id of groupIds) {
        for (const above of await this.deps.groups.ancestorIdsInTx(tx, id)) usable.add(above);
      }
      const works = new Map(
        (
          await repo.worksById(
            tx,
            items.map((i) => i.workId),
          )
        ).map((w) => [w.id, w]),
      );
      // One that is there already stays, also when it has been archived since.
      const known = (id: string) => {
        const work = works.get(id);
        return work && (before.has(id) || (usable.has(work.groupId) && !work.archived));
      };
      if (items.some((i) => !known(i.workId))) throw new DomainError("repertoire_work_unknown");
      await repo.setActivityWorks(tx, context.tenant.clubId, activityId, items);
      await audit.record(tx, {
        action: "activity.works.changed",
        resourceType: "activity",
        resourceId: activityId,
        changedFields: ["works"],
      });
      return this.orderInTx(tx, context, activityId);
    });
  }

  private async orderInTx(
    tx: Tx,
    context: RepertoireContext,
    activityId: string,
  ): Promise<ActivityWorks> {
    const order = await repo.activityWorks(tx, activityId);
    const rows = await repo.worksById(
      tx,
      order.map((o) => o.workId),
    );
    const works = new Map((await this.viewInTx(tx, context, rows)).map((w) => [w.id, w]));
    return {
      items: order.flatMap(({ workId, note }) => {
        const work = works.get(workId);
        return work ? [{ work, note }] : [];
      }),
    };
  }

  private async oneInTx(tx: Tx, context: RepertoireContext, id: string): Promise<Work> {
    const [work] = await this.viewInTx(tx, context, await repo.worksById(tx, [id]));
    if (!work) throw new DomainError("not_found");
    return work;
  }

  private async viewInTx(
    tx: Tx,
    context: RepertoireContext,
    rows: readonly repo.WorkRow[],
  ): Promise<Work[]> {
    const files = await this.readableInTx(
      tx,
      context,
      rows.flatMap((r) => r.documentIds),
    );
    return rows.map(({ documentIds, ...work }) => ({
      ...work,
      documents: documentIds.flatMap((id) => {
        const file = files.get(id);
        return file ? [{ id, ...file }] : [];
      }),
    }));
  }

  private readableInTx(tx: Tx, context: RepertoireContext, ids: readonly string[]) {
    return this.deps.documents.readableFilesInTx(tx, context.tenant.clubId, ids, context.reader);
  }

  private async checkDocumentsInTx(tx: Tx, context: RepertoireContext, ids: readonly string[]) {
    const readable = await this.readableInTx(tx, context, ids);
    if (ids.some((id) => !readable.has(id))) throw new DomainError("not_found");
  }

  private async requireToolInTx(tx: Tx, groupIds: readonly string[]): Promise<void> {
    if (!(await this.offeredInTx(tx, groupIds))) throw new DomainError("repertoire_off");
  }

  private async offeredInTx(tx: Tx, groupIds: readonly string[]): Promise<boolean> {
    return (await this.deps.profiles.togetherInTx(tx, groupIds)).tools.includes("repertoire");
  }

  private recordInTx(
    tx: Tx,
    action: "repertoire_work.created" | "repertoire_work.changed" | "repertoire_work.archived",
    resourceId: string,
    changedFields: string[],
  ) {
    return audit.record(tx, {
      action,
      resourceType: "repertoire_work",
      resourceId,
      changedFields,
    });
  }
}
