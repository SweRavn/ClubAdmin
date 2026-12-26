# 0051 — Plugins for grant reporting and background checks

**Status:** Accepted (decided 2026-11-12; replaces the `GrantRules` and
`ClearanceRules` interfaces of country packs, ADR 0015)

**Context.** Research before Phase 2 (2026-11-12) showed that grant
reporting and background checks differ too much between countries, regions
and municipalities to fit fixed interfaces in country packs:

- **Grants** come in three shapes: per session and attendance (Sweden's
  LOK-stöd, Swedish municipal grants, partly Finland), per member counted on
  a reference date (Norway's LAM through "samordnet rapportering", Denmark's
  medlemstilskud via CFR, Germany's Bestandserhebung, Dutch municipal youth
  grants) and per leader (Germany's Übungsleiterzuschuss, parts of LOK).
  Rules change by date (LOK's rules of 1 July 2025 replaced those of 2023:
  ages 6–25, 20 participants per leader, one group activity per sport and
  day, 3 or 5 a week), caps span several sessions, municipalities add their
  own variants, and reporting goes through national platforms (since 10
  November 2026 RF's Idrottsarenan with an integration platform for vendors),
  files (the municipal XML file) or forms.
- **Background checks** differ in who asks (the person: SE, DE, BE, AT, ES;
  the club with consent: NO, DK, FI, IE, NL, PL, EE; the federation
  automatically: FR), how old a certificate may be when shown (6 months in
  SE and FI, 3 in DE), how often to re-check (once to yearly), whether a copy
  may be kept (almost never) and how it is verified (looked at, a code
  checked with the authority, shared through a digital mailbox, received by
  the club, a federation feed).

**Decision.**

1. **Plugins, not country-pack interfaces.** Grant reporting and background
   checks are provided by **plugins** that we or third parties write. Country
   packs keep what is the same for a whole country and simple (ages, personal
   identity numbers, holidays, locale defaults, imports); `GrantRules` moves
   into the Swedish LOK plugin, `ClearanceRules` is never built as a pack
   interface.
2. **One plugin contract** (`packages/plugin-api`), versioned by semver:
   - a **manifest**: id, version, publisher, licence, the plugin-API version
     it needs, its capabilities, the countries or regions it serves, the
     **data it needs** (declared fields; nothing else is given to it), its
     per-club configuration schema, the hosts it may call, and its texts in
     sv, en and nb (reason codes, labels);
   - **capabilities**: `grant-reporting` and `background-checks` first;
     more may come (federation exports, signature providers, ADR 0049);
   - every input and output is JSON-serialisable and every call is
     asynchronous, so the same contract can run **in process** (a package)
     or **out of process** (an HTTP service) later.
3. **The host owns data, the plugin owns rules.** A plugin never gets a
   database connection. The host gives it a context with exactly the
   declared data, minimised and pseudonymous where possible (a personal
   identity number only if declared, decrypted by the host for that call
   and never logged), the club's configuration, encrypted secrets, a clock,
   a logger without personal data, an HTTP client limited to the declared
   hosts, and a small key-value state per club. The host stores results,
   locks periods, audits submissions and applies the rules of ADR 0047
   (a club may only be stricter).
4. **Installation and activation.** The operator (or a self-hosting
   organisation) installs plugins for the installation, with an allow list
   of licences (`docs/licensing.md`); a club enables the ones it wants and
   configures them (`club.plugins.manage`). In-process plugins are trusted
   code reviewed like our own; untrusted third parties use the
   out-of-process transport when it comes. A plugin's failure (exception,
   timeout) is contained: the report or check shows an error, the request
   does not fail.
5. **Grant reporting contract.** A plugin declares **schemes** (key, name,
   basis `session` | `membership_snapshot` | `leader`, periods per year with
   from, to, deadline and late rules, required fields, export formats and
   integrations). It evaluates single sessions (the live hints in the
   attendance view), whole periods (rules across sessions: caps per day and
   week, leaders per participants), membership snapshots on a reference date
   (counts per age band, sex, sport, residence), and turns a locked report
   into files (CSV, XML, PDF) or a submission to an integration with a
   receipt and status. Results name sessions and people by ID with reason
   codes; missing data is listed per person and field before a period is
   locked. Rules are chosen by the activity's date.
6. **Background-check contract.** A plugin declares **check types**
   (initiator, maximum age when presented, re-check interval, minimum age,
   copy retention, verification methods, cost, integration) and
   **requirements** per duty category (regular contact with children, alone
   with children, overnight, board) with a level and a basis. It runs the
   flows: the person presents (a code checked with the authority, used only
   during the call and never stored), the club requests with consent
   (requested → consent pending → submitted → result → verified or closed),
   or a federation feed. The host stores only metadata: type, country,
   issued, verified, by whom, method, valid until; **never** the document, a
   picture, a reference code or a negative outcome (a negative outcome closes
   the case and ends the duty without recording why: GDPR Art. 10).
7. **References.** Sweden's LOK-stöd and Norway's LAM are the first grant
   plugins, built in this repository to prove the contract; background-check
   plugins (Sweden, Norway) follow. Fixture plugins in the tests model other
   countries (Denmark, Germany, the Netherlands, Finland, France, Ireland,
   Spain) to show the contract can express them.

**Consequences.** Adding a country, a municipality or a new rule set is a
plugin, not a core change. The contract is tested by a conformance suite
every plugin runs, and by scenario tests across countries. The core keeps
the data model (sessions, attendance, members, checks) and the storage of
reports; plugins cannot see more than they declare. **Licence:** the
contract and plugins are AGPL-3.0-only (decision 2026-11-12); an in-process
plugin must be AGPL-compatible. **LOK:** only RF's 2025 rules are
implemented (no session before 2025 is reported), in a structure versioned
by date. Open: the out-of-process transport's security model.

**Amendment (2026-11-12, before P2.8).** Who needs a check is a
**requirement** set on roles in the role editor (and on duty types), with a
category from the plugin; it is not a permission. In Sweden the person
shows the extract to someone holding `club.background_checks.verify`, who
ticks it off; nothing is uploaded. Records are kept until someone with
`club.background_checks.manage` deletes them. The out-of-process transport
stays unbuilt until a third-party plugin needs it; its security model is an
open issue ([#23](https://github.com/SweRavn/ClubAdmin/issues/23)). Submitting to
RF's Idrottsarenan needs a vendor agreement
([#22](https://github.com/SweRavn/ClubAdmin/issues/22)).

## As implemented (part A, 2026-11-18)

- `packages/plugin-api` (contract version 1.0.0): the manifest (with
  per-club settings as a list of fields the host renders, so the manifest
  stays JSON), the closed list of data fields, the context (restricted HTTP,
  a logger that redacts anything that is not an ID, a code, a number or a
  boolean, state), both capabilities with Zod schemas for every output,
  `callPlugin` (timeout, output validated, failures as codes with the
  error's name only), and the conformance suite (`checkConformance`, also
  detecting reads of undeclared data, calls to undeclared hosts, personal
  data in logs and non-deterministic output). Fixture plugins for Denmark,
  Germany, the Netherlands, Finland (grants) and Sweden, Norway, Germany,
  France, Ireland and Spain (background checks) pass it with exact scenario
  tests.
- `disability` is a group flag (`groups.adapted`), not a person's health
  data (decision of 2026-11-18).
- The host: plugins installed by configuration (`PLUGINS`) and refused at
  start when incompatible; secrets in their own table without history;
  calls run outside any transaction (state accesses are short transactions
  of their own); a failed call is audited (`plugin.call_failed`) and
  contained.
- Part A did not include the LOK and LAM plugins, grant reports and the
  attendance hints from a plugin (part B, below) or the screens (part C,
  P2.8 for background checks).

## Sources (read 2026-11-19)

- Sweden, LOK-stöd: RF, *Föreskrifter om statligt lokalt aktivitetsstöd*,
  fastställda av RS 2025-05-22, in force from 2025-07-01:
  [PDF](https://www.rf.se/download/18.541eee07197627cf1f795bb9/1750073010580/LOK-st%C3%B6dsf%C3%B6reskrifter%2020250522.pdf)
  ([RF's page](https://www.rf.se/bidrag-och-stod/lok-stod)). How the plugin
  reads them: [`plugins/se-lok/README.md`](../../plugins/se-lok/README.md).
- Norway, LAM and samordnet rapportering:
  [NIF's page on LAM](https://www.idrettsforbundet.no/klubbguiden/drifte-et-idrettslag/okonomi/stotteordninger/lokale-aktivitetsmidler-lam/),
  [NIF's letter for 2026](https://www.idrettsforbundet.no/contentassets/57eff2efb62542859be58348aa276fac/lam-2026-brev-fra-nif-til-idrettsrad-og-idrettskretser-for-2026.pdf),
  [NIF's information on LAM 2026](https://www.idrettsforbundet.no/contentassets/57eff2efb62542859be58348aa276fac/lam-informasjon-om-lam-2026-til-idrettsrad-og-idrettskretser.pdf),
  [KUD's letter for 2026](https://www.idrettsforbundet.no/contentassets/76a5289d74e448eca0be2043dfd56e66/lam-2026-tilskudd-til-lokale-lag-og-foreninger-lam-fra-kud-til-nif-for-2026.pdf)
  and [NIF's key figures 2024](https://www.idrettsforbundet.no/contentassets/9f94ba79767846d9a67d1a56f4054dc2/nokkeltallsrapport-2024---norges-idrettsforbund.pdf).
  How the plugin reads them: [`plugins/no-lam/README.md`](../../plugins/no-lam/README.md).

## As implemented (part B1, 2026-11-19)

- `plugins/se-lok` (`se.rf.lok`) and `plugins/no-lam` (`no.nif.samordnet`),
  bundled with the API (`apps/api/src/plugins.ts`), both passing the
  conformance suite with scenario tests.
- What the sources changed from the prompt: late LOK applications lose 25,
  50 or 75 per cent in three steps and are refused from 1 October and
  1 April; a leader may not lead two group activities at once; two or more
  leaders give an extra leader support; participants must be members; the
  amounts (X, Y, Z) are set yearly, so reports count units; no municipal
  XML file is described (not built). LAM is not applied for by clubs: the
  plugin produces the samordnet rapportering figures the idrettsråd
  distributes LAM by.


## As implemented (part B2, 2026-11-19)

- The `grants` module (`apps/api/src/modules/grants`): the enabled plugins'
  schemes with last year's and this year's periods; a period's report,
  evaluated again and stored on every read while a draft (held sessions of
  the club with any attendance mark, the activity's first group giving the
  sport and the adapted flag), returned as stored once locked; locking
  (`club.grants.report`, audited) and exporting the plugin's files
  (audited; the report becomes `exported`). People reach the response only
  through the PersonPresenter; reports store IDs and reason codes.
- The data a plugin gets: identity from `PeopleService.grantIdentitiesInTx`
  (names, birth date, sex, the personal identity number only while
  evaluating and only to plugins declaring it), the latest membership, the
  group functions with their sport and adapted flag, then
  `minimizePerson`/`minimizeSession` to the declared fields. Protected
  people are included (reporting by legal basis, never an address).
- The attendance views' hints come from the enabled session-based grant
  plugins (`evaluateSession`), computed after the attendance transaction;
  the country packs no longer carry grant rules.
- Attendance recorded or corrected in a locked period flags the report
  (`attendance_changed_at`) through the `attendance.recorded` event and the
  worker job `grants:attendance_changed`; the locked evaluation is kept.
- `groups.adapted` is part of the group API (create, update, responses).
- Not yet: the screens, deadline reminders and end-to-end tests (part C).

## As implemented (part C, 2026-11-19)

- Web: the club's **Tillägg** page (`/clubs/<club>/plugins`, MFA): the
  plugins for the club's country, on or off, settings generated from the
  manifest's fields, secrets by name (never shown; an empty field keeps the
  stored one), the declared data and hosts. **Bidrag**
  (`/clubs/<club>/grants`): the schemes with their periods, deadlines and
  late steps; a period's report with sessions and reasons, people, totals and
  the missing data linked to the person; locking, and the export as a
  download (a form POST, CSRF checked, as it is audited). The operator
  console lists the installed plugins (`/ops/plugins`). The web server sends
  the page's language to these endpoints (`Accept-Language`), so the
  plugins' texts are in the viewer's language.
- Deadline reminders: the API's daily job `grants:deadline_reminders` runs
  every club's enabled grant plugins as a background job
  (`PluginsService.run` with `{ system, clubId }`) and publishes
  `grant.deadline.near` 14 and 3 days before a deadline while the period's
  report is not locked (once per stage, by idempotency key); the worker
  notifies the holders of `club.grants.report` (`grant.deadline`, category
  `club_admin`, linking to the period's report).
- A budget for the report endpoint (15 statements, independent of the data).
- Not built: submitting through an integration (no plugin has one; RF's
  needs its agreement, [#22](https://github.com/SweRavn/ClubAdmin/issues/22)),
  so there is no submit endpoint or button yet; the e2e test checks the LOK
  report, locking and the CSV download, not fixing a birth date (the demo
  people have theirs).

## As implemented (P2.8, background checks, 2026-11-28)

- Plugins `plugins/se-background-check` (`se.rf.registerutdrag`: the
  person's extract, at most six months old when shown, from 15, no re-check
  interval) and `plugins/no-background-check` (`no.nif.politiattest`: the
  club confirms the purpose, from 15, no renewal), bundled with the API and
  passing the conformance suite. Sources in their READMEs.
- A plugin's `checkTypes` and `requirements` are **static declarations**:
  the host reads them once per process with a neutral context. Background-
  check plugins are **on by default** for clubs of their country (no
  `club_plugins` row means enabled; the row is created the first time the
  plugin keeps state). Turning one off lifts every requirement (ADR 0047
  rule 6, amended).
- Who needs a check is a category on roles (`background_check_category`,
  set in the role editor with one tap; the template's coaches and team
  managers have `regular_contact_with_children`) and on duty types (a duty
  type with contact with children needs `regular_contact_with_children`).
  The club's stricter requirements live in
  `background_check_club_requirements` (shorter re-check, recommended made
  required; never weaker: `background_check_weaker`).
- Permissions: `club.background_checks.verify` (registrars, safeguarding
  officers; MFA) ticks off a shown check; `club.background_checks.manage`
  sets requirements, requests and deletes records. The overview uses a
  derived `club.background_checks.read` (manage or verify), so a
  safeguarding officer can find the person whose check they tick off: a
  deviation from the prompt, which gave the overview to `manage` only.
- Enforcement in the caller's transaction (one query for a person's facts):
  opening a direct chat with a child and joining a chat as a leader
  (`chat_background_check`); signing up for, being assigned to or swapping
  into a duty shift whose type needs a check (`background_check_required`);
  open shifts say "needs a check" instead of offering sign-up, and leaders
  see staffed shifts whose person lacks a valid check.
- Status per person: missing, expiring (60 days), valid; a record is listed
  for deletion 12 months after the person's last role that needed it (it is
  kept until someone with `manage` deletes it, P2.8 decision 4).
- Reminders: the API's daily job `background_checks:reminders` publishes
  `background_check.expiring` 60 and 14 days before a check runs out (to the
  person, category `account`, also by email) and a weekly
  `background_check.follow_up` with counts only (to the holders of
  `manage`, category `club_admin`).
- Screens: the club's **Registerutdrag** page under Trygghet (overview,
  ticking off, requests, requirements), the role editor's category,
  **Min profil → Registerutdrag** (`/me/background-checks`), and the
  blocked-chat and duty explanations on the web and in the mobile app.

## Amendment: plugin API 1.1.0 (P3.6, payments, 2026-12-05)

The contract grows without breaking 1.0 plugins (ADR 0064):
- A **`payments` capability**: start a payment, ask for its status,
  cancel it, refund all or part of it and ask about a refund. The host
  owns requests, amounts, idempotency, permissions and the posting to the
  books; it refuses a paid amount other than its own. A callback from the
  provider only makes the host ask the plugin again.
- A **`payerPhone` data field**: the payer's phone number for a payment
  started on the web, given only to a plugin that declares it, only for
  the call, never stored or logged.
- **`PATCH`** in `PluginHttpRequest` (Swish cancels a payment request with
  a JSON Patch).
- **Client certificates** (mutual TLS): `clientCertificate` names the
  club's secrets holding the PEM certificate, its key and, optionally, a
  CA to trust; the host reads them and the request still reaches only the
  manifest's declared hosts. Multi-line secrets are uploaded as files on
  the plugin page.
A plugin whose `pluginApi` range needs 1.1.0 runs only on a host of 1.1.0 or later;
the bundled plugins are `se-swish` and, outside production,
`dev.clubadmin.fake-payments`.

## Amendment (P3.19, plugin API 1.2.0)

Decided 2026-12-12: sites without an RSS or Atom feed are supported through
a **reviewed plugin per site**; feeds remain the normal way and nothing else
is scraped. The contract grows without breaking 1.0 and 1.1 plugins:
- A **`news-source` capability** (`packages/plugin-api/src/news.ts`): the
  plugin declares its `sources` statically (key, country, name in sv, en
  and nb, the https page on a declared host) and `fetch(ctx, { source })`
  returns the source's current items, newest first: `guid`, `title`
  (plain text, at most 300 characters), `link` (https on a declared host),
  `publishedAt` (ISO date-time with offset; midnight in the source's time
  zone when only a date is known; or null), `summary` (plain text, at most
  500, or null) and `categories`; at most 50, guids unique. A plugin whose
  sources are not https on its declared hosts is refused at start.
- **Global sources, a neutral context.** News sources belong to no club
  and are not enabled per club: the host fetches each once for all clubs
  (`PluginsService.newsSources()`, `fetchNews(pluginKey, sourceKey)`) with
  a neutral context, as it reads static declarations: no club (a zero ID
  and the source's country), no settings, secrets or state, and an HTTPS
  client limited to the manifest's hosts. The output is checked against the
  contract (`acceptNewsItems`): invalid items are dropped, the rest kept;
  only the plugin key, the source key and counts are logged. A failure or
  timeout is contained as `plugin_unavailable` for the caller (the watches
  module) to record.
- The conformance suite fetches every declared source from the plugin's
  recorded pages and checks the same rules; tests never fetch from the
  sites. Helpers for plugins: `plainText`, `clip`, `zonedDateTime`,
  `NewsSourceError` (a changed page or an error answer).
The first two are `plugins/se-rf-news` (`se.rf.news`, Riksidrottsförbundet's
news archive, read from the JSON state the page embeds) and
`plugins/no-nif-news` (`no.nif.news`, Norges idrettsforbund's news listing,
read from its server-rendered markup), bundled with the API.

## Amendment (accepted 2026-12-24 for P3.15, plugin API 1.3.0): integrations

**Status:** accepted, not built; "no real municipality's system yet" is decided. So far
a plugin answers when it is asked. An integration also **keeps something in
step** with a system outside: a municipality's booking system first, the
federations' registers later. The contract grows without breaking 1.0–1.2
plugins.

1. **A connection per club.** `integration_connections` (club, plugin,
   status, cursor, next and last sync, failures, a code for the last error).
   Turning on a plugin with an `integration` section creates it; it is `active`
   only after the plugin's `check(ctx)` has accepted the credentials. The
   club sees the state on **Tillägg** and can pause, sync now and disconnect.
   Disconnecting deletes secrets, state and cursor and keeps the bookings.
2. **Credentials are the club's own,** in the existing encrypted secrets.
   `ctx.state` is stored in plain text, so tokens the plugin obtains go in the
   new **`ctx.secretState`** (encrypted as secrets, no history, emptied when
   the secrets change). Sign-in with redirects (OAuth's authorization code)
   waits until a real system needs it.
3. **The club's own host.** Such systems often run per customer. A manifest
   may declare one setting as `hostSetting` with the allowed suffixes
   (`*.vendor.example`); the club fills in the name and it joins the
   restricted client's list. **All integration calls** go through the checks
   of the hardened fetcher (public addresses only, connecting to the address
   that was checked, ADR 0067), extended for methods and bodies. A suffix of
   a public registry (`*.com`) is refused at start.
4. **Scheduled syncs.** `sync(ctx, { cursor })` returns a page of changes and
   the next cursor. The API process runs due connections
   (`integrations:sync`, every five minutes; at most one run per connection
   and a few per plugin), because the plugins live there. Each page is
   validated and applied by the owning module in one transaction together
   with the cursor. The manifest says how often (15 minutes at the least),
   with a spread. Failures back off to a day; after ten in a row the
   connection is paused and the holders of `club.plugins.manage` are told.
5. **Changes outward** are rows in `integration_operations` with IDs only and
   an idempotency key, written in the caller's transaction and carried out
   afterwards. A request never waits for the outside system. An answer that
   never came is asked for again with the same key.
6. **Webhooks are hints** (as payments' callbacks, ADR 0064):
   `POST /api/v1/integrations/hooks/{token}`, the token random per connection
   and stored hashed, rate limited, always 204. The body is not read; it only
   moves the next sync to now. A lost webhook delays, never loses.
7. **What it may reach** is still the closed list. New fields:
   `bookingParty` (the club's name, organisation number and contact email,
   and the group's name) and `bookingPurpose` (the kind of activity). No
   person is given to a booking system. What comes **in** is untrusted: the
   host keeps times, spaces and statuses, and drops names and free text.
8. **`booking-system`**, the first integration capability: `spaces`, `sync`
   (busy times and what became of our requests), `request` and `cancel`. ADR
   0079 says what the host does with it.
9. **Proved against a fake.** `plugins/fake-booking`
   (`dev.laganda.fake-booking`, never in production) talks HTTP to a small fake
   system in the tests: slow, refusing, rate limiting, repeating, losing
   answers and changing its mind. The conformance suite checks that `sync`
   can be repeated, that the same key books once, and that tokens never reach
   `state` or the log. Plugins remain reviewed code run in process; the
   transport for others' code is still
   [#23](https://github.com/SweRavn/ClubAdmin/issues/23).

## Amendment (P3.9, plugin API 1.3.0, 2026-12-24)

A payment plugin may have a **`payouts` capability**
(`packages/plugin-api/src/payouts.ts`): `start` with the host's payout ID,
which the provider must treat as idempotent, the amount and the payee's
phone and personal identity number (a declared data field,
`payeeIdentity`), and `status`. The host reads the identity for that call
only and neither stores nor logs it. The conformance suite checks that a
repeated start pays once. Only the fake provider has it; `se-swish` gets it
when a club with a payout agreement can test it.

## Amendment (2026-12-25, plugin API 1.4.0): answers about payments

- `PaymentState` and `RefundState` have the status **`unknown`**: the
  provider answered that it does not have the reference. `failed`, `error`
  and `declined` are only for what the provider has refused for good. When
  the provider could not be asked, or gave no usable answer (a timeout, 5xx,
  429), the call **throws**. The conformance suite checks it.
- `Payments.reference(hostId)` is new and required: the provider's reference
  for our ID, without a call, so that one whose answer was lost can be asked
  about. A payment plugin therefore needs 1.4.0; no plugin outside this
  repository exists yet.
- The host tells a request that never left (refused address, connection or
  TLS handshake) from one that did, and stops every request of a call when
  the call ends or its time is up.
