# Roadmap

Each work package becomes a prompt in `docs/prompts/` and a GitHub issue, and
is delivered as one or a few PRs.

## Phase 0 — Foundation

Ordered so each package only depends on earlier ones. Prompts:
[`prompts/`](prompts/).

| ID | Work package | Depends on |
|---|---|---|
| P0.1 | Monorepo scaffolding: pnpm, Turborepo, TS/lint/format config, CI, licence check, DCO and SPDX checks | — |
| P0.2 | Local environment: docker compose (Postgres, Valkey, Zitadel, Garage, Caddy, Mailpit), `pnpm dev` | P0.1 |
| P0.3 | API and worker skeletons: NestJS/Fastify, config, health, OpenAPI from Zod, problem details, logging with redaction, OpenTelemetry, generated API client | P0.2 |
| P0.4 | Database foundation: Drizzle, migrations, DB roles, `withTenant`/`withActor`, RLS helpers, record history (ADR 0017), audit events, outbox, test harness | P0.3 |
| P0.5 | Core domain schema and services: people, accounts, clubs, groups, owners, memberships, roles, guardianships, profiles, protected-identity flags, invariants | P0.4 |
| P0.6 | Authentication: Zitadel config as code, API token validation, account provisioning, web BFF session, `DEV_AUTH` | P0.5 |
| P0.7 | Authorization engine, `PersonVisibility`, first read endpoints | P0.6 |
| P0.8 | Seed framework and demo scenario (`seed-data.md`) | P0.7 |
| P0.9 | Web shell: layout, club switcher, i18n, persona login, group pages, "Source code" link | P0.8 |
| P0.10 | Mobile shell: Expo app, PKCE login, club switcher, i18n, persisted cache; per-account rate limits | P0.9 |
| P0.11 | Backup and restore: pgBackRest, object replication, `ops:verify-backup`, runbooks | P0.4 |
| P0.12 | Entitlements service and optional billing module skeleton | P0.7 |

## Phase 1 — MVP

| ID | Work package |
|---|---|
| P1.1 | Self sign-up, club creation, club managers (multiple, hand-over), join policies and requests, invitations (ADR 0018) |
| P1.2 | Member register UI (search, filter, export) with field-level permissions |
| P1.3 | Guardian/child management: "Add child" without email, invite co-guardian, merge duplicates, "give own login" with the child's own email, relative access, age transitions |
| P1.3b | Adding members by hand and importing them from CSV/Excel (columns mapped, preview, duplicates within the club, any number of guardians per child; `step_parent` and `foster_parent` kinds) |
| P1.4 | Activities: recurring trainings, matches, locations, in-app calendar |
| P1.5 | Responses (attending / not attending) and attendance taking |
| P1.6 | Events with sign-up forms, deadlines, capacity, waiting lists |
| P1.6b | Clean-up after hands-on testing: events with only name and start, any number of sessions and questions, given-name order, creating/editing/deleting groups, leaders' places and answers, club settings and contact details, queue status, joining with a code, `pnpm dev:idp-sync` |
| P1.7 | Notifications: an inbox on web and in the app, push (Expo), one daily email at 17:00 with urgent notices at once, settings per category, quiet hours, one-click unsubscribe (ADR 0039) |
| P1.8a | Privacy I: consents (incl. contact visibility), leave club, the club's privacy policy decided by the board, retention jobs |
| P1.8b | Privacy II: "download my data", account deletion, ward erasure |
| P1.9 | Audit log and record-history UI ("History" panel on detail pages) |
| P1.10 | Groups admin: group owners, group hierarchy, waiting lists with offers and admission (ADR 0019); split into P1.10a (owners, seasons, members, archiving) and P1.10b (waiting lists) |
| P1.11 | Calendar subscriptions: secret iCal feeds (my schedule / group / club) with one-click answer links (ADR 0021) |
| P1.12 | Protected identity UI: flags, crossed-camera icon, chat-acceptance flow, access log (ADR 0022) |
| P1.13 | Billing: plans, subscriptions, invoices (only active with `BILLING_ENABLED`) |
| P1.14 | Review fixes and clean-up before Phase 2 (first: recurring trainings with calendar-like rules, open-ended series and a timed answer request) |
| P1.15 | Club-defined roles and permissions (roles per club built from a catalogue of permissions, immediate effect, pedagogical role editor); club types with role templates maintained by operators |

## Phase 2 — Communication and compliance

Chat is a unique selling point and comes first. The decisions of
2026-11-12 are in the ADRs and the prompts; this table is the overview.

| ID | Work package | Decisions |
|---|---|---|
| [P2.1](prompts/P2.1-chat.md) | Chat: channels per group, open or closed, real time, "Mina chattar", push per channel, child safety | ADR 0016, ADR 0047, `dpia-chat.md` |
| [P2.2](prompts/P2.2-file-archive.md) | Documents I: file archive, audiences, documents attached to notices | ADR 0049 |
| [P2.3](prompts/P2.3-announcements.md) | Announcements: the board in the app, email and push in one message | ADR 0039, ADR 0049 (audiences) |
| [P2.4](prompts/P2.4-governing-documents-and-meetings.md) | Documents II and meetings: governing documents, agendas, minutes, signing in the app | ADR 0037, ADR 0049 |
| [P2.5](prompts/P2.5-car-pooling-and-attestation.md) | Car pooling, mileage and a general attestation flow | ADR 0048 |
| [P2.6](prompts/P2.6-volunteer-duties.md) | Volunteer duties | ADR 0050 |
| [P2.7](prompts/P2.7-reporting-plugins.md) | Plugins for grant reporting and background checks; LOK and LAM | ADR 0051 |
| [P2.8](prompts/P2.8-background-check-plugins.md) | Background-check plugins for Sweden and Norway, tracking screens | ADR 0047, ADR 0051 |
| [P2.9](prompts/P2.9-programmes-and-templates.md) | Programmes and templates: cups, camps and match days with meals and duty shifts, copied to new dates | ADR 0054 |
| [P2.10](prompts/P2.10-call-ups-across-groups.md) | Call-ups: permanent guests from other groups, ad hoc guests, series call-ups per person and session, revoking with a reason | ADR 0056 (amends 0036) |
| [P2.11](prompts/P2.11-clothing-sizes-and-jersey-numbers.md) | Clothing sizes per person (asked twice a year until 20, guardians for children) and jersey numbers per team, lists and exports for leaders and the kit manager | ADR 0058 |

