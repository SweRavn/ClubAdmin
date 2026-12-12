# 0067 — Watches: federation news fetched once for all clubs, by a hardened fetcher or a reviewed plugin per site

**Status:** Accepted (2026-12-12, P3.19 part A; maintainer's decisions of
2026-12-08 and 2026-12-12). Amends ADR 0051 (the `news-source` capability,
plugin API 1.2.0) and ADR 0066 (the trigger `watch.item`).

**Context.** A club's board follows its federations' news (new rules,
grants, courses) by visiting their websites, and passes on what matters
by email. ClubAdmin had no way to follow an outside source. Following a
website means fetching from the internet, which applets (ADR 0066, no
code, no HTTP) deliberately cannot do, and this is the service's first
general outbound fetch: it has to be safe in a multi-tenant service with
children's data. The scope is part A of
`docs/prompts/P3.19-watches-and-foundations.md`; part B (funders, calls
and applications) comes after the club budget (P3.10).

**Decision.**
1. **Sources are feeds or plugins.** A source is an RSS or Atom feed, or
   a source of a **news-source plugin** for a site without a feed
   (maintainer, 2026-12-12: a reviewed plugin per site, never scraping in
   general). Neither Riksidrottsförbundet nor Norges idrettsforbund
   publishes a feed, so the first catalogue entries are the plugins
   `se.rf.news` (www.rf.se/nyhetsarkiv) and `no.nif.news`
   (www.idrettsforbundet.no/nyheter), with tests on recorded pages. Each
   country pack lists its catalogue (`watchSources`); the API loads it at
   start for the plugins that are installed. A club may add any https
   feed; operators may add catalogue feeds. No feed URL enters the
   catalogue without being checked.
2. **Plugin API 1.2.0, capability `news-source`** (ADR 0051 amendment): a
   plugin declares its static sources and returns at most 50 items per
   fetch. The host calls it with a neutral context (no club, no secrets,
   no state), through the HTTP client limited to the manifest's hosts, and
   keeps only items that pass the checks: plain-text title and summary
   within their limits, an https link on a declared host, unique guids.
   A site that changes its page makes the plugin fail
   (`plugin_unavailable`), which the fetch job treats as any failure.
3. **The hardened fetcher** (`@clubadmin/server-kit/safe-fetch`) is the
   only way the service fetches an arbitrary URL. It allows HTTPS only,
   no credentials in the URL and port 443 only (`defaultPortOnly`). It
   resolves DNS itself, refuses a host if any address is not public
   (loopback, private, link-local and the metadata address, CGNAT,
   multicast, reserved, unique-local, IPv4 embedded in IPv6), and
   connects to the address it checked, so DNS rebinding cannot swap it.
   It follows at most three redirects and checks each hop the same way,
   dropping credentials across hosts. Within ten seconds and 1 MiB, also
   after decompression, it sends no cookies and a fixed user agent.
   Development fixtures are the only exception (`WATCH_FETCH_PRIVATE_HOSTS`,
   refused when `NODE_ENV=production`). Feeds are parsed by
   `@clubadmin/server-kit/feeds` with `fast-xml-parser`: no DTD entities
   (documents declaring any are refused), at most 200 items, plain text
   only.
4. **Fetched once for all clubs.** `watch_sources` and `watch_items` are
   global (RLS through `app.*` helpers, ADR 0023): a source is fetched by
   the job `watches:fetch` (run by the API process every 15 minutes,
   because plugin sources need its plugin registry; each source hourly)
   only while a club follows it (`followers`, kept by a trigger). Feeds
   use a conditional GET (ETag, Last-Modified). New items are stored once
   per source (unique guid) with the title, link, publication time, a
   plain summary of at most 500 characters and categories, never the
   article or its images (the link leads to the source). A failure backs
   off (1, 2, 4… hours, at most 24). After three failures the source is
   `failing`, and after seven days without success it is `dead`, which
   operators see. A success revives it.
5. **A club follows sources** (`club_watch_subscriptions`) with up to ten
   keywords; an item matches when its title, summary or categories
   contain one (no keywords: every item). For every new matching item and
   club, the job raises `watch.item.new` (IDs only), except on a source's
   first fetch and for items published more than 14 days ago, so
   following a source never floods a club.
6. **The inbox "Bevakningar"** lists the matching items of the club's
   sources, newest first by `sort_at` (publication time, never later than
   when it was fetched). Each item can be read or handled
   (`club_watch_item_states`), and **Skicka vidare** creates an
   announcement draft (ADR 0053) with the title, the summary as inert text
   and a link to the source; the item records the draft.
7. **Automations** (ADR 0066 amendment): the trigger `watch.item`
   (category "sources", subject the club, filters source and keyword,
   variables `item.title`, `item.summary`, `item.link`, `source.name`) and
   a new parameter kind `watch_source`. The official applet
   `clubadmin.forward-federation-news` ("Vidarebefordra förbundsnyheter")
   makes an announcement draft, or sends it if the club chooses, to the
   whole club or a group. In an announcement step, an optional group
   parameter left empty now means the whole club.
8. **Permissions.** `club.watches.read` (the board roles and
   communications in the templates) reads the inbox and marks items read.
   `club.watches.manage` (club manager, chair, secretary, communications)
   chooses sources and keywords, marks items handled and forwards them,
   together with the announcement permission. Neither acts on behalf of
   someone. Operators manage the catalogue and see each source's health
   and number of following clubs, never which clubs, with
   **`ops.sources.manage`** (MFA, under `/ops/watch-sources`; the prompt's
   `platform.sources.manage` follows the `ops.*` naming of ADR 0066).
9. **Retention and history.** Items are deleted a year after they were
   fetched, with their read marks; a feed a club added and nobody follows
   is deleted after 30 days (`watches:retention`). `watch_sources` and
   `watch_items` have no record history (`history-exclusions.ts`): the
   first is rewritten by every fetch (operators' changes are audited as
   `watch_source.*`), the second holds other sites' public news. The
   club's tables have history; subscriptions and forwarding are audited
   (`watch.*`).

**Consequences.**
- No request fetches from the internet; the inbox's cost grows with the
  number of sources a club follows (at most 50), not with the number of
  items.
- A federation without a feed needs a plugin, reviewed like other code,
  and fixed when its site changes. The catalogue grows as feeds are
  checked or plugins written.
- The fetcher is reusable for later outbound fetches (P3.15 integrations,
  part B's calls), with the same rules.
- Left for later: further catalogue sources (federations' and districts'
  feeds, once checked); part B; the load scenario's seed time, which is
  at its budget independently of watches (#36).
