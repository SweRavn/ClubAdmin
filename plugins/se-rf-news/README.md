# Riksidrottsförbundet's news — `se.rf.news`

Riksidrottsförbundet's (RF) news and press releases as a **news source**
(plugin API 1.2.0, P3.19 part A, [ADR 0051](../../docs/adr/0051-reporting-plugins.md)).
www.rf.se publishes no RSS or Atom feed, so this reviewed plugin reads the
news archive page instead. Clubs follow the source through their watches;
it is not turned on per club.

| | |
| --- | --- |
| Source | `nyhetsarkiv`: [https://www.rf.se/nyhetsarkiv](https://www.rf.se/nyhetsarkiv) (Sweden) |
| Network | `www.rf.se` only |
| Data, settings, secrets | none |

## How it reads the page

The archive is a Sitevision page whose news app is rendered in the browser
from a JSON state embedded in the page
(`AppRegistry.registerInitialState('<id>', {"articles": [...]})`). The
plugin finds the state that holds `articles` (the page has several) and,
for each article:

- **title** — `title`, as plain text (at most 300 characters);
- **link** and **guid** — `uri` made absolute on `https://www.rf.se`
  (query and fragment dropped); only `/nyhetsarkiv/<section>/<slug>` is
  kept;
- **publishedAt** — `date` ("07 dec 2026 15:26") as Stockholm time with
  its offset (`2026-12-07T15:26:00+01:00`); when that cannot be read, the
  date in the path (`/2026-12-07-…`) as midnight in Stockholm;
- **summary** — `preamble` as plain text (cut to 500 characters; RF cuts
  long ones with "…"); null when empty;
- **categories** — the section: `Nyheter` (`/nyhetsarkiv/nyheter/…`) or
  `Pressmeddelanden` (`/nyhetsarkiv/pressmeddelanden/…`).

The archive lists the ten newest articles. When RF changes the page so
that no state with `articles` is found, or the site answers with an error,
the fetch fails with `NewsSourceError`; the host logs it and the plugin
needs a fix.

## Tests

`src/rf-news.test.ts` runs on the archive page recorded on 2026-12-12
(`src/recorded/nyhetsarkiv.html`, trimmed to the archive and two of the
page's app states): ten articles (three news, seven press releases, one
without a preamble), dates in winter and summer time, links off the
archive or the host dropped, a changed page, and the conformance suite.
Tests never fetch from the site; to record again, save the page and trim it
the same way.
