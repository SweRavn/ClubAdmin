// SPDX-License-Identifier: AGPL-3.0-only
// Makes the public answers (P3.11, ADR 0077) from what the database gives.
// The same code answers a visitor and the preview: only the transaction
// differs (none's club against the club's own). People pass through
// PublicPersonPresenter and nowhere else.

import type { Tx } from "@laganda/db";
import { format, localeOf } from "@laganda/i18n";
import {
  isIndexable,
  publicBlocks,
  type PublicContact,
  type PublicContactList,
  type PublicEvent,
  type PublicEventList,
  type PublicGroup,
  type PublicGroupList,
  type PublicGroupSummary,
  type PublicPost,
  type PublicPostList,
  type PublicPostSummary,
  type PublicSite,
  type PublicSiteBlock,
  type PublicSquad,
  themeColours,
  withNames,
} from "@laganda/shared";

import type { PublicContentScope } from "../../platform/domain/public-content.ts";
import type { PublicPersonPresenter } from "../authorization/index.ts";
import type { PublicEventRow } from "../events/index.ts";
import type { PublicGroupRow } from "../groups/index.ts";
import {
  postOf,
  type PublicContactRow,
  type PublicContentName,
  type PublicPostSummaryRow,
  type PublicSiteRow,
  readContent,
} from "./public-content.ts";

/** How much a page shows; the lists of the home page are shorter. */
export const HOME_ITEMS = 5;
export const TEAM_RESULTS = 20;
export const TEAM_UPCOMING = 20;
export const TEAM_EVENTS = 10;
export const TEAM_POSTS = 5;

const iso = (value: string | null | undefined) => (value ? new Date(value).toISOString() : null);

const groupOf = (g: PublicGroupRow): PublicGroupSummary => ({
  slug: g.slug,
  name: g.name,
  kind: g.kind,
  section: g.section,
  sport: g.sport,
  birthYearFrom: g.birthYearFrom,
  birthYearTo: g.birthYearTo,
  genderCategory: g.genderCategory,
  level: g.level,
  places: g.places,
});

const eventOf = (e: PublicEventRow): PublicEvent => ({
  id: e.id,
  title: e.title,
  on: e.on,
  startsAt: iso(e.startsAt),
  endsAt: iso(e.endsAt),
  place: e.place ?? null,
  description: e.description ?? null,
  priceText: e.priceText ?? null,
  signUpUntil: iso(e.signUpUntil),
});

const postOfRow = (p: PublicPostSummaryRow): PublicPostSummary => ({
  ...p,
  publishedAt: new Date(p.publishedAt).toISOString(),
});

export class PublicReader {
  private readonly people: PublicPersonPresenter;

  constructor(people: PublicPersonPresenter) {
    this.people = people;
  }

  private contactOf(c: PublicContactRow): PublicContact {
    return {
      label: c.label,
      role: c.label === null ? { key: c.roleKey, names: c.roleNames } : null,
      people: this.people.present(c.people),
      email: c.email,
      phone: c.phone,
    };
  }

  async site(tx: Tx, site: PublicSiteRow): Promise<PublicSite> {
    const scope: PublicContentScope = { clubId: site.clubId, groupSlug: null, limit: HOME_ITEMS };
    const shown = publicBlocks(site.blocks).filter((b) => b.shown);
    const keys = new Set(shown.map((b) => b.key));
    const wanted: Partial<Record<PublicContentName, PublicContentScope>> = {
      ...(keys.has("groups") ? { groups: scope } : {}),
      ...(keys.has("events") ? { events: scope } : {}),
      ...(keys.has("documents") ? { documents: scope } : {}),
      ...(keys.has("contacts") ? { contacts: scope } : {}),
      ...(keys.has("news") ? { posts: scope } : {}),
    };
    const content = await readContent(
      tx,
      wanted as Record<
        "groups" | "events" | "documents" | "contacts" | "posts",
        PublicContentScope
      >,
    ).then((c) => ({
      groups: (c.groups ?? []).map(groupOf),
      events: (c.events ?? []).map(eventOf),
      documents: (c.documents ?? []).map((d) => ({ ...d, publishedAt: iso(d.publishedAt) })),
      contacts: (c.contacts ?? []).map((k) => this.contactOf(k)),
      posts: (c.posts ?? []).map(postOfRow),
    }));
    const blocks = shown.flatMap((b): PublicSiteBlock[] => {
      switch (b.key) {
        case "about":
          return site.about ? [{ key: "about", text: site.about }] : [];
        case "groups":
          return content.groups.length > 0 ? [{ key: "groups", groups: content.groups }] : [];
        case "open_places": {
          const groups = content.groups.filter((g) => g.places !== null);
          return groups.length > 0 ? [{ key: "open_places", groups }] : [];
        }
        case "events":
          return content.events.length > 0 ? [{ key: "events", events: content.events }] : [];
        case "documents":
          return content.documents.length > 0
            ? [{ key: "documents", documents: content.documents }]
            : [];
        case "contacts":
          return content.contacts.length > 0
            ? [{ key: "contacts", contacts: content.contacts }]
            : [];
        case "news":
          return content.posts.length > 0 ? [{ key: "news", posts: content.posts }] : [];
      }
    });
    const { adjusted: _adjusted, ...colours } = themeColours(site.primaryColour, site.accentColour);
    return {
      name: site.name,
      shortName: site.shortName,
      slug: site.slug,
      locale: site.locale,
      timeZone: site.timeZone,
      theme: site.theme,
      colours,
      logo: site.logo,
      indexed: isIndexable({ kind: "home", siteIndexed: site.indexed }),
      joinPath: `/clubs/find/${site.clubId}`,
      pages: [
        ...(content.groups.length > 0 ? (["teams"] as const) : []),
        ...(content.posts.length > 0 ? (["news"] as const) : []),
        ...(content.events.length > 0 ? (["events"] as const) : []),
        ...(content.documents.length > 0 ? (["documents"] as const) : []),
        ...(content.contacts.length > 0 ? (["contact"] as const) : []),
      ],
      blocks,
    };
  }