Each prompt lists its new permissions with the template roles that get
them by default (P1.15 decision 5). The order and dependencies are in
[`prompts/README.md`](prompts/README.md). Later in chat: a reviewing bot
that alerts the safeguarding officers (ADR 0047).

## Phase 3 — The app for everyone, money and content

Planned 2026-11-30 from the state of the code after P2.11. Phase 2 is
built: chat, documents, announcements, governing documents and meetings,
car pools with an attestation flow, volunteer duties, grant and
background-check plugins, programmes, call-ups across groups, clothing
sizes. What Phase 3 was planned from (the state on 2026-11-30; what is
built since is under "Status"):

- **The app** (Expo) covers the everyday: schedule and answers, chats,
  the board, activities, attendance, car pools, events, documents,
  programmes, tasks, sizes, settings. Administration is web only: roles
  and their permissions are read-only in the app ("Mina roller"), and
  members, join requests, invitations (#17), waiting lists, group members,
  attesting claims and planning duties have no screens. The layout uses
  generous spacing everywhere (screen padding 16 pt, 20 pt between
  sections, rows of at least 44 pt with 8 pt padding, body text 16 pt),
  which needs much scrolling on lists such as schedules, rosters and
  attendance.
- **Money** has foundations but no payments by members: the service's own
  billing (P1.13, ADR 0031/0045, Stripe for the clubs' subscriptions,
  optional with `BILLING_ENABLED`), expense claims with attestation and a
  CSV export (P2.5, ADR 0048), duties that can be marked bought out
  (ADR 0050 decision 9), mileage rates in the country packs, and plugins
  (ADR 0051) for country-specific integrations.
- **Content** has documents with a `public` audience waiting for public
  pages (ADR 0049), places (ADR 0034) without booking, and no help for
  users beyond the texts on each page.

### Status (2026-12-25)

| ID | Work package | Status | What remains |
|---|---|---|---|
| P3.1 | Compact app | Built | – |
| P3.2 | Administration in the app | Built | – |
| P3.3 | Profile pictures | Built | – |
| P3.4 | Dietary choices | Built | – |
| P3.5 | Bookkeeping | Built | Full attestation of vouchers ([#27](https://github.com/SweRavn/Laganda/issues/27)) |
| P3.6 | Payments | Built | – |
| P3.7 | Member fees | Built | – |
| P3.8 | Team cash desk | Built | – |
| P3.9 | Paying claims, buying out duties | Built | Payouts by Swish; the bank file tried with a bank |
| P3.10 | Club budget | Built | – |
| P3.11 | Public club pages | Parts A and B built | Writing in the app (C); before the hosted service turns it on: a lawyer reads the consent texts ([DPIA](dpia-public-pages.md), section 7) |
| P3.11b | Club addresses | Designed | All of it; the DNS move |
| P3.12 | Sponsors | Designed | All of it |
| P3.13 | Training plan library | Built (the club's library; plans on activities and series, in the app and offline; sharing between clubs and with everyone; reports and the operators' queue) | A list of the club's shared items on its own public page |
| P3.14 | User help | Parts A and B built | Help in the app, screenshots, the remaining texts |
| P3.15 | Facility booking | Part A built | Activities that book their place, the app, prices and invoices, outside renters, integrations |
| P3.16 | Production and load tests | Built | The measured run on the reference machine |
| P3.17 | App updates from our own server | Built | The signing key, made on the maintainer's computer; a run on iOS |
| P3.18 | Automations and applets | Built | – |
| P3.19 | Federations and foundations | Part A (watching) built | Part B, funders and applications, after P3.10 |
| P3.20 | Sections and collections | Built | [#42](https://github.com/SweRavn/Laganda/issues/42), [#43](https://github.com/SweRavn/Laganda/issues/43), [#44](https://github.com/SweRavn/Laganda/issues/44) |
| P3.21 | Product name Laganda | Built | – |
| P3.22 | Match documentation and playing time | Built | – |
| P3.23 | Activity profiles: sport, music, scouting | Built | – |
| P3.24 | Volleyball at every level, rule cards | Built | – |
| P3.25 | My training | Designed, with part F (follow a route) | All of it; last in the phase |
| P3.26 | Operator console and the care of the database | Parts A–D built ([ADR 0084](adr/0084-operator-console.md)) | Parts E–F |
| P3.27 | Service providers | Designed ([ADR 0085](adr/0085-service-providers.md)) | All of it, after the first clubs have run for some months; the size of the fee and who sends the invoices are open until part C |
| P3.28 | A text editor for all formatted texts | Part A built ([ADR 0088](adr/0088-text-editor.md)) | Parts B–D: announcements and posts; documents, minutes, public page and letters; writing in the app |
| P3.29 | A group's files, and its blog | Planned | All of it; an ADR first, for the blog |
| P3.30 | Maps from our own server | Designed ([ADR 0089](adr/0089-our-own-maps.md)) | All of it; a trial first; before P3.25 |
| P3.31 | The club's data protection contact | Part A (the role and the questions) built ([ADR 0091](adr/0091-data-protection-contact.md)) | The member's part in the app; parts B–D: assessments (before live video), breaches, the hosted service |
| P3.32 | The club's own look | Part A built | B header, theme and header picture on members' pages and in the app; C everything else; the old columns of the public page are dropped later ([#62](https://github.com/SweRavn/Laganda/issues/62)) |
| P3.33 | Easier to use: the web | Designed from [the usability study](usability-study.md) | Part A built (faults, writing to the leaders, one word for chat and club), the header and menu of part B (one row and a bar with four places on a phone) and part D (short forms, "Done" in attendance, also in the app) | "Waiting for you" and the chat's child-safety line of part B; parts C, E, F |
| P3.34 | Easier to use: the app | Designed from [the usability study](usability-study.md) | Part A (attendance never lost) and its two limits (half-marked activities stay in the list, attendance opens by the phone's clock) are built, and part C (activity and group) and D (More and settings); to be tried on a phone. B (the schedule) and E (joining for a child) remain |
| P3.35 | Association work | Designed (ADR 0093) | Everything: profiles for boards, committees and working groups, and pages that show what suits the group |

Phases 0–2 and [Fas S](#fas-s--security-before-launch) are built;
[Fas D](#fas-d--democratic-club-governance) follows Phase 3, apart from D.1,
which must be in place before the first invoice.

### Order and work packages

The table is sorted by number; the text says in which order things are built.

The app comes first (decided 2026-11-30): it is what members and leaders
use daily, and a denser layout and the leaders' administration in the app
pay off before the money features add more screens. Profile pictures and
dietary choices follow, small packages on the pattern of clothing sizes
that the app's lists and the events use. The club's bookkeeping comes next
(decided 2026-12-04): a complete set of books that payments, fees, the
team cash desk, paying claims and buying out duties all post to. Payments
follow as one foundation that those features use. Content and help come after, when the screens they
describe have settled. Facility booking comes last (decided 2026-11-30): it
needs integrations with the municipalities' and other owners' booking
systems, so it is built on a general integration-plugin system. Automations and applets (P3.18) and watching federations and
foundations (P3.19) follow member fees (proposed 2026-12-08). Sections and collections (P3.20) come before paying claims and the club budget, which totals per section (decided 2026-12-17). The phase
closes with production deployment and load tests (P3.16) and app updates
from our own server (P3.17), once the features they deploy and measure
have settled.

| ID | Work package | Depends on | Decisions |
|---|---|---|---|
| [P3.1](prompts/P3.1-compact-app.md) (built) | **A compact app.** Design tokens for density (spacing, row height, type scale) used by every screen; list rows of one or two lines with the touch target kept at 44 pt by the row, not by padding; section headers that collapse; swipe and long-press actions where lists have one main action (answer, mark, call up); a compact schedule (several activities per screen, the answer as a small control) and compact rosters and attendance; a setting for "Kompakt/Luftigt" (compact the default) and the system's font size respected; Maestro and screenshot checks for both. | — | ADR (app layout and density) |
| [P3.2](prompts/P3.2-administration-in-the-app.md) (built) | **Administration in the app.** For those who hold the permissions, on the phone: club roles (read and change a role's permissions with the same preview of who gains and loses what as the web, create, copy and archive roles), assigning roles to people and group roles to members, the club's members (search, profile, status), join requests and invitations (closes #17), a group's members and guests, waiting-list offers, attesting expense claims, planning duty shifts. Second factor and recent sign-in where the web asks for them (`@RequireMfa`, `@RecentAuth`). | P3.1 | — |
| [P3.3](prompts/P3.3-profile-pictures.md) (built) | **Profile pictures** (ADR 0061). Every person may have a picture: one per club (`club_profiles`) and one common picture for all clubs (on the person); everywhere the system shows a person it uses the club's picture first, then the common one, then a generated avatar (initials and a colour from the person's ID, never from the name's meaning). Uploaded from the web and the app (camera or library), cropped square, resized to a few sizes and stripped of metadata (EXIF, location), stored in object storage through the document pipeline's virus scan (ADR 0049); set by the person or the guardians who act for a child, removable at once. Pictures go through `PersonVisibility` (ADR 0022) like names: a protected person's picture is never shown to those who may not see them, and calendar feeds and notices carry none. Children's pictures need the guardians' consent where the country pack says so; a club may hide pictures of children from other members. Leaders may remove an offensive picture in their club (audited). | P3.1 | ADR (profile pictures and avatars) |
| [P3.4](prompts/P3.4-dietary-choices.md) (built) | **Dietary choices** (ADR 0062). Like clothing sizes (ADR 0058): a person's food preferences and allergies on the person, set by the person or guardians, shared by every club. Choices from a fixed catalogue (vegetarian, vegan, halal, kosher, no pork, no fish or shellfish, lactose-free, gluten-free/coeliac, nut allergy, egg allergy and others) plus a free-text note; severe allergies marked so they stand out. Seen by the leaders of the person's groups and those who organise an event with food (the event's sign-ups show the counts per choice and, for the organiser, who has which), an export for the kitchen or the cup's organiser. Allergies and some choices are special categories of personal data (health; halal and kosher can reveal religion, GDPR art. 9): the person or a guardian gives explicit consent when filling them in, the free text and allergies are encrypted at field level, never in logs, notices or the general member export, and deleted with the sizes' retention. Optionally the same yearly "Stämmer det fortfarande?" question as sizes. | — | ADR (dietary choices and special categories) |
| [P3.5](prompts/P3.5-bookkeeping.md) (built) | **Bookkeeping** (ADR 0063). A complete double-entry bookkeeping system per club, meeting Bokföringslagen and the Norwegian bokføringsloven: a chart of accounts the club chooses and changes (country templates with the account classes and numbering of BAS and NS 4102 under our own names; the club may import its licensed BAS or NS plan from SIE or CSV), vouchers (verifikationer) with number series and attachments, fiscal years (also broken ones), period locking, corrections only by new vouchers, the journal and the general ledger, income statement and balance sheet, year-end closing with opening balances, VAT codes per account and the VAT report (SE momsdeklaration, NO mva-melding), dimensions (cost centre = group, project = event), SIE 4 export and import; the book currency chosen per fiscal year, amounts in other currencies converted at the Riksbank's rate for the day (SWEA API, cached) with exchange differences booked; all changes in the record history. A year is locked when the annual meeting adopts it (or when it is closed, by the club's rule); an adopted year reopens only when several people sign, one of them an auditor where the club requires it. Attestation is prepared, not built ([#27](https://github.com/SweRavn/Laganda/issues/27)). Demo books for SVK and the Norwegian demo club FIL. | — | ADR 0063 |
| [P3.6](prompts/P3.6-payments.md) (built) | **Payments** (ADR 0064). Payment providers as plugins per country (ADR 0051): Swish for Sweden and Vipps for Norway, cards through Stripe Connect. Each club uses its own agreement (decided 2026-11-30), so Laganda never holds the clubs' money. Every payment, refund, fee and payout is booked in the club's books (P3.5); a provider abstraction that also allows a platform-level provider later (a marketplace account, which would need the platform to meet the payment-services rules first), payment requests, payments, refunds and reconciliation, idempotent webhooks into the outbox, receipts, the club's payout account; works with billing off (self-hosted). Built: the `payments` plugin capability (plugin API 1.1, mTLS from the club's secrets), the Swish plugin and a fake provider for development, payment requests with event fees as the first use, callbacks as hints with a refresh task, receipts, refunds with a second factor, everything posted through `accounting.post`; Stripe Connect and Vipps come later on the same contract. | P3.5 | ADR 0064 |
| [P3.7](prompts/P3.7-member-fees.md) (built) | **Member fees and invoicing** (ADR 0065). Fee plans per membership type, group and season (family caps and sibling discounts, part-year rules), invoices to members or the guardians who pay, reminders, paid by Swish/card (P3.6) or bank giro/OCR reference, credit notes, booked in the club's books (P3.5); a member's fees in "Mina avgifter" on web and app. VAT and invoice rules come from the country packs (decided 2026-11-30): which fees are exempt for non-profit associations, VAT rates for sales, the invoice's required fields, numbering, reference formats (OCR in Sweden, KID in Norway) and due-date and reminder-fee rules. Built: plans with the club's own periods, instalments and groupings, runs with a preview, OCR and KID references, invoices paid through P3.6 or registered by hand, credit notes, reminders with an optional capped fee, PDFs and email, posting (series C), "Avgifter och betalningar" on web and app, the treasurer's pages, the register's "Betald" mark and the leaders' view; runs in a job for large clubs (#29) and the CSV (#30) came with P3.10; left: credit carried to the next invoice (#31), receipt PDFs (#32). | P3.6 | ADR 0065 |
| [P3.8](prompts/P3.8-team-cash-desk.md) (built) | **Team cash desk** (ADR 0068). A ledger per group (lagkassa) in the club's ledger: deposits and costs with receipts (photo from the app), contributions requested from the team's families through P3.6, the balance shown to the team's leaders and the treasurer, the club's overview of every cash desk. Built: one desk per group in the club's name (the club's account, an own account or a till) with its own numbered ledger and a running balance, entries never edited (reversals), the club's categories from the country packs, receipts as documents in the desk's folder (photos shrunk and stripped of metadata in the app, recorded through the offline outbox), posting in series K with the group's cost centre (created on first use; fee invoices now carry it too, #35), contributions as payment requests (purpose `cash_desk_contribution`) with preview, reminders and cancellations, money held for a desk, transfers, reconciliation, the treasurer's "Lagkassor" with CSV export, the families' summary, the triggers `cash_desk.contribution_paid` and `cash_desk.contribution_due` and the applet "Påminnelse om lagbidrag"; left: a desk by ID, the app's upload leftovers, cancelling shares in the app and the first Maestro run (#38). | P3.6, P3.2 | ADR 0068 |
| [P3.9](prompts/P3.9-claims-and-buy-outs.md) (built; Swish payouts later) | **Paying claims and buying out duties.** Attested claims (mileage first, then receipts for purchases, ADR 0048) paid in batches (a bank file or Swish payouts where the provider allows), marked paid; buying out a duty shift or quota share at the club's price, paid through P3.6, marking the shift bought out (ADR 0050 decision 9). Also the money leftovers of P3.7 and P3.8 (planned 2026-12-13): credit carried to the next invoice ([#31](https://github.com/SweRavn/Laganda/issues/31)), receipt PDFs for payments and fees ([#32](https://github.com/SweRavn/Laganda/issues/32)), and the cash desk's gaps ([#38](https://github.com/SweRavn/Laganda/issues/38): a desk by ID in the API, cancelling contribution shares in the app, the app's receipt upload leftovers, the families' summary in the app). | P3.6 | ADR 0048 and 0050 amended |
| [P3.10](prompts/P3.10-club-budget.md) (built) | **Club budget.** A budget per season for the club and its groups, the outcome from fees, cash desks, claims and buy-outs, follow-up for the board and treasurer; documents to the annual meeting (ADR 0049). Also (planned 2026-12-13): fee runs in the worker for large clubs ([#29](https://github.com/SweRavn/Laganda/issues/29)), the fee CSV for clubs without books ([#30](https://github.com/SweRavn/Laganda/issues/30)), further automation triggers ([#33](https://github.com/SweRavn/Laganda/issues/33)), export and import of applet files and the automations in the notification settings ([#34](https://github.com/SweRavn/Laganda/issues/34)), and automations scoped to a group, installed by those who keep a team's cash desk or lead the group (ADR 0066 and 0068). Part A built: the budgets backend (versions, lines, follow-up, papers for the meeting, the books' monthly sums). Budget half of part C built: the budget in the web (editor, follow-up, versions side by side, "Fastställ budget" on the meeting's agenda), a team's budget in the web and the app, demo budgets. Part B built (2026-12-25): fee runs computed and sent by a job in batches, the fee CSV, automations for one group, three triggers and the applet for grant deadlines, applet files that are read before they are used, and the club's automations in the notification settings. | P3.7, P3.8, P3.9 | ADR 0076, ADR 0066 amended |
| [P3.11](prompts/P3.11-public-club-pages.md) | **Public club pages** (ADR 0077, decided 2026-12-24; parts A and B built: the site, its settings, consents and squads, posts and pictures; left: writing in the app (C); the hosted service turns it on when the points in the DPIA are done). A website per club (`/c/<slug>`, later also at its own address, P3.11b), off until the club turns it on with a preview, built from themes and templates by itself: the club, its teams with open places and the way into the queue, public documents (ADR 0049), events, results, news, contacts, in the club's colours and with its logo. Club and team mark what is public. Match reports with a picture written in the app's match module, blog posts by players and news, published at once or after approval (always for minors). People only with their own consent, a guardian's for children, checked at every request; protected people never; squads of children only if the club allows it, with first names only. Part A the site and consents, B posts and pictures, C the app. | P3.3, P3.22 | ADR 0077 |
| [P3.11b](prompts/P3.11b-club-domains.md) (designed) | **Club addresses: subdomains and own domains.** The public pages at a subdomain of the service (`strandviken.laganda.eu`, decided 2026-12-21: a paid feature, `club_domains`, on with billing off) or at the club's own domain (decided 2026-11-30: the club points its domain or a subdomain such as `www.minklubb.se` at the service, the domain verified by a DNS record before it is served). Subdomains need no registration: one wildcard DNS record and a wildcard certificate; own domains get certificates on demand, only for verified names. Reserved names, released names held for a year, daily re-checks against takeover, cookies never shared with club addresses; login and the app stay on the main domains. | P3.11, P3.21 | ADR (club addresses) |
| [P3.12](prompts/P3.12-sponsors.md) (designed) | **Sponsors.** A register of sponsors and agreements (amount, period, exposure), logos on the public pages and in the app for adults (decided 2026-12-24: no tracking, and never to a child's own account), the sponsor's invoice through the fees module, which first learns to invoice companies (ADR 0081). | P3.7, ADR 0081; the block on the public pages: P3.11 | ADR 0081 (invoices to customers) |
| [P3.13](prompts/P3.13-training-library.md) (part A built: the club's library on the web; part B built: plans on activities and series, in the app also without a network; part C built: sharing between clubs; part D built: public pages, reports and the operators' queue) | **Training plan library.** Exercises and session plans (text, pictures, videos as links only, decided 2026-12-24), versioned; shared within the club, with other clubs or publicly under a licence the author chooses (below), copied and adapted with the credit kept; attached to activities and series so the leaders see the plan in the app, also without a network. | P3.1 | ADR 0078 (shared content across clubs, licences) |
| [P3.14](prompts/P3.14-user-help.md) (parts A–C built) | **User documentation and help in the apps.** Public help sorted by role in sv, en and nb with screenshots taken from the demo data by the end-to-end tests (kept current by CI), also shown to clubs considering the service; help in the web and app at the point of use (a "?" per page linking to its section, short explanations of permissions and settings). The frame can be built at any time; each package writes its own pages. Built: the package `@laganda/help`, `/help` without login in three languages with guides, search and JSON for the app, the "?" on the web with the topic registry and its test, the three earlier pages and two model pages; left: the app (C), the screenshots (D) and the other texts (E; `HELP_TOPICS_WAITING`). | texts: the screens above | — |
| [P3.15](prompts/P3.15-facility-booking.md) (part A built) | **Integration plugins and facility booking.** The club's own places first (decided 2026-12-24): places divided into units and bookable spaces (a field, half a hall), opening hours, requests from groups, members and outside renters, approval, no double bookings, prices and invoices through the fees module; activities, series and programmes book their place (ADR 0034, ADR 0054). Beside it the plugin system grows from rules (ADR 0051) to integrations: connections with their own credentials per club, scheduled syncs, webhooks and limits on what data they reach, tested against a fake outside system; no real municipality's system yet. | P3.7, ADR 0081; the public request form: P3.11 | ADR 0079 (booking), ADR 0051 amended (integration plugins), ADR 0081 |
| [P3.16](prompts/P3.16-production-and-load.md) (built; the measured run on the reference machine is still to be made) | **Production deployment, updates and load tests** (ADR 0070). App images (api, worker, web, tools) built and signed in CI, `compose.prod.yml` with real certificates, `install.sh` for a fresh machine and `deploy.sh` that fetches a version from git, backs up, migrates and switches only when the new version is ready (the previous release tested against the new schema in CI); the app built for a given server; two API instances behind one load balancer in CI; k6 load tests (a Sunday evening, a match day, a sign-up rush) nightly and on a production-sized machine, and concurrency tests on shared rows. Processes in `docs/operations/production.md`. | P3.1–P3.15 | ADR 0070 |
| [P3.17](prompts/P3.17-app-updates.md) (built; off until the operator has a signing key) | **Over-the-air app updates from our own server** (decided 2026-12-05: no EAS). An update server for the Expo Updates protocol in the production stack, bundles in our object storage, every update signed with our key (the app refuses unsigned ones), `preview` and `production` channels with promotion, rollback in one command, publishing from the maintainer's computer only (decided 2026-12-24: no signing key in GitHub), critical updates applied on the next foreground; Maestro proves an update reaches an installed build. What may ship as an update and what needs a native build: `docs/operations/production.md`. | P3.16 | ADR 0028 amended |
| [P3.18](prompts/P3.18-automations-and-applets.md) (built) | **Automations and applets** (ADR 0066). "When this happens, do that" for clubs: triggers from a plain catalogue (events, "N days before" a date, schedules), conditions and actions from closed lists (a message to the person or their guardians, a notice to a role, an announcement draft, a chat post, a task), templates with variables resolved through the presenter. Applets are versioned declarations without code; clubs install them from an official catalogue (in the repository, plus club applets approved by operators) or build their own for internal use in a form; a feature (`automations`) of plans when billing is on. First applets: the welcome letter to new members and groups, a new board member, an overdue fee, a leader without a valid background check. Built-in reminders stay built in. Built: the manifest and the catalogues of triggers (events, dates, schedules), conditions and actions; installations run as the installer with idempotency, no chains and limits; six official applets in `applets/` (welcome to the club and to a group, a new board member, an overdue fee, an expiring background check, a weekly letter); own applets, operator review and blocking; preview, test send and the run log; "Automatiseringar" on web and app, "Från föreningen" messages and tasks about a person in "Mina uppgifter"; further triggers (#33), applet files and the list of automations in the notification settings (#34) came with P3.10. | P3.7 | ADR 0066 |
| [P3.19](prompts/P3.19-watches-and-foundations.md) (part A built) | **Watching federations and foundations** (ADR 0067). Feeds (RSS/Atom) from a catalogue of federations per country and the club's own, fetched once for all clubs by a hardened fetcher, new items in "Bevakningar", forwarded as an announcement with one tap or by an automation; the club's own funders and their calls, its applications with deadlines, reminders and reports, granted amounts booked. Triggers for P3.18. Part A built: the hardened fetcher and feed parsing, news-source plugins for sites without a feed (RF and NIF, plugin API 1.2.0), sources fetched once for all clubs, "Bevakningar" with keywords on web and app, forwarding as an announcement draft, the `watch.item` trigger and the applet "Vidarebefordra förbundsnyheter", operators' source health. Part B (funders, calls, applications) after P3.10. | P3.18; part B P3.10 | ADR 0067 |
| [P3.20](prompts/P3.20-sections.md) (built) | **Sections and collections** (ADR 0069, decided 2026-12-17). A section is a group (a sport, a youth committee) with leaders who add teams, people and subsections, nesting at most five levels; it sends announcements, has chats, documents and a cash desk, and reaches every member of the groups below it (reach, not insight: members do not see the section's roster). Collections ("all men's teams", "all youth teams", picked or by a rule) cut across the tree and reach their groups' members, but lead nothing and hold no money. Leading and money follow the one tree: cost centres in a tree, each amount rolled up once; a collection gets a read-only summary. Built: groups nesting at most five levels with the closure table `group_ancestors`, moving a subtree (audited, re-parenting its cost centre), collections picked or by a rule with a preview, the audience entries `group_tree` and `collection` for announcements, documents and the board, the section's and collection's channel with the reached members, leaders of a section leading everything below it, reached members for leaders only, a section's own cash desk, the money summary (a collection's only for the club's desk readers), cost centres in a tree in the reports, `409 not_for_group_kind` where a kind has no such thing, the tree on the web and sections in the app, the demo's Volleybollsektionen and Ungdomslag in SVK; left: the club's own names for the kinds, the SIE export's cost-centre hierarchy ([#44](https://github.com/SweRavn/Laganda/issues/44)), the calendar and calendar feeds for sections and collections ([#42](https://github.com/SweRavn/Laganda/issues/42)) and the open performance questions ([#43](https://github.com/SweRavn/Laganda/issues/43)). | P3.8 | ADR 0069 |
| [P3.21](prompts/P3.21-product-name.md) (built) | **Product name: Laganda** (ADR 0071, decided 2026-12-19). Everything people see says Laganda: web, apps, emails, push, calendar feeds, login pages and documentation; the name lives in one place (`PRODUCT_NAME`, which a self-hosted installation may change) and messages use it as `{product}`. The apps get the identifiers they keep in the stores (`eu.laganda.app`, `laganda://`); the hosted service runs on `laganda.eu`. Part B renamed the code's own identifiers too (`@laganda/*`, the database roles, environment variables, images), once and before launch, rewriting the merged migrations as a one-time exception (no installation holds data to keep). Before the apps go to the stores. | P3.16 | ADR 0071, ADR 0028 amended |
| [P3.22](prompts/P3.22-match-documentation.md) (built) | **Match documentation and playing time** (ADR 0072, decided 2026-12-22). A match gets one record and one clock that tools attach to, working without a network. First tool: playing time, where the coach chooses a sport and a formation (shipped or the club's own), sees the players at their positions and substitutes in two taps; only the coaches see it. Then spoken notes and the season summary, then the score. Filming is Phase 4. | P1.5, P2.10, P2.11 | ADR 0072 |
| [P3.23](prompts/P3.23-activity-profiles.md) (built) | **Activity profiles: sport, music and scouting** (ADR 0073, accepted 2026-12-23; part A built: profiles, own kinds and details, parts of a group, tools; part B built: choir, orchestra and music teaching, with a repertoire, sheet music and a concert's programme, also offline in the app; part C built: scout troop, with patrols and badges). A group chooses what it does, or has it from its section: its own words, kinds of activity, fields, parts (voices, patrols, lines) and tools. Match documentation moves in as the first tool; music gets a repertoire, scouting badges. Clubs make profiles of their own without code. | P3.20, P3.22 | ADR 0073 |
| [P3.24](prompts/P3.24-volleyball-and-rule-cards.md) (built) | **Volleyball at every level, beach, and the rules at hand** (ADR 0073, accepted 2026-12-23; part A built: the forms, their ways to play, rule cards and the tool "Regler"; part B built: who serves and who rests, from the score). Kidsvolley levels 1 to 3, 4 v 4 levels 4 to 7, six a side, beach and junior beach as game forms; a rule card for each, also without a network; who serves next, computed from the score. | P3.23 | ADR 0073 |
| [P3.25](prompts/P3.25-my-training.md) (designed) | **My training ("Min träning")** (ADR 0082, decided 2026-12-24). A personal overview of one's own training: the clubs' sessions and workouts of one's own (running, walking, gym, swimming, skiing first, as modules), tracking by GPS in the app with pace, distance and a map, weights at the gym. Everything tracked can be shared with the coach, and the person chooses what, per team; coaches comment and suggest workouts; friends follow each other. Belongs to the person, not the club; others see a run as a closed loop without start and end; maps from our own server. Decided 2026-12-25 (part F): a run saved as a route that others can follow without a network, with what is worth seeing and pictures. | P3.9–P3.15 | ADR 0082 |
| [P3.26](prompts/P3.26-operator-console.md) (parts A–D built) | **The operator console and the care of the database** (ADR 0084, decided 2026-12-25). `/ops` grows into one place to run Laganda: what is wrong and what needs a decision, prepared actions for clubs in trouble, support cases with access the club gives, messages to every club, updates of the server and the app, jobs and automations, billing. First the database: covered indexes removed, missing ones added, statistics every night and a weekly report without personal data. | P1.13, P3.16, P3.17 | ADR 0084 |
| [P3.27](prompts/P3.27-service-providers.md) (designed) | **Service providers** (ADR 0085, decided 2026-12-25). Companies register, are approved by an operator and are asked for quotes by the clubs in the areas they serve; each kind of service is a module, travel (buses) first, clothes and printing later. A provider sees numbers, never members; the club decides on a quote and is invoiced by the company, which pays Laganda a small fee (its size is open) that both can see and that never affects the order. Seen only by those who may ask for services. | P2.5, P3.26 (part B); the fee: D.1 | ADR 0085 |
| [P3.28](prompts/P3.28-text-editor.md) (part A built) | **A text editor for all formatted texts** (ADR 0088, decided 2026-12-26). What is written looks as it will be read, with buttons for headings, lists, links and pictures, and pictures stand where they belong in the text. The same editor everywhere: first exercises and sessions, then announcements and posts, then governing documents, minutes, the public page and automatic letters, and last in the app. Texts are stored as before. | P3.13, P3.11 | ADR 0088 |
| [P3.29](prompts/P3.29-group-files-and-blog.md) (planned) | **A group's files, and a blog for whom the group chooses.** Files are put straight on the group's page without a folder first. A post, for instance a report from a trip, is written once and read by the group, its section, the whole club or everybody on the public page; it can go further out later, and is then checked again. | P2.2, P3.11 part B, P3.20, P3.28 part B | an ADR before part B |
| [P3.30](prompts/P3.30-maps.md) (designed) | **Maps from our own server** (ADR 0089, decided 2026-12-26). Places, and later routes, on a map of OpenStreetMap data that we serve ourselves, so no map company learns who looks at what. | P3.25 uses it | ADR 0089 |
| [P3.31](prompts/P3.31-data-protection-contact.md) (part A built) | **The club's data protection contact** (ADR 0091, decided 2026-12-26). A role that receives questions about personal data and has a say before something sensitive is turned on; one list with deadlines, assessments with reasons, and a record of breaches. | – | ADR 0091 |
| [P3.32](prompts/P3.32-club-look.md) (part A built) | **The club's own look** (ADR 0092, decided 2026-12-26). A club's colours, logo and header on its pages for members, on its public pages and in the app; the system keeps it readable. Laganda's own look is in [graphic-profile.md](graphic-profile.md). | – | ADR 0092 |
| [P3.33](prompts/P3.33-easier-web.md) (parts A and D built, B begun) | **Easier to use: the web** (decided 2026-12-26). What waits for a person comes first, a parent joins for the child, short forms, one word per thing, and a header that leaves room for the page. | – | [study](usability-study.md) |
| [P3.34](prompts/P3.34-easier-app.md) (parts A, C and D built, B begun) | **Easier to use: the app** (decided 2026-12-26). Attendance is never lost, the schedule shows what waits for an answer, and fees and notifications are one or two taps away. | P3.33 for "waiting for me" and joining for a child | [study](usability-study.md) |
| [P3.35](prompts/P3.35-association-work.md) | **Association work, and what a group shows** (ADR 0093, decided 2026-12-26). A board, a committee and a working group get words, meetings and menus of their own; every group shows only what suits what it does. | P3.23 | [0093](adr/0093-association-work-and-what-a-group-shows.md) |

**Licences for shared training plans (P3.13).** When a leader shares an
exercise or a session plan outside the club, the licence says what others
may do with it. Decided 2026-11-30, as plain choices in the UI: "Fri att använda och
ändra, ange upphovet" (CC BY 4.0, the default), "Fri att använda och ändra,
ändringar delas lika" (CC BY-SA 4.0) and "Får visas, inte kopieras" (all
rights reserved: other clubs can read it but not copy it into their own
library). Within the author's own club everything may be copied as today.

Alongside, from the open issues: the club's full export (#24),
synchronous invalidation of authorization caches (#8), and whether the app
can connect to self-hosted servers (#12, a decision needed before P3.1
ships to the stores). The product needs a new name before the apps go to
the stores, since "ClubAdmin" is already used by another product:
**decided 2026-12-19, Laganda** (ADR 0071, P3.21, built 2026-12-22,
the code's own names too).

**Decided 2026-11-30:** each club uses its own payment agreements (P3.6),
while the ledger and provider abstraction keep a platform-level provider
possible later; VAT and invoice rules come from the country packs (P3.7);
public pages support the club's own domain (P3.11); shared training plans
offer CC BY 4.0 (the default), CC BY-SA 4.0 or view only (P3.13); facility
booking comes last, on integration plugins (P3.15).

**Decided 2026-12-04:** a complete bookkeeping system comes first (P3.5),
with a chart of accounts each club chooses and changes, the country
templates using BAS's and NS 4102's structure under our own account names
(the plans themselves are licensed and are imported by the club), several
currencies (the book currency per fiscal year, the Riksbank's rates) and
SIE 4, VAT and dimensions in the first package; payments follow (P3.6),
starting with Swish and a fake provider (Stripe Connect and Vipps follow on
the same contract); payments are an entitlement (`payments`) when billing is
on; the first use of payments is an event fee.

**Decided 2026-12-24 (P3.12–P3.15):** sponsors are shown on the club's
public pages and in the app for adults, never to a child's own account, and
nothing is tracked (P3.12); videos in the training library are links that
open outside the product (P3.13); facility booking starts with the club's
own places, and integration plugins are proved against a fake outside
system before any real one (P3.15). The proposals in ADR 0078, ADR 0079,
ADR 0081 and the prompts, marked "chosen here", were confirmed the same day.

**Decided 2026-12-25 (P3.25, P3.27, S.4):** a run that starts and stops at the
same place is shown to others as a closed loop, without start and end;
adults may show routes to other adults in the area, last and without a name; service
providers begin with transport, invoice the club themselves and pay Laganda a
fee afterwards; the app gets a switch to the test server for named testers.

**Open decisions for Phase 3** (each settled in its ADR before its
prompt): the size of the providers' fee and who sends the invoices, before P3.27
part C; the
product's new name is Laganda (ADR 0071).

## Fas S — Security before launch

Planned 2026-12-13 from the open security issues. "Fas" (phase) S runs
before the service is launched to clubs outside the demo, alongside the
last packages of Phase 3 (at the latest before P3.16 deploys to
production). It closes the known gaps that the threat model in
`docs/security.md` and the backup design (`docs/operations/backup-restore.md`)
already name, so it adds no new features.

| ID | Work package | Depends on | Decisions |
|---|---|---|---|
| [S.1](prompts/S.1-security-before-launch.md) (built) | **Security before launch.** Breached passwords refused at registration, password change and reset through the Have I Been Pwned range API (k-anonymity, only five characters of the hash leave the system; [#1](https://github.com/SweRavn/Laganda/issues/1)); a privacy-friendly challenge (proof of work, no third-party CAPTCHA) on suspicious sign-up and joining traffic and a per-email-domain limit on club creation on the hosted service ([#15](https://github.com/SweRavn/Laganda/issues/15)); ransomware protection completed: object lock on the file replica, the audit stream to separate append-only storage, the deletion ledger exported to the locked target and checked by `ops:verify-backup`, `ops:object-lock` and the CI drill ([#21](https://github.com/SweRavn/Laganda/issues/21)). | P0.6, P0.11, P1.1 | ADR 0005, 0018 and 0041 amended |
| [S.2](prompts/S.2-before-the-first-server.md) (built) | **Before the first production server.** A backup vault the server can only write (ADR 0074); a test server beside production with real logins; the second factor tried with the authenticator apps; the app on Google Play's internal test track. | S.1, P3.16 | ADR 0074, ADR 0075 |
| [S.3](prompts/S.3-ncsc-recommendations.md) (built) | **The NCSC's recommendations.** Read the Swedish National Cyber Security Centre's recommendations, compare each with Laganda and list what remains to be done. | S.2 | [ncsc.md](ncsc.md); #48–#54 |
| [S.4](prompts/S.4-app-against-the-test-server.md) (built; tried by hand before it is published) | **The app against the test server** (ADR 0086, decided 2026-12-25). Named testers, given the right by an operator in production, get a row in the app's settings that changes to the test server, whose address is built in. Logins, cache and unsent things apart, a band on every screen, nothing of production's sent there. The Preview app stays for testing new versions of the app. | S.2, P3.17 | ADR 0086 |

**Decided 2026-12-13:** security gets its own phase before launch rather
than a package inside Phase 3; when the breached-password service cannot be
reached, the password is accepted and the miss is logged and counted (fail
open), so an outage at Have I Been Pwned never stops people from
registering or resetting a password.

## Fas D — Democratic club governance

From the [manifesto](../MANIFESTO.md). D.3–D.5 are **to be discussed
with the maintainer before anything is designed or built** (2026-12-24). The frame: Laganda
influences as little as possible how a club is run. It recommends and offers
features for open governance, forces nobody, and favours openness, above all
about where the money goes.

| ID | Work package | Depends on | State |
|---|---|---|---|
| D.1 | **Open costs of Laganda.** A public page with what the hosted service costs to run (servers, storage, messages, work), month by month, and how the cost is shared; on every invoice, how the club's amount was worked out. | billing (P1.13) | direction decided, below |
| [D.2](prompts/D.2-where-the-money-goes.md) (designed) | **Where the money goes in the club** (ADR 0083, decided 2026-12-24). What each section, team and age group brings in and what it costs, and which parts carry others. Every member sees it from the start; the board may limit it, and then the page says so. The club chooses how shared costs are divided, and the way is always shown. Never judged, no badges, no comparison between clubs. | P3.10 | designed |
| D.3 | **The open club.** The club may gather what it already has (adopted decisions, minutes, budget and outcome, offices) on one page for its members. | P3.10 | idea |
| D.4 | **Tools for meetings and members' say,** for clubs that want them: motions, voting registers, votes, polls. The statutes and the club decide; Laganda sets no rules of its own. | P2.4 | idea |
| D.5 | **Clubs shape Laganda.** Clubs propose and prioritise what is built next, in the open; how the project itself is governed. | D.1 | idea |

**Decided 2026-12-24 for D.1:** the cost is shared by the number of active
members, free for the smallest clubs and with a cap for the largest; the
maintainer's own working time is a line of its own in the open costs; a surplus
goes to a visible buffer, and the price is lowered when the buffer is full;
only what has a cost of its own costs extra (such as domains, SMS and
streaming), everything else is included for all; D.1 is in place before the
first invoice, the rest after phase 3. Amounts and limits remain to be decided.

## Phase 4 — Heavy and specialised

**The app on iPhone** ([P4.2](prompts/P4.2-ios.md), decided 2026-12-26).
Android comes first. The app is one code base, so what is tested on Android
holds for most of it; what differs is tested and adjusted on real iPhones
before the app goes to the App Store.

**Tournaments and match reporting.** A club sets up a tournament (a cup or
a short series), built on events and their sign-up (ADR 0038) and on
programmes (ADR 0054, P2.9), which hold the generated matches:

- **Fields and slots:** the venue's fields or courts (places, ADR 0034;
  facility booking from Phase 3 when it exists) with the times they are
  free and the match length per class.
- **Teams:** the club's own groups and guest teams from other clubs
  (registered through the event's sign-up, contact person by email;
  Laganda clubs can enter their own teams directly), sorted into classes
  (age, gender, level).
- **Format:** group stages and knockout rounds per class; seeding or a
  draw; a generated schedule over the fields and slots without clashes
  (no team twice at once, rest between matches), adjustable by hand.
- **Scoring:** rules per sport and class (points for a win, draw and loss,
  sets or periods, tie-breakers such as goal difference, goals scored and
  head-to-head; age classes where results are not shown, as federations
  require for younger children).
- **Results:** reported per match from the app by the match official or
  the team leaders (the other side confirms; the tournament's organisers
  correct), live standings and brackets in the app and on the club's
  public pages (Phase 3), notices to the teams' members when a schedule
  changes.
- **Match reports** for the club's own matches (activities of kind `match`,
  in tournaments or not): the result, who played, scorers and notes,
  feeding the team's statistics; names only through the PersonPresenter,
  players with protected identity never listed publicly (ADR 0022). They
  read the match record of P3.22 (ADR 0072); playing time stays with the
  coaches.
- Officials, referees and the score table are volunteer duties (ADR 0050).
  Needs an ADR and a prompt before it is built.

Calendar invitations by email with Accept/Decline from the native calendar
(iMIP, ADR 0021; lower priority, since the calendar feeds of P1.11 already
put the schedule in people's calendars with answer links) · automatic fair
distribution of volunteer duties by quota and unavailability, and a
register of people's qualifications (training, licences) for duties and
leaders (ADR 0050) · **live video and recordings** ([P4.1](prompts/P4.1-live-video.md),
[ADR 0090](adr/0090-live-video-and-recordings.md), decided 2026-12-26: a broadcast
started from a chat channel, e.g. a match sent to everyone in a group,
including supporters such as a grandparent who is in the group to watch its
matches; recordings kept per the club's retention) · filming a match as a
tool of the match documentation, recorded without a network and placed on the
match's clock (ADR 0072) · staff time reporting
and salary data with payroll export · bookkeeping integrations (Fortnox, Visma) · more country
packs · federation integrations · public API for third parties.
