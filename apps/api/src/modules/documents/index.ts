// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the documents module (P2.2, ADR 0049): the file archive.
export * as audiences from "./audiences.ts";
export { DocumentsModule } from "./documents.module.ts";
export { DOCUMENTS_PUBLIC_CONTENT, type PublicSiteDocumentRow } from "./documents.public.ts";
export { DOCUMENT_PERSON_REFERENCES } from "./documents.references.ts";
export type { DocumentReader } from "./documents.repository.ts";
export { DocumentsService, type UploadStarted } from "./documents.service.ts";
export { GoverningService } from "./governing.service.ts";
