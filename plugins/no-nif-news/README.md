# Norges idrettsforbund's news — `no.nif.news`

Norges idrettsforbund's (NIF) news as a **news source** (plugin API 1.2.0,
P3.19 part A, [ADR 0051](../../docs/adr/0051-reporting-plugins.md)).
www.idrettsforbundet.no publishes no RSS or Atom feed, so this reviewed
plugin reads the news listing instead. Clubs follow the source through
their watches; it is not turned on per club.

| | |
| --- | --- |
| Source | `nyheter`: [https://www.idrettsforbundet.no/nyheter/](https://www.idrettsforbundet.no/nyheter/) (Norway) |
| Network | `www.idrettsforbundet.no` only |
| Data, settings, secrets | none |

## How it reads the page

The listing is rendered on the server. Every item is a link
`<a href="/nyheter/<year>/<slug>/" class="box">` holding:

- **title** — the `<h2>`, as plain text (at most 300 characters);
- **publishedAt** — the date in the element with the class `opacity-50`
  ("11. des 2026"), as midnight in Oslo with its offset
  (`2026-12-11T00:00:00+01:00`); null when it cannot be read;
- **summary** — the first `<p>` (the ingress, which NIF cuts with "..."),
  as plain text; null when there is none;
- **link** and **guid** — the `href` made absolute on
  `https://www.idrettsforbundet.no` (query and fragment dropped). Items
  linking to other sites (Olympiatoppen, Team Norway, paraidrett) and
  links outside `/nyheter/<year>/` are left out: the plugin links to its own
  host only.

No categories (the listing has none). The plugin scans the anchors with a
small scanner (attributes in any order or quoting) instead of an HTML parser
dependency; the listing's markup is regular. It keeps the 50 newest items.
When NIF changes the page so that no item is found, or the site answers with
an error, the fetch fails with `NewsSourceError`; the host logs it and the
plugin needs a fix.

## Tests

`src/nif-news.test.ts` runs on the listing recorded on 2026-12-12
(`src/recorded/nyheter.html`, the page's `<main>` element): 78 items, two of
them on other sites, the 50 newest kept, Norwegian dates in winter and
summer time, entities decoded, a changed page, and the conformance suite.
Tests never fetch from the site; to record again, save the page and keep its
`<main>` element.