  async groups(tx: Tx, site: PublicSiteRow): Promise<PublicGroupList> {
    const { groups } = await readContent(tx, {
      groups: { clubId: site.clubId, groupSlug: null, limit: 300 },
    });
    return { items: groups.map(groupOf) };
  }

  /** A team's page; null when there is none, or it is hidden. */
  async group(tx: Tx, site: PublicSiteRow, slug: string): Promise<PublicGroup | null> {
    const scope = (limit: number) => ({ clubId: site.clubId, groupSlug: slug, limit });
    const c = await readContent(tx, {
      groups: scope(1),
      leaders: scope(50),
      results: scope(TEAM_RESULTS),
      upcoming: scope(TEAM_UPCOMING),
      trainingTimes: scope(50),
      events: scope(TEAM_EVENTS),
      contacts: scope(50),
      posts: scope(TEAM_POSTS),
    });
    const [group] = c.groups;
    if (!group) return null;
    return {
      ...groupOf(group),
      introduction: group.introduction,
      indexed: isIndexable({
        kind: "team",
        siteIndexed: site.indexed,
        childrens: group.childrens,
      }),
      hasSquad: group.items.includes("squad"),
      leaders:
        c.leaders?.map((l) => ({
          role: { key: l.roleKey, names: l.roleNames },
          people: this.people.present(l.people),
        })) ?? null,
      results:
        c.results?.map(({ result, ...r }) => ({
          ...r,
          score: { own: result.own, opponent: result.opponent },
          sets: result.sets,
        })) ?? null,
      upcoming:
        c.upcoming?.map((u) => ({
          on: u.on,
          opponent: u.opponent,
          startsAt: iso(u.startsAt),
          homeAway: u.homeAway ?? null,
          competition: u.competition ?? null,
          place: u.place ?? null,
        })) ?? null,
      trainingTimes: c.trainingTimes,
      events: c.events.map(eventOf),
      contacts: c.contacts.map((k) => this.contactOf(k)),
      posts: c.posts.map(postOfRow),
    };
  }

  /** The club's news: its own and its teams' posts, newest first. */
  async posts(
    tx: Tx,
    site: PublicSiteRow,
    page: { cursor: string | null; limit: number },
  ): Promise<PublicPostList> {
    const { posts } = await readContent(tx, {
      posts: {
        clubId: site.clubId,
        groupSlug: null,
        cursor: page.cursor,
        limit: page.limit + 1,
      },
    });
    const items = posts.slice(0, page.limit).map(postOfRow);
    return { items, nextCursor: posts.length > page.limit ? items.at(-1)!.id : null };
  }

  async post(tx: Tx, site: PublicSiteRow, slug: string): Promise<PublicPost | null> {
    const post = await postOf(tx, site.clubId, slug);
    if (!post) return null;
    const { result, ...match } = post.match ?? { result: null };
    // Somebody who may not be named (any more), in the club's language.
    const someone = format(localeOf(site.locale) ?? "sv", "publicSite.post.someone");
    return {
      slug: post.slug,
      kind: post.kind,
      title: post.title,
      body: withNames(
        post.body,
        post.people.map((p) => (p === null ? null : this.people.name(p))),
        someone,
      ),
      publishedAt: new Date(post.publishedAt).toISOString(),
      group: post.group,
      author: post.author ? this.people.name(post.author) : null,
      pictures: post.pictures,
      match: post.match && {
        ...(match as Omit<NonNullable<typeof post.match>, "result">),
        score: result && { own: result.own, opponent: result.opponent },
        sets: result?.sets ?? null,
      },
      indexed: isIndexable({
        kind: "post",
        siteIndexed: site.indexed,
        childrens: post.childrens,
        showsChild: post.showsChild,
      }),
    };
  }

  async squad(tx: Tx, site: PublicSiteRow, slug: string): Promise<PublicSquad | null> {
    const scope = { clubId: site.clubId, groupSlug: slug, limit: 1 };
    const { groups, squad } = await readContent(tx, { groups: scope, squad: scope });
    const [group] = groups;
    if (!group || !squad) return null;
    return {
      group: { slug: group.slug, name: group.name },
      indexed: isIndexable({
        kind: "squad",
        siteIndexed: site.indexed,
        childrens: group.childrens,
      }),
      players: squad.flatMap(({ jerseyNumber, person }) => {
        const name = this.people.name(person);
        return name ? [{ jerseyNumber, name }] : [];
      }),
    };
  }

  async events(
    tx: Tx,
    site: PublicSiteRow,
    page: { cursor: string | null; limit: number },
  ): Promise<PublicEventList> {
    const { events } = await readContent(tx, {
      events: {
        clubId: site.clubId,
        groupSlug: null,
        cursor: page.cursor,
        limit: page.limit + 1,
      },
    });
    const items = events.slice(0, page.limit).map(eventOf);
    return { items, nextCursor: events.length > page.limit ? items.at(-1)!.id : null };
  }

  async contacts(tx: Tx, site: PublicSiteRow): Promise<PublicContactList> {
    const { contacts } = await readContent(tx, {
      contacts: { clubId: site.clubId, groupSlug: null, limit: 50 },
    });
    return { items: contacts.map((c) => this.contactOf(c)) };
  }
}
