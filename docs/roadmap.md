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
| [P2.1](prompts/P2.1-chat.md) | Chat: channels per group, open or closed, real time, "Mina kanaler", push per channel, child safety | ADR 0016, ADR 0047, `dpia-chat.md` |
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
sizes. What Phase 3 builds on:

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

### Order and work packages

The app comes first (decided 2026-11-30): it is what members and leaders
use daily, and a denser layout and the leaders' administration in the app
pay off before the money features add more screens. Payments come next as
one foundation that fees, the team cash desk, paying claims and buying out
duties all use. Content and help come last, when the screens they describe
have settled.

| ID | Work package | Depends on | Decisions |
|---|---|---|---|
| P3.1 | **A compact app.** Design tokens for density (spacing, row height, type scale) used by every screen; list rows of one or two lines with the touch target kept at 44 pt by the row, not by padding; section headers that collapse; swipe and long-press actions where lists have one main action (answer, mark, call up); a compact schedule (several activities per screen, the answer as a small control) and compact rosters and attendance; a setting for "Kompakt/Luftigt" (compact the default) and the system's font size respected; Maestro and screenshot checks for both. | — | ADR (app layout and density) |
| P3.2 | **Administration in the app.** For those who hold the permissions, on the phone: club roles (read and change a role's permissions with the same preview of who gains and loses what as the web, create, copy and archive roles), assigning roles to people and group roles to members, the club's members (search, profile, status), join requests and invitations (closes #17), a group's members and guests, waiting-list offers, attesting expense claims, planning duty shifts. Second factor and recent sign-in where the web asks for them (`@RequireMfa`, `@RecentAuth`). | P3.1 | — |
| P3.3 | **Payments foundation.** Payment providers as plugins per country (ADR 0051): Swish for Sweden and Vipps for Norway, cards through Stripe Connect; each club uses its own agreement, so ClubAdmin never holds the clubs' money. A payment request, its payment, refunds and reconciliation (`payments`, `payment_requests`), webhooks into the outbox, receipts, the club's payout account; works with billing off (self-hosted). | — | ADR (payments and money handling), issue for the provider agreements |
| P3.4 | **Member fees and invoicing.** Fee plans per membership type, group and season (family caps and sibling discounts, part-year rules), invoices to members or the guardians who pay, reminders, paid by Swish/card (P3.3) or bank giro reference, credit notes, an export for the bookkeeping (SIE export comes in Phase 4); a member's fees in "Mina avgifter" on web and app. | P3.3 | ADR (fees, invoices and VAT for associations) |
| P3.5 | **Team cash desk.** A ledger per group (lagkassa): deposits and costs with receipts (photo from the app), contributions requested from the team's families through P3.3, the balance shown to the team's leaders and the treasurer, the club's overview of every cash desk. | P3.3, P3.2 | — |
| P3.6 | **Paying claims and buying out duties.** Attested claims (mileage first, then receipts for purchases, ADR 0048) paid in batches (a bank file or Swish payouts where the provider allows), marked paid; buying out a duty shift or quota share at the club's price, paid through P3.3, marking the shift bought out (ADR 0050 decision 9). | P3.3 | ADR 0048 and 0050 amended |
| P3.7 | **Club budget.** A budget per season for the club and its groups, the outcome from fees, cash desks, claims and buy-outs, follow-up for the board and treasurer; documents to the annual meeting (ADR 0049). | P3.4, P3.5, P3.6 | — |
| P3.8 | **Public club pages.** A public website per club (`/c/<slug>`): the club, its groups with open places and the waiting list's join form, public documents (ADR 0049), public events and their sign-up, news from announcements marked public, contact; the club's colours and logo; protected people never shown; a custom domain later. | — | ADR (public pages, caching, privacy) |
| P3.9 | **Sponsors.** A register of sponsors and agreements (amount, period, exposure), sponsor placements on the public pages and in the app (logos, no tracking, never targeted at children), the sponsor's invoice through P3.4. | P3.4, P3.8 | — |
| P3.10 | **Training plan library.** Exercises and session plans (text, images, video links), versioned; shared within the club, with other clubs or publicly under a chosen licence (CC BY, CC BY-SA or all rights reserved), copied and adapted; attached to activities and series so the leaders see the plan in the app. | P3.1 | ADR (shared content across clubs, licences) |
| P3.11 | **Facility booking.** Bookable places and their parts (a field, half a hall), opening hours, booking requests from groups and outside renters, approval, conflicts with activities shown at once, prices and invoices through P3.4; activities and programmes book their place (ADR 0034, ADR 0054). | P3.4 | ADR (booking model) |
| P3.12 | **User documentation and help in the apps.** A help site per role in sv, en and nb with screenshots taken from the demo data by the end-to-end tests (kept current by CI), also shown to clubs considering ClubAdmin; help in the web and app at the point of use (a "?" per page linking to its section, short explanations of permissions and settings). | the screens above | — |

Alongside, from the open issues: the club page's administrators by
permission instead of the role key (#25), the club's full export (#24),
synchronous invalidation of authorization caches (#8), and whether the app
can connect to self-hosted servers (#12, a decision needed before P3.1
ships to the stores).

**Open decisions for Phase 3** (each settled in its ADR before its
prompt): the payment providers to start with and whether a club needs its
own Swish/Vipps agreement (P3.3; proposed yes, so the platform never
handles club money); VAT and the invoice rules for associations (P3.4);
whether fees and payments are an entitlement of a paid plan when billing is
on (`entitlements`, ADR 0031); the licences offered for shared training
plans (P3.10); and the public pages' address scheme and custom domains
(P3.8).

## Phase 4 — Heavy and specialised

**Tournaments and match reporting.** A club sets up a tournament (a cup or
a short series), built on events and their sign-up (ADR 0038) and on
programmes (ADR 0054, P2.9), which hold the generated matches:

- **Fields and slots:** the venue's fields or courts (places, ADR 0034;
  facility booking from Phase 3 when it exists) with the times they are
  free and the match length per class.
- **Teams:** the club's own groups and guest teams from other clubs
  (registered through the event's sign-up, contact person by email;
  ClubAdmin clubs can enter their own teams directly), sorted into classes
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
  players with protected identity never listed publicly (ADR 0022).
- Officials, referees and the score table are volunteer duties (ADR 0050).
  Needs an ADR and a prompt before it is built.

Calendar invitations by email with Accept/Decline from the native calendar
(iMIP, ADR 0021; lower priority, since the calendar feeds of P1.11 already
put the schedule in people's calendars with answer links) · automatic fair
distribution of volunteer duties by quota and unavailability, and a
register of people's qualifications (training, licences) for duties and
leaders (ADR 0050) · live streaming and recordings (a video broadcast
started from a chat channel, e.g. a match sent to everyone in a group,
including supporters such as a grandparent who is in the group to watch its
matches; recordings kept per the club's retention) · staff time reporting
and salary data with payroll export · bookkeeping integrations (SIE, Fortnox, Visma) · more country
packs · federation integrations · public API for third parties.
