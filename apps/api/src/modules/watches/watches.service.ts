// SPDX-License-Identifier: AGPL-3.0-only
// Watches (P3.19 part A): a club follows sources (the catalogue of its
// country pack, or any feed URL), with keywords per source; the inbox lists
// the matching items of the followed sources, newest first, read or handled
// in the club; forwarding an item creates the club's announcement draft
// (ADR 0053) with its title, summary and a link to the source, never the
// article. Operators curate the catalogue and see each source's health
// (counts of followers only, never which clubs).
// Controllers pass what the caller may do; the policies decided it.

import {
  type ActorContext,
  audit,
  type Database,
  type TenantContext,
  type Tx,
} from "@clubadmin/db";
import { format, localeOf } from "@clubadmin/i18n";
import {
  type AnnouncementAudienceInput,
  normaliseWatchFeedUrl,
  safeHref,
  WATCH_LIMITS,
  watchFeedUrlProblem,
  type WatchItemState,
  type WatchSourceStatus,
} from "@clubadmin/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import type { AnnouncementsService } from "../announcements/index.ts";
import * as repo from "./watches.repository.ts";

export type { ClubSourceRow, ItemRow, SourceRow, WatchRow } from "./watches.repository.ts";

type Names = { sv?: string; en?: string; nb?: string };

