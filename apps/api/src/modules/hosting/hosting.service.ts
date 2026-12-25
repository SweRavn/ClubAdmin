// SPDX-License-Identifier: AGPL-3.0-only
// The organisation that hosts the installation, shown at the bottom of every
// web page. What everyone sees is kept in memory for half a minute (the web
// server keeps it too), so a page view costs no query. The logo is a content
// picture: uploaded to a pre-signed link, checked and drawn again by the
// worker, and served from here, never from the storage's address.
import { type ActorContext, audit, type Database, outbox } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  HOSTING_LIMITS,
  hostingLogoObjectKey,
  hostingLogoUploadKey,
  type HostingLogoUploadStarted,
  type HostingOrganization,
  type OpsHostingOrganization,
  type StartHostingLogoUploadInput,
  type UpdateHostingOrganizationInput,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import * as repo from "./hosting.repository.ts";

const CACHE_MS = 30_000;
const UPLOAD_SECONDS = 15 * 60;

const EMPTY: HostingOrganization = {
  name: null,
  url: null,
  texts: { sv: null, en: null, nb: null },
  logo: null,
};

const toPublic = (row: repo.HostingRow | null): HostingOrganization =>
  row
    ? {
        name: row.name,
        url: row.url,
        texts: { sv: row.text_sv, en: row.text_en, nb: row.text_nb },
        logo:
          row.logo_id && row.logo_width && row.logo_height
            ? { id: row.logo_id, width: row.logo_width, height: row.logo_height }
            : null,
      }
    : EMPTY;

const toOps = (row: repo.HostingRow | null): OpsHostingOrganization => ({
  ...toPublic(row),
  upload:
    row?.upload_id && row.upload_status ? { id: row.upload_id, status: row.upload_status } : null,
});

export class HostingService {
  private readonly db: Database | undefined;
  private readonly storage: ObjectStorage | null;
  private cached: { value: Promise<HostingOrganization>; until: number } | undefined;

  constructor(db: Database | undefined, storage: ObjectStorage | null) {
    this.db = db;
    this.storage = storage;
  }

  /** What every page shows. Many visitors at once make one query. */
  current(): Promise<HostingOrganization> {
    if (this.cached && this.cached.until > Date.now()) return this.cached.value;
    const value = this.database().withSystem("hosting:footer", {}, async (tx) =>
      toPublic(await repo.find(tx)),
    );
    const entry = { value, until: Date.now() + CACHE_MS };
    this.cached = entry;
    value.catch(() => {
      if (this.cached === entry) this.cached = undefined;
    });
    return value;
  }

  /** Forget what is kept (after a change here, and in tests). */
  clearCache(): void {
    this.cached = undefined;
  }

  /**
   * The image of the logo shown now; any other ID is not found. An ID that
   * is not the kept one may be a logo the worker has just finished: then the
   * settings are read again, at most once a second.
   */
  async logo(logoId: string): Promise<Buffer> {
    if (!this.storage) throw new DomainError("not_found");
    let shown = (await this.current()).logo?.id;
    if (shown !== logoId && this.cached && this.cached.until - CACHE_MS < Date.now() - 1000) {
      this.clearCache();
      shown = (await this.current()).logo?.id;
    }
    if (shown !== logoId) throw new DomainError("not_found");
    const bytes = await this.storage.getObject(hostingLogoObjectKey(logoId), {
      maxBytes: HOSTING_LIMITS.logoBytes,
    });
    if (!bytes) throw new DomainError("not_found");
    return bytes;
  }

  settings(operator: ActorContext): Promise<OpsHostingOrganization> {
    return this.database().withActor(operator, async (tx) => toOps(await repo.find(tx)));
  }

  async update(
    operator: ActorContext,
    input: UpdateHostingOrganizationInput,
  ): Promise<OpsHostingOrganization> {
    const saved = await this.database().withActor(operator, async (tx) => {
      const row = await repo.lock(tx);
      const next = {
        ...row,
        name: input.name,
        url: input.url,
        text_sv: input.texts.sv,
        text_en: input.texts.en,
        text_nb: input.texts.nb,
      };
      const changed = (["name", "url", "text_sv", "text_en", "text_nb"] as const).filter(
        (field) => next[field] !== row[field],
      );
      if (changed.length > 0) {
        await repo.update(tx, row.id, input);
        await audit.record(tx, {
          action: "hosting_organization.updated",
          resourceType: "hosting_organization",
          resourceId: row.id,
          changedFields: changed,
        });
      }
      return toOps(next);
    });
    this.clearCache();
    return saved;
  }

  startLogoUpload(
    operator: ActorContext,
    input: StartHostingLogoUploadInput,
  ): Promise<HostingLogoUploadStarted> {
    const storage = this.storage;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    return this.database().withActor(operator, async (tx) => {
      const row = await repo.lock(tx);
      const logoId = uuidv7();
      await repo.startUpload(tx, row.id, { logoId, ...input });
      return {
        logoId,
        uploadUrl: storage.presignUpload(hostingLogoUploadKey(logoId), {
          expiresSeconds: UPLOAD_SECONDS,
          size: input.size,
          contentType: input.contentType,
        }),
        headers: { "content-type": input.contentType, "content-length": String(input.size) },
        uploadExpiresAt: new Date(Date.now() + UPLOAD_SECONDS * 1000).toISOString(),
      };
    });
  }

  /** The file is uploaded: the worker checks it, and then it is the logo. */
  completeLogoUpload(operator: ActorContext, logoId: string): Promise<void> {
    return this.database().withActor(operator, async (tx) => {
      const row = await repo.lock(tx);
      if (row.logo_id === logoId) return;
      if (row.upload_id !== logoId) throw new DomainError("not_found");
      if (row.upload_status === "processing") return;
      if (row.upload_status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.markProcessing(tx, row.id);
      await audit.record(tx, {
        action: "hosting_logo.added",
        resourceType: "hosting_organization",
        resourceId: row.id,
        changedFields: ["logo"],
      });
      await outbox.publish(tx, "hosting.logo.uploaded", { logoId });
    });
  }

  async removeLogo(operator: ActorContext): Promise<void> {
    await this.database().withActor(operator, async (tx) => {
      const row = await repo.lock(tx);
      const ids = [row.logo_id, row.upload_id].filter((id) => id !== null);
      if (ids.length === 0) return;
      await repo.clearLogo(tx, row.id);
      await audit.record(tx, {
        action: "hosting_logo.removed",
        resourceType: "hosting_organization",
        resourceId: row.id,
        changedFields: ["logo"],
      });
      for (const logoId of ids) await outbox.publish(tx, "hosting.logo.deleted", { logoId });
    });
    this.clearCache();
  }

  private database(): Database {
    if (!this.db) throw new ProblemError("unavailable");
    return this.db;
  }
}
