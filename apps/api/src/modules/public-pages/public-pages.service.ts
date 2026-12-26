// SPDX-License-Identifier: AGPL-3.0-only
// What everyone may read of a club (P3.11, ADR 0077). A visitor has no person
// and no club: the transaction is an anonymous one, in which row-level
// security shows nothing, and all content comes from the functions of
// migration 0104. An unknown address, a page that is off, a suspended club
// and a plan without the feature are the same answer: not found.

import { audit, type Database, outbox, sql, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type CreatePublicReportInput,
  CreatePublicReportSchema,
  type PublicContactList,
  type PublicEventList,
  type PublicEventsQuery,
  type PublicGroup,
  type PublicGroupList,
  publicPictureKey,
  type PublicPost,
  type PublicPostList,
  type PublicPostsQuery,
  type PublicReportReceipt,
  type PublicSite,
  type PublicSquad,
  z,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { EntitlementsService } from "../entitlements/index.ts";
import * as posts from "./posts.repository.ts";
import { type PublicSiteRow, siteOfClub, siteOfSlug } from "./public-content.ts";
import type { PublicPagesCache } from "./public-pages.cache.ts";
import type { PublicReader } from "./public-reader.ts";

/** The first page of the news too. */
const CACHED_POSTS = 10;
/** The first page of events is what almost everyone reads: only that is kept. */
const CACHED_EVENTS = 20;
/** Pictures anonymous reports hide in a club in a day; more are only queued. */
const REPORTS_THAT_HIDE_PER_DAY = 5;
const PICTURE_MAX_BYTES = 2 * 1024 * 1024;

const PolicyRowSchema = z.object({
  version: z.number(),
  templateVersion: z.number(),
  effectiveFrom: z.string(),
  settings: z.record(z.string(), z.unknown()),
  club: z.string(),
  organizationNumber: z.string().nullable(),
  email: z.string().nullable(),
});
export type PublicPolicyRow = z.infer<typeof PolicyRowSchema>;

export class PublicPagesService {
  private readonly db: Database;
  private readonly deps: {
    entitlements: Pick<EntitlementsService, "has">;
    cache: PublicPagesCache;
    reader: PublicReader;
    storage: ObjectStorage | null;
  };

  constructor(db: Database, deps: PublicPagesService["deps"]) {
    this.db = db;
    this.deps = deps;
  }

  /** One page's answer: cached, or made in one anonymous transaction. */
  private async page<T>(
    slug: string,
    page: string | null,
    make: (tx: Tx, site: PublicSiteRow) => Promise<T | null>,
  ): Promise<T> {
    const clubId = await this.deps.cache.club(slug, () =>
      this.db.withActor({ actorKind: "anonymous" }, async (tx) => {
        const { rows } = await tx.execute<{ club: string | null }>(
          sql`SELECT app.public_club(${slug}) AS club`,
        );
        return rows[0]?.club ?? null;
      }),
    );
    if (!clubId || !(await this.deps.entitlements.has(clubId, "public_pages"))) {
      throw new DomainError("not_found");
    }
    const load = () =>
      this.db.withActor({ actorKind: "anonymous" }, async (tx) => {
        const site = await siteOfSlug(tx, slug);
        // The address may have moved to another club while the ID was cached.
        return site?.clubId === clubId ? make(tx, site) : null;
      });
    const value = page === null ? await load() : await this.deps.cache.page(clubId, page, load);
    if (value === null) throw new DomainError("not_found");
    return value;
  }

  site(slug: string): Promise<PublicSite> {
    return this.page(slug, "site", (tx, site) => this.deps.reader.site(tx, site));
  }

  groups(slug: string): Promise<PublicGroupList> {
    return this.page(slug, "groups", (tx, site) => this.deps.reader.groups(tx, site));
  }

  group(slug: string, groupSlug: string): Promise<PublicGroup> {
    return this.page(slug, `group:${groupSlug}`, (tx, site) =>
      this.deps.reader.group(tx, site, groupSlug),
    );
  }

  squad(slug: string, groupSlug: string): Promise<PublicSquad> {
    return this.page(slug, `squad:${groupSlug}`, (tx, site) =>
      this.deps.reader.squad(tx, site, groupSlug),
    );
  }

  events(slug: string, query: PublicEventsQuery): Promise<PublicEventList> {
    const cached = !query.cursor && query.limit === CACHED_EVENTS;
    return this.page(slug, cached ? "events" : null, (tx, site) =>
      this.deps.reader.events(tx, site, { cursor: query.cursor ?? null, limit: query.limit }),
    );
  }

  posts(slug: string, query: PublicPostsQuery): Promise<PublicPostList> {
    const cached = !query.cursor && query.limit === CACHED_POSTS;
    return this.page(slug, cached ? "posts" : null, (tx, site) =>
      this.deps.reader.posts(tx, site, { cursor: query.cursor ?? null, limit: query.limit }),
    );
  }

  post(slug: string, postSlug: string): Promise<PublicPost> {
    return this.page(slug, `post:${postSlug}`, (tx, site) =>
      this.deps.reader.post(tx, site, postSlug),
    );
  }

  /**
   * What a visitor reports. A picture is hidden at once and looked at after:
   * at most five in a club in a day, so that nobody empties a page, and never
   * one that was looked at before and shown again. A report about the text is
   * for those who publish. Nothing about who sent it is kept.
   */
  async report(slug: string, input: CreatePublicReportInput): Promise<PublicReportReceipt> {
    const { postSlug, pictureId, reason, message } = parseInput(CreatePublicReportSchema, input);
    const { clubId, postId } = await this.page(slug, null, async (tx, site) => {
      const { rows } = await tx.execute<{ id: string | null; picture: number | null }>(sql`
        SELECT app.public_post_id(${site.clubId}::uuid, ${postSlug}::text) AS id,
          app.public_picture_version(${site.clubId}::uuid, ${pictureId}::uuid) AS picture`);
      const row = rows[0];
      if (!row?.id || (pictureId && row.picture === null)) return null;
      return { clubId: site.clubId, postId: row.id };
    });
    return this.db.withSystem("public-pages:report", { clubId }, async (tx) => {
      const post = await posts.lockPost(tx, clubId, postId);
      const picture = pictureId ? await posts.lockPicture(tx, clubId, postId, pictureId) : null;
      if (!post || (pictureId && !picture)) throw new DomainError("not_found");
      const hid =
        pictureId !== null &&
        (await posts.hiddenByReports(tx, clubId)) < REPORTS_THAT_HIDE_PER_DAY &&
        (await posts.hideReported(tx, pictureId));
      const reportId = await posts.insertReport(tx, {
        ...{ clubId, postId, pictureId, reason, message },
        hid,
      });
      await audit.record(tx, {
        action: pictureId ? "public_picture.reported" : "public_post.reported",
        resourceType: pictureId ? "public_picture" : "public_post",
        resourceId: pictureId ?? postId,
      });
      await outbox.publish(tx, "public_post.reported", { clubId, postId, reportId });
      if (hid) await outbox.publish(tx, "club.public_site.changed", { clubId });
      return { hidden: hid };
    });
  }

  /** The club behind an address whose page everyone may read; not found otherwise. */
  async clubOf(slug: string): Promise<string> {
    return (await this.page(slug, null, (_tx, site) => Promise.resolve({ id: site.clubId }))).id;
  }

  contacts(slug: string): Promise<PublicContactList> {
    return this.page(slug, "contacts", (tx, site) => this.deps.reader.contacts(tx, site));
  }

  /** The club's published privacy policy, whose texts the controller renders. */
  policy(slug: string): Promise<PublicPolicyRow> {
    return this.page(slug, "policy", async (tx, site) => {
      const { rows } = await tx.execute<{ policy: unknown }>(
        sql`SELECT app.public_privacy_policy(${site.clubId}) AS policy`,
      );
      return rows[0]?.policy ? PolicyRowSchema.parse(rows[0].policy) : null;
    });
  }

  /**
   * The version of a picture the page shows now, from this address: the logo,
   * or a picture of a post that is shown, with only people who have said yes.
   */
  async pictureVersion(slug: string, pictureId: string): Promise<number> {
    const { version } = await this.page(slug, `picture:${pictureId}`, async (tx, site) => {
      const { rows } = await tx.execute<{ version: number | null }>(sql`
        SELECT app.public_picture_version(${site.clubId}::uuid, ${pictureId}::uuid) AS version`);
      const found = rows[0]?.version;
      return found == null ? null : { version: found };
    });
    return version;
  }

  /** The bytes of a picture that pictureVersion has answered for. */
  async pictureBytes(pictureId: string, size: number): Promise<Buffer> {
    if (!this.deps.storage) throw new DomainError("not_found");
    const bytes = await this.deps.storage.getObject(publicPictureKey(pictureId, size), {
      maxBytes: PICTURE_MAX_BYTES,
    });
    if (!bytes) throw new DomainError("not_found");
    return bytes;
  }

  /** The home page as it would be, also while it is off: the same code in the club's own context. */
  preview(context: TenantContext): Promise<PublicSite | null> {
    return this.db.withTenant(context, async (tx) => {
      const site = await siteOfClub(tx, context.clubId);
      return site && this.deps.reader.site(tx, site);
    });
  }
}
