// SPDX-License-Identifier: AGPL-3.0-only
// The parts of a club's public page (P3.11, ADR 0077): the frame (header,
// menu, footer) in the club's theme, and the home page's blocks. Server
// components without a script of ours. The settings show the same home page
// as its preview, so nothing here reads the request.

import { enumKey, type Messages } from "@laganda/i18n";
import type {
  PublicContact,
  PublicEvent,
  PublicGroup,
  PublicGroupSummary,
  PublicSite,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import type { PublicLinks } from "../server/public-path.ts";
import { themeClass, themeHref } from "../server/public-theme.ts";
import { HostingNotice } from "./hosting-notice.tsx";
import { Markdown } from "./markdown.tsx";
import { PublicPostCards } from "./public-posts.tsx";
import { roleName } from "./roles.ts";

const PAGES = ["news", "teams", "events", "documents", "contact"] as const;

/** How the three themes differ: the header, the headings and the shapes; never the content. */
const LOOK = {
  clear: {
    header: "border-t-4 border-t-[var(--pp-line)] border-b border-b-border bg-bg",
    row: "items-center gap-4",
    name: "text-2xl font-bold sm:text-3xl",
    heading: "text-xl font-semibold",
    card: "rounded-lg border border-border bg-raised p-4",
    width: "max-w-5xl",
  },
  bold: {
    header:
      "border-b-8 border-b-[var(--pp-line)] bg-[var(--pp-primary)] py-6 text-[var(--pp-on-primary)] sm:py-10",
    row: "items-center gap-6",
    name: "text-3xl font-black tracking-tight sm:text-5xl",
    heading:
      "inline-block border-b-4 border-b-[var(--pp-line)] pb-1 text-2xl font-extrabold tracking-tight",
    card: "border-l-4 border-l-[var(--pp-line)] bg-surface p-4",
    width: "max-w-5xl",
  },
  classic: {
    header: "border-b-4 border-double border-b-[var(--pp-line)] bg-bg",
    row: "flex-col items-center gap-3 text-center",
    name: "font-serif text-3xl font-semibold sm:text-4xl",
    heading: "border-b border-b-border pb-1 font-serif text-xl font-semibold",
    card: "border border-border bg-bg p-4",
    width: "max-w-3xl",
  },
} as const;

export const lookOf = (site: Pick<PublicSite, "theme">) => LOOK[site.theme];

export function PublicHeading({ site, id, children }: Titled & { id?: string }) {
  return (
    <h2 id={id} className={`${lookOf(site).heading} text-accent`}>
      {children}
    </h2>
  );
}
interface Titled {
  site: Pick<PublicSite, "theme">;
  children: ReactNode;
}

export function PublicPageTitle({ site, children }: Titled) {
  return (
    <h1
      className={`text-3xl font-bold break-words ${site.theme === "classic" ? "font-serif" : ""}`}
    >
      {children}
    </h1>
  );
}

/** The frame of every public page. `preview`: inside the settings, so nothing in it is a landmark. */
export async function PublicFrame({
  site,
  links,
  logoUrl,
  preview = false,
  children,
}: {
  site: PublicSite;
  links: PublicLinks;
  /** The logo elsewhere than at the page's own address (the preview). */
  logoUrl?: string | null;
  preview?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations();
  const look = lookOf(site);
  const media = (size: number) => links(`media/${site.logo?.id}/${size}`);
  const Header = preview ? "div" : "header";
  const Main = preview ? "div" : "main";
  const Footer = preview ? "div" : "footer";
  return (
    <div
      className={`${themeClass(site.colours)} flex flex-1 flex-col bg-bg text-fg`}
      data-testid="public-site"
      data-look={site.theme}
    >
      <link rel="stylesheet" href={themeHref(site.colours)} />
      <Header className={look.header}>
        <div className={`mx-auto flex w-full px-4 py-4 ${look.width} ${look.row}`}>
          {site.logo ? (
            // The club's name stands beside it.
            <img
              src={logoUrl ?? media(512)}
              {...(logoUrl ? {} : { srcSet: `${media(128)} 128w, ${media(512)} 512w` })}
              sizes="6rem"
              alt=""
              width={site.logo.width}
              height={site.logo.height}
              className="h-auto max-h-24 w-auto max-w-24 shrink-0"
            />
          ) : null}
          <a
            href={links()}
            className={`min-w-0 break-words ${look.name}`}
            data-testid="public-club-name"
          >
            {site.name}
          </a>
        </div>
        {site.pages.length > 0 ? (
          <nav
            aria-label={t("publicSite.menu")}
            className={`mx-auto w-full px-4 pb-3 print:hidden ${look.width}`}
          >
            <ul
              className={`flex flex-wrap gap-x-5 gap-y-2 ${site.theme === "classic" ? "justify-center" : ""}`}
            >
              <li>
                <a href={links()} className="inline-block py-1 underline-offset-4 hover:underline">
                  {t("publicSite.pages.home")}
                </a>
              </li>
              {PAGES.filter((p) => site.pages.includes(p)).map((p) => (
                <li key={p}>
                  <a
                    href={links(p)}
                    className="inline-block py-1 underline-offset-4 hover:underline"
                    data-testid={`public-nav-${p}`}
                  >
                    {t(`publicSite.pages.${p}`)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </Header>
      <Main
        {...(preview ? {} : { id: "main" })}
        className={`mx-auto w-full flex-1 space-y-8 px-4 py-8 ${look.width}`}
      >
        {children}
      </Main>
      <Footer className="border-t border-border bg-surface">
        <div
          className={`mx-auto flex w-full flex-wrap gap-x-5 gap-y-2 px-4 py-4 text-sm ${look.width}`}
        >
          <a href={links("privacy")} className="text-accent underline">
            {t("publicSite.pages.privacy")}
          </a>
          {site.pages.includes("news") ? (
            <a
              href={links("report")}
              rel="nofollow"
              className="text-accent underline print:hidden"
              data-testid="public-report"
            >
              {t("publicSite.report.link")}
            </a>
          ) : null}
          <a
            href={site.joinPath}
            rel="nofollow"
            className="text-accent underline print:hidden"
            data-testid="public-login"
          >
            {t("publicSite.login")}
          </a>
          <span className="text-muted">{t("publicSite.madeWith")}</span>
          <a href="/api/v1/meta/source" rel="nofollow noopener" className="text-accent underline">
            {t("footer.source")}
          </a>
          {/* Who runs the installation, as at the bottom of every other page. */}
          {preview ? null : (
            <div className="basis-full">
              <HostingNotice />
            </div>
          )}
        </div>
      </Footer>
    </div>
  );
}

// --- Dates --------------------------------------------------------------------------

const day = (on: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "long",
  }).format(new Date(`${on}T12:00:00Z`));
const clock = (at: string, locale: string, timeZone: string) =>
  formatDateTime(at, { locale, timeZone, timeStyle: "short" });

// --- Groups -------------------------------------------------------------------------

/** "Lag · födda 2017 · Flickor"; the sport is in the section's name, where a club has several. */
export async function groupFacts(g: PublicGroupSummary): Promise<string> {
  const t = await getTranslations();
  const years =
    g.birthYearFrom !== null
      ? g.birthYearTo !== null && g.birthYearTo !== g.birthYearFrom
        ? `${g.birthYearFrom}–${g.birthYearTo}`
        : String(g.birthYearFrom)
      : null;
  return [
    t(enumKey("kinds", g.kind)),
    years ? t("publicSite.born", { years }) : null,
    g.genderCategory ? t(enumKey("groupForm.genderCategories", g.genderCategory)) : null,
    g.level,
  ]
    .filter(Boolean)
    .join(" · ");
}

export async function PublicGroupCards({
  site,
  groups,
  links,
  places = false,
}: {
  site: PublicSite;
  groups: readonly PublicGroupSummary[];
  links: PublicLinks;
  /** Say whether there is room. */
  places?: boolean;
}) {
  const t = await getTranslations();
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {await Promise.all(
        groups.map(async (g) => (
          <li key={g.slug} className={lookOf(site).card} data-testid="public-group">
            <a
              href={links(`teams/${g.slug}`)}
              className="text-lg font-semibold break-words text-accent underline"
            >
              {g.name}
            </a>
            <p className="text-sm text-muted">
              {[g.section, await groupFacts(g)].filter(Boolean).join(" · ")}
            </p>
            {places && g.places ? (
              <p className="mt-1 text-sm font-medium">{t(`publicSite.places.${g.places}`)}</p>
            ) : null}
          </li>
        )),
      )}
    </ul>
  );
}

// --- Events -------------------------------------------------------------------------

export async function PublicEvents({
  site,
  events,
}: {
  site: PublicSite;
  events: readonly PublicEvent[];
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (
    <ul className="space-y-3">
      {events.map((e) => (
        <li key={e.id} className={`space-y-1 ${lookOf(site).card}`} data-testid="public-event">
          <h3 className="text-lg font-semibold break-words">{e.title}</h3>
          <p className="text-sm text-muted">
            <time dateTime={e.on}>{day(e.on, locale)}</time>
            {e.startsAt ? `, ${clock(e.startsAt, locale, site.timeZone)}` : ""}
            {e.place ? ` · ${e.place}` : ""}
            {e.priceText ? ` · ${e.priceText}` : ""}
          </p>
          {e.description ? (
            <p className="max-w-prose break-words whitespace-pre-line">{e.description}</p>
          ) : null}
          {e.signUpUntil ? (
            <p>
              <a href={`/events/${e.id}`} rel="nofollow" className="text-accent underline">
                {t("publicSite.signUp", {
                  until: formatDateTime(e.signUpUntil, {
                    locale,
                    timeZone: site.timeZone,
                    dateStyle: "medium",
                  }),
                })}
              </a>
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// --- Contacts -----------------------------------------------------------------------

export async function PublicContacts({
  site,
  contacts,
  scope,
}: {
  site: PublicSite;
  contacts: readonly PublicContact[];
  /** Whose roles these are, for the built-in names. */
  scope: "club" | "group";
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {contacts.map((c, i) => (
        <li key={i} className={`space-y-1 ${lookOf(site).card}`} data-testid="public-contact">
          <h3 className="font-semibold break-words">
            {c.label ??
              (c.role
                ? roleName(t, locale, { scope, templateKey: c.role.key, names: c.role.names })
                : "")}
          </h3>
          {c.people.map((p) => (
            <p key={p.name}>{p.name}</p>
          ))}
          {c.email ? (
            <p>
              <a href={`mailto:${c.email}`} className="break-all text-accent underline">
                {c.email}
              </a>
            </p>
          ) : null}
          {c.phone ? (
            <p>
              <a href={`tel:${c.phone.replace(/[^+0-9]/g, "")}`} className="text-accent underline">
                {c.phone}
              </a>
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// --- A team's page ------------------------------------------------------------------

/** The headings of a team's page and what stands under them, in order; nothing empty. */
export async function PublicGroupParts({
  site,
  group,
  links,
}: {
  site: PublicSite;
  group: PublicGroup;
  links: PublicLinks;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const homeAway = (value: PublicGroupMatch["homeAway"]) =>
    value ? ` (${t(enumKey("homeAway", value))})` : "";
  const part = (key: keyof Messages["publicSite"]["parts"], body: ReactNode) => (
    <section aria-labelledby={`part-${key}`} className="space-y-3" data-testid={`public-${key}`}>
      <PublicHeading site={site} id={`part-${key}`}>
        {t(`publicSite.parts.${key}`)}
      </PublicHeading>
      {body}
    </section>
  );
  return (
    <>
      {group.introduction ? (
        <p className="max-w-prose whitespace-pre-line">{group.introduction}</p>
      ) : null}
      {group.places ? (
        <p>
          {t(`publicSite.places.${group.places}`)} ·{" "}
          <a href={site.joinPath} rel="nofollow" className="text-accent underline">
            {t("publicSite.join")}
          </a>
        </p>
      ) : null}
      {group.hasSquad ? (
        <p>
          <a
            href={links(`teams/${group.slug}/squad`)}
            className="text-accent underline"
            data-testid="public-squad-link"
          >
            {t("publicSite.toSquad")}
          </a>
        </p>
      ) : null}
      {group.posts.length > 0
        ? part(
            "posts",
            <PublicPostCards
              posts={group.posts}
              links={links}
              site={site}
              card={lookOf(site).card}
            />,
          )
        : null}
      {group.leaders?.some((l) => l.people.length > 0)
        ? part(
            "leaders",
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {group.leaders
                .filter((l) => l.people.length > 0)
                .map((l, i) => (
                  <div key={i} className="contents">
                    <dt className="text-muted">
                      {roleName(t, locale, {
                        scope: "group",
                        templateKey: l.role.key,
                        names: l.role.names,
                      })}
                    </dt>
                    <dd>{l.people.map((p) => p.name).join(", ")}</dd>
                  </div>
                ))}
            </dl>,
          )
        : null}
      {group.results?.length
        ? part(
            "results",
            <ul className="divide-y divide-border">
              {group.results.map((r, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2">
                  <time dateTime={r.on} className="text-sm text-muted">
                    {day(r.on, locale)}
                  </time>
                  <span className="min-w-0 break-words">
                    {r.opponent ?? t("publicSite.match")}
                    {homeAway(r.homeAway)}
                  </span>
                  <strong className="ml-auto tabular-nums">
                    {r.sets
                      ? `${r.sets.own}–${r.sets.opponent}`
                      : `${r.score.own}–${r.score.opponent}`}
                  </strong>
                </li>
              ))}
            </ul>,
          )
        : null}
      {group.upcoming?.length
        ? part(
            "upcoming",
            <ul className="divide-y divide-border">
              {group.upcoming.map((u, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2">
                  <time dateTime={u.startsAt ?? u.on} className="text-sm text-muted">
                    {day(u.on, locale)}
                    {u.startsAt ? `, ${clock(u.startsAt, locale, site.timeZone)}` : ""}
                  </time>
                  <span className="min-w-0 break-words">
                    {u.opponent ?? t("publicSite.match")}
                    {homeAway(u.homeAway)}
                  </span>
                  {u.place ? <span className="text-sm text-muted">{u.place}</span> : null}
                </li>
              ))}
            </ul>,
          )
        : null}
      {group.trainingTimes?.length
        ? part(
            "trainingTimes",
            <ul className="space-y-1">
              {group.trainingTimes.map((s, i) => (
                <li key={i}>
                  {/* 1 January 2024 was a Monday. */}
                  {new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long" }).format(
                    new Date(`2024-01-0${s.weekday}T12:00:00Z`),
                  )}{" "}
                  {s.from}–{s.to}
                  {s.place ? <span className="text-muted"> · {s.place}</span> : null}
                </li>
              ))}
            </ul>,
          )
        : null}
      {group.events.length > 0
        ? part("events", <PublicEvents site={site} events={group.events} />)
        : null}
      {group.contacts.length > 0
        ? part("contacts", <PublicContacts site={site} contacts={group.contacts} scope="group" />)
        : null}
    </>
  );
}
type PublicGroupMatch = NonNullable<PublicGroup["results"]>[number];

// --- The home page ------------------------------------------------------------------

type BlockKey = PublicSite["blocks"][number]["key"];
/** What this web can show. A kind the API has got since is left out (ADR 0029). */
const BLOCKS: Record<BlockKey, true> = {
  about: true,
  news: true,
  groups: true,
  open_places: true,
  events: true,
  documents: true,
  contacts: true,
};
export const shownBlocks = (blocks: PublicSite["blocks"]): PublicSite["blocks"] =>
  blocks.filter((block) => Object.hasOwn(BLOCKS, block.key));

/** The home page's blocks in the club's order. */
export async function PublicHome({ site, links }: { site: PublicSite; links: PublicLinks }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const more = (page: string) => (
    <p>
      <a href={links(page)} className="text-accent underline">
        {t("publicSite.seeAll")}
      </a>
    </p>
  );
  return (
    <>
      <h1 className="sr-only">{site.name}</h1>
      {shownBlocks(site.blocks).map((block) => {
        if (block.key === "about") {
          return (
            <div key="about" className="max-w-prose text-lg" data-testid="public-about">
              <Markdown source={block.text} />
            </div>
          );
        }
        return (
          <section
            key={block.key}
            aria-labelledby={`block-${block.key}`}
            className="space-y-3"
            data-testid={`public-block-${block.key}`}
          >
            <PublicHeading site={site} id={`block-${block.key}`}>
              {t(`publicSite.blocks.${block.key}`)}
            </PublicHeading>
            {block.key === "news" ? (
              <>
                <PublicPostCards
                  posts={block.posts}
                  links={links}
                  site={site}
                  card={lookOf(site).card}
                />
                {more("news")}
              </>
            ) : block.key === "groups" ? (
              <PublicGroupCards site={site} groups={block.groups} links={links} />
            ) : block.key === "open_places" ? (
              <>
                <PublicGroupCards site={site} groups={block.groups} links={links} places />
                <p>
                  <a
                    href={site.joinPath}
                    rel="nofollow"
                    className="inline-block rounded-md bg-[var(--pp-line)] px-4 py-2 text-[var(--pp-on-line)] print:hidden"
                    data-testid="public-join"
                  >
                    {t("publicSite.join")}
                  </a>
                </p>
              </>
            ) : block.key === "events" ? (
              <>
                <PublicEvents site={site} events={block.events} />
                {more("events")}
              </>
            ) : block.key === "documents" ? (
              <>
                <ul className="space-y-1">
                  {block.documents.map((d) => (
                    <li key={d.id}>
                      <a href={links(`documents/${d.id}`)} className="text-accent underline">
                        {d.name}
                      </a>
                      {d.publishedAt ? (
                        <span className="text-sm text-muted">
                          {" · "}
                          {formatDateTime(d.publishedAt, {
                            locale,
                            timeZone: site.timeZone,
                            dateStyle: "medium",
                          })}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {more("documents")}
              </>
            ) : (
              <PublicContacts site={site} contacts={block.contacts} scope="club" />
            )}
          </section>
        );
      })}
      {site.blocks.length === 0 ? (
        <p className="max-w-prose text-lg" data-testid="public-empty">
          {t("publicSite.welcome", { club: site.name })}
        </p>
      ) : null}
    </>
  );
}
