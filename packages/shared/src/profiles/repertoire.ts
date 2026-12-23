// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire (P3.23 part B, ADR 0073): a group's works with their sheet
// music, and the order at a concert. The groups below a group use its works.

import { PageQuerySchema } from "../domain/responses.ts";
import { z } from "../zod.ts";

export const WORK_DOCUMENTS_MAX = 20;
export const ACTIVITY_WORKS_MAX = 60;

const line = (max: number) => z.string().trim().min(1).max(max);
const documentIds = z
  .array(z.uuid())
  .max(WORK_DOCUMENTS_MAX)
  .refine((ids) => new Set(ids).size === ids.length, "a document once");

export const GroupWorkParamsSchema = z.object({ groupId: z.uuid(), workId: z.uuid() });
export const WorksQuerySchema = PageQuerySchema;

/** Sheet music: a document that the reader may open. */
export const WorkDocumentSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    /** The file it has now; null while nothing uploaded is ready to open. */
    versionId: z.uuid().nullable(),
    contentType: z.string().nullable(),
  })
  .openapi("WorkDocument");

export const WorkSchema = z
  .object({
    id: z.uuid(),
    /** The group whose work it is: this one, or one above it. */
    groupId: z.uuid(),
    title: z.string(),
    composer: z.string().nullable(),
    arranger: z.string().nullable(),
    minutes: z.int().nullable(),
    notes: z.string().nullable(),
    archived: z.boolean(),
    documents: z.array(WorkDocumentSchema),
  })
  .openapi("Work");
export type Work = z.infer<typeof WorkSchema>;
export const WorkListSchema = z
  .object({
    items: z.array(WorkSchema),
    nextCursor: z.uuid().nullable(),
    /** The caller may add works here and change the group's own. */
    canManage: z.boolean(),
  })
  .openapi("WorkList");
export type WorkList = z.infer<typeof WorkListSchema>;

export const CreateWorkSchema = z
  .object({
    title: line(120),
    composer: line(120).nullable().default(null),
    arranger: line(120).nullable().default(null),
    minutes: z.int().min(1).max(600).nullable().default(null),
    notes: line(1000).nullable().default(null),
    documentIds: documentIds.default([]),
  })
  .strict()
  .openapi("CreateWork");
export type CreateWorkInput = z.input<typeof CreateWorkSchema>;
export const UpdateWorkSchema = z
  .object({
    title: line(120),
    composer: line(120).nullable(),
    arranger: line(120).nullable(),
    minutes: z.int().min(1).max(600).nullable(),
    notes: line(1000).nullable(),
    documentIds,
  })
  .partial()
  .strict()
  .openapi("UpdateWork");
export type UpdateWorkInput = z.input<typeof UpdateWorkSchema>;

/** An activity's works in order; the same work may come twice (an encore). */
export const ActivityWorksSchema = z
  .object({ items: z.array(z.object({ work: WorkSchema, note: z.string().nullable() })) })
  .openapi("ActivityWorks");
export type ActivityWorks = z.infer<typeof ActivityWorksSchema>;
export const PutActivityWorksSchema = z
  .object({
    items: z
      .array(z.object({ workId: z.uuid(), note: line(200).nullable().default(null) }).strict())
      .max(ACTIVITY_WORKS_MAX),
  })
  .strict()
  .openapi("PutActivityWorks");
export type PutActivityWorksInput = z.input<typeof PutActivityWorksSchema>;