/** A source's name: the catalogue's, else the feed's own title, else its host. */
export function sourceNames(source: {
  name: Names | null;
  title: string | null;
  url: string;
}): Names {
  if (source.name) return source.name;
  const text = source.title ?? hostOf(source.url);
  return { sv: text, en: text, nb: text };
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

/**
 * Text from a feed placed in the club's Markdown: a feed's "[text](url)"
 * must not become a link it did not show (only the item's own link is one).
 */
export const inertMarkdown = (text: string): string =>
  text.replace(/\]\(/g, "] (").replace(/\r?\n/g, " ");

const linkText = (text: string) => text.replace(/[[\]]/g, "").trim();
const linkTarget = (url: string) => url.replace(/\(/g, "%28").replace(/\)/g, "%29");

/** The announcement draft of a forwarded item: its title, summary and a link to the source. */
export function forwardedText(
  item: { title: string; summary: string | null; link: string | null },
  sourceName: string,
  locale: "sv" | "en" | "nb",
): { title: string; body: string } {
  const title = item.title.length > 150 ? `${item.title.slice(0, 149).trimEnd()}…` : item.title;
  const parts: string[] = [];
  if (item.summary) parts.push(inertMarkdown(item.summary));
  const href = item.link ? safeHref(item.link) : null;
  if (href) {
    const text = linkText(format(locale, "watches.forward.readMore", { source: sourceName }));
    parts.push(`[${text}](${linkTarget(href)})`);
  } else if (item.link) {
    parts.push(item.link);
  }
  return { title, body: parts.join("\n\n") || inertMarkdown(item.title) };
}

/**
 * An item's texts for an automation's variables (P3.19 trigger watch.item),
 * in the club's language, inert as Markdown; null when the club no longer
 * follows the source or the item is gone. Runs in the caller's transaction.
 */
export async function watchItemVars(
  tx: Tx,
  clubId: string,
  itemId: string,
): Promise<{ itemTitle: string; itemSummary: string; itemLink: string; source: string } | null> {
  const item = await repo.clubItem(tx, clubId, itemId);
  if (!item) return null;
  const locale = localeOf(item.clubLocale) ?? "sv";
  const names = sourceNames({
    name: item.sourceName,
    title: item.sourceTitle,
    url: item.sourceUrl,
  });
  const link = item.link ? (safeHref(item.link) ?? item.link) : "";
  return {
    itemTitle: inertMarkdown(item.title),
    itemSummary: item.summary ? inertMarkdown(item.summary) : "",
    itemLink: link,
    source: inertMarkdown(names[locale] ?? names.sv ?? ""),
  };
}

export class WatchesService {
  private readonly db: Database;
  private readonly announcements: Pick<AnnouncementsService, "createInTx">;

  constructor(db: Database, deps: { announcements: Pick<AnnouncementsService, "createInTx"> }) {
    this.db = db;
    this.announcements = deps.announcements;
  }

  // --- The club's sources and watches -----------------------------------------------

  /** The catalogue of the club's country with the club's watches, and the club's other sources. */
  sources(context: TenantContext): Promise<repo.ClubSourceRow[]> {
    return this.db.withTenant(context, (tx) => repo.clubSources(tx, context.clubId));
  }

  watches(context: TenantContext): Promise<repo.WatchRow[]> {
    return this.db.withTenant(context, (tx) => repo.watches(tx, context.clubId));
  }

  /**
   * Follows a source of the catalogue (or one the club may read), or a feed
   * by its URL (a URL already known is shared; the first fetch is the job's).
   */
  follow(
    context: TenantContext,
    input: { sourceId?: string | undefined; url?: string | undefined; keywords: string[] },
  ): Promise<repo.WatchRow> {
    const by = actorPersonId(context);
    let url: string | null = null;
    if (input.url !== undefined) {
      if (watchFeedUrlProblem(input.url.trim())) throw new DomainError("watch_url_invalid");
      url = normaliseWatchFeedUrl(input.url);
      if (watchFeedUrlProblem(url)) throw new DomainError("watch_url_invalid");
    }
    return this.db.withTenant(context, async (tx) => {
      if ((await repo.watchCount(tx, context.clubId)) >= WATCH_LIMITS.subscriptions) {
        throw new DomainError("watch_limit");
      }
      // A source by ID must be visible to the club (the catalogue, its own);
      // a feed URL another club added becomes visible once followed.
      const sourceId = url ? await repo.feedSource(tx, url) : input.sourceId!;
      const usable = async () => {
        const source = await repo.findSource(tx, sourceId);
        if (!source) throw new DomainError("not_found");
        if (source.status === "disabled") throw new DomainError("watch_source_unavailable");
      };
      if (!url) await usable();
      const id = await repo.insertWatch(tx, {
        clubId: context.clubId,
        sourceId,
        keywords: input.keywords,
        by,
      });
      if (!id) throw new DomainError("watch_exists");
      if (url) await usable();
      await audit.record(tx, { action: "watch.subscribed", resourceType: "watch", resourceId: id });
      return (await repo.findWatch(tx, context.clubId, id))!;
    });
  }

  /** The watch's keywords. */
  change(context: TenantContext, watchId: string, keywords: string[]): Promise<repo.WatchRow> {
    return this.db.withTenant(context, async (tx) => {
      const watch = await repo.findWatch(tx, context.clubId, watchId, true);
      if (!watch) throw new DomainError("not_found");
      await repo.updateWatch(tx, watchId, keywords);
      await audit.record(tx, {
        action: "watch.changed",
        resourceType: "watch",
        resourceId: watchId,
        changedFields: ["keywords"],
      });
      return (await repo.findWatch(tx, context.clubId, watchId))!;
    });
  }

  /** Stops following; the club's read and handled marks stay with the items. */
  unfollow(context: TenantContext, watchId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const watch = await repo.findWatch(tx, context.clubId, watchId, true);
      if (!watch) throw new DomainError("not_found");
      await repo.deleteWatch(tx, watchId);
      await audit.record(tx, {
        action: "watch.unsubscribed",
        resourceType: "watch",
        resourceId: watchId,
      });
    });
  }

  // --- The inbox --------------------------------------------------------------------

  /** Matching items of the followed sources, newest first (keyset: the last item's ID). */
  items(
    context: TenantContext,
    query: {
      cursor?: string | undefined;
      limit: number;
      source?: string | undefined;
      state: WatchItemState;
    },
  ): Promise<{ rows: repo.ItemRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      let after: { sortAt: string; id: string } | null = null;
      if (query.cursor) {
        const sortAt = await repo.itemPosition(tx, query.cursor);
        if (!sortAt) throw new DomainError("invalid_cursor");
        after = { sortAt, id: query.cursor };
      }
      const rows = await repo.inbox(tx, {
        clubId: context.clubId,
        sourceId: query.source ?? null,
        state: query.state,
        after,
        limit: query.limit + 1,
      });
      const page = rows.slice(0, query.limit);
      return {
        rows: page,
        nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  unreadCount(context: TenantContext): Promise<number> {
    return this.db.withTenant(context, (tx) =>
      repo.unreadCount(tx, context.clubId, WATCH_LIMITS.unreadCount),
    );
  }

  /** Marks an item read, or handled (and read), in the club. Repeating it changes nothing. */
  mark(context: TenantContext, itemId: string, handled: boolean): Promise<void> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const item = await repo.clubItem(tx, context.clubId, itemId);
      if (!item) throw new DomainError("not_found");
      await repo.markItem(tx, { clubId: context.clubId, itemId, by, handled });
    });
  }

  /**
   * "Skicka vidare": the club's announcement draft with the item's title,
   * summary and a link to the source, to the chosen audience (the club by
   * default); the item is marked handled with the draft. The caller may
   * send the club's announcements (checked by the controller).
   */
  forward(
    context: TenantContext,
    itemId: string,
    input: { audience?: AnnouncementAudienceInput | undefined },
  ): Promise<string> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const item = await repo.clubItem(tx, context.clubId, itemId);
      if (!item) throw new DomainError("not_found");
      const locale = localeOf(item.clubLocale) ?? "sv";
      const names = sourceNames({
        name: item.sourceName,
        title: item.sourceTitle,
        url: item.sourceUrl,
      });
      const { title, body } = forwardedText(item, names[locale] ?? names.sv ?? "", locale);
      const announcementId = await this.announcements.createInTx(
        tx,
        context,
        { groupId: null },
        {
          title,
          body,
          ...(input.audience ? { audience: input.audience } : {}),
          channels: ["board", "push"],
          important: false,
          send: false,
        },
      );
      await repo.markItem(tx, {
        clubId: context.clubId,
        itemId,
        by,
        handled: true,
        announcementId,
      });
      await audit.record(tx, {
        action: "watch.item.forwarded",
        resourceType: "watch_item",
        resourceId: itemId,
      });
      return announcementId;
    });
  }

  // --- Operators --------------------------------------------------------------------

  /** Every source with its health and number of followers (keyset by ID). */
  opsSources(
    operator: ActorContext,
    query: { cursor?: string | undefined; limit: number; status?: WatchSourceStatus | undefined },
  ): Promise<{ rows: repo.SourceRow[]; nextCursor: string | null }> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await repo.allSources(tx, {
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
        status: query.status ?? null,
      });
      const page = rows.slice(0, query.limit);
      return {
        rows: page,
        nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** Adds a feed to the catalogue (a club's source with the URL joins it). */
  addCatalogueFeed(
    operator: ActorContext,
    input: { url: string; country: string | null; name: { sv: string; en: string; nb: string } },
  ): Promise<string> {
    if (watchFeedUrlProblem(input.url.trim())) throw new DomainError("watch_url_invalid");
    const url = normaliseWatchFeedUrl(input.url);
    return this.db.withActor(operator, async (tx) => {
      const existing = await repo.findCatalogueMatch(tx, { key: "", url, plugin: null });
      let id: string;
      if (existing) {
        id = existing.id;
        await repo.updateCatalogueSource(tx, id, {
          key: null,
          url,
          country: input.country,
          name: input.name,
        });
      } else {
        id = await repo.insertCatalogueSource(tx, {
          key: null,
          kind: "feed",
          url,
          plugin: null,
          country: input.country,
          name: input.name,
        });
      }
      await audit.record(tx, {
        action: "watch_source.added",
        resourceType: "watch_source",
        resourceId: id,
      });
      return id;
    });
  }

  /** Disables a source (never fetched, hidden from the catalogue) or enables it again. */
  setEnabled(operator: ActorContext, sourceId: string, enabled: boolean): Promise<repo.SourceRow> {
    return this.db.withActor(operator, async (tx) => {
      const source = await repo.findSource(tx, sourceId, true);
      if (!source) throw new DomainError("not_found");
      if ((source.status !== "disabled") !== enabled) {
        await repo.setSourceEnabled(tx, sourceId, enabled);
        await audit.record(tx, {
          action: enabled ? "watch_source.enabled" : "watch_source.disabled",
          resourceType: "watch_source",
          resourceId: sourceId,
        });
      }
      return (await repo.findSource(tx, sourceId))!;
    });
  }
}
