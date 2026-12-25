// SPDX-License-Identifier: AGPL-3.0-only
// "Här syns du" (P3.11 part B, ADR 0077, decision 18): where a person and
// those they are a guardian of are shown on public pages, in every club, also
// one they have left, and taking them away there.

import { type ActorContext, type Database, sql, type Tx } from "@laganda/db";
import { z } from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import type { PublicPostsService } from "./posts.service.ts";

const AppearancesSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum(["mention", "picture", "author"]),
      personId: z.uuid(),
      postId: z.uuid(),
      pictureId: z.uuid().nullable(),
      clubId: z.uuid(),
      club: z.string(),
      group: z.string().nullable(),
      title: z.string(),
      publishedAt: z.string().nullable(),
      path: z.string().nullable(),
    }),
  ),
  squads: z.array(
    z.object({
      personId: z.uuid(),
      clubId: z.uuid(),
      club: z.string(),
      group: z.string(),
      path: z.string(),
    }),
  ),
});
export type Appearances = z.infer<typeof AppearancesSchema>;

export class AppearancesService {
  private readonly db: Database;
  private readonly posts: Pick<PublicPostsService, "removeAppearance">;

  constructor(db: Database, posts: AppearancesService["posts"]) {
    this.db = db;
    this.posts = posts;
  }

  /** The database gives only the caller's own and their wards' (app.public_appearances). */
  private async read(
    tx: Tx,
    page: { cursor: string | null; limit: number; id: string | null },
  ): Promise<Appearances> {
    const { rows } = await tx.execute<{ found: unknown }>(sql`
      SELECT app.public_appearances(${page.cursor}::uuid, ${page.limit}::int, ${page.id}::uuid) AS found`);
    return AppearancesSchema.parse(rows[0]!.found);
  }

  async list(
    context: ActorContext,
    page: { cursor: string | null; limit: number },
  ): Promise<Appearances & { nextCursor: string | null }> {
    const found = await this.db.withActor(context, (tx) =>
      this.read(tx, { cursor: page.cursor, limit: page.limit + 1, id: null }),
    );
    const all = found.items.toSorted((a, b) => (a.id < b.id ? 1 : -1));
    const items = all.slice(0, page.limit);
    return {
      items,
      squads: found.squads,
      nextCursor: all.length > page.limit ? items.at(-1)!.id : null,
    };
  }

  /** A mention or a pick, and then the picture itself; what somebody wrote goes as a whole. */
  async remove(
    context: ActorContext,
    id: string,
    { mayRemove }: { mayRemove: (personId: string) => boolean },
  ): Promise<void> {
    const { items } = await this.db.withActor(context, (tx) =>
      this.read(tx, { cursor: null, limit: 1, id }),
    );
    const [row] = items;
    if (!row) throw new DomainError("not_found");
    if (!mayRemove(row.personId)) throw new DomainError("not_allowed");
    await this.posts.removeAppearance({ ...context, clubId: row.clubId }, row);
  }
}
