# Architecture decision records

Short records of significant decisions, in the format: Context, Decision,
Consequences. Status is one of Proposed, Accepted, Superseded by NNNN.
Never rewrite an accepted ADR; supersede it with a new one.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-record-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-typescript-monorepo.md) | TypeScript monorepo (pnpm + Turborepo) | Accepted |
| [0003](0003-modular-monolith.md) | Modular monolith on NestJS + Fastify | Accepted |
| [0004](0004-postgresql-rls-multitenancy.md) | PostgreSQL, Drizzle, shared-schema multi-tenancy with RLS | Accepted |
| [0005](0005-identity-zitadel.md) | Authentication via Zitadel (OIDC) | Accepted |
| [0006](0006-authorization.md) | In-process relationship-based authorization | Accepted |
| [0007](0007-rest-openapi.md) | REST + OpenAPI from Zod; WebSocket for realtime | Accepted |
| [0008](0008-clients-nextjs-expo.md) | Next.js for web, Expo for iOS/Android | Accepted |
| [0009](0009-jobs-in-postgres.md) | Background jobs in Postgres (Graphile Worker) | Accepted |
| [0010](0010-valkey.md) | Valkey for cache, rate limiting and pub/sub | Accepted |
| [0011](0011-object-storage.md) | S3-compatible object storage | Accepted |
| [0012](0012-licensing-contributions.md) | AGPL-3.0, dependency allow list, DCO, app-store permission | Accepted |
| [0013](0013-hosting-billing.md) | Hosted + self-hosted from the same code; optional billing | Accepted |
| [0014](0014-backup-strategy.md) | Backups: pgBackRest, immutable off-site copies | Accepted |
| [0015](0015-country-packs.md) | Country packs for country-specific rules | Accepted |
| [0016](0016-own-chat.md) | Build chat in-house instead of Matrix | Accepted |
| [0017](0017-record-history.md) | Change history for every database record | Accepted |
| [0018](0018-self-signup-club-managers.md) | Self sign-up, club creation and club managers | Accepted |
| [0019](0019-groups-owners-waitlists.md) | Groups, group owners and waiting lists | Accepted |
| [0020](0020-identifiers-and-login-email.md) | Identifiers, login email and people without email | Accepted |
| [0021](0021-calendar-subscriptions.md) | Calendar subscriptions and answering from the phone's calendar | Accepted |
| [0022](0022-protected-identity.md) | Protected identity | Accepted |
| [0023](0023-global-tables-rls.md) | Row-level security for global tables and own relationships | Accepted |
| [0024](0024-api-tokens.md) | API tokens: JWT access token plus the bound ID token | Accepted |
| [0025](0025-authorization-engine.md) | Authorization engine: relationship sets, resource scopes and visibility | Accepted |
| [0026](0026-demo-data-location.md) | Demo data as data files in `docs/demodata/`, seeded by the API app | Accepted |
| [0027](0027-web-performance-budgets-in-ci.md) | Web shell: production build, CSP with Trusted Types, performance budgets in CI | Accepted |
| [0028](0028-mobile-app.md) | Mobile app: login, development tokens, encrypted cache, updates and per-account rate limits | Accepted |
| [0029](0029-api-compatibility.md) | API compatibility: `/api/v1` only grows | Accepted |
| [0030](0030-backup-implementation.md) | Backups: one PostgreSQL image, ledger outside the backups, erasure core in SQL | Accepted |
| [0031](0031-entitlements-and-billing-skeleton.md) | Entitlements service, club access state and the billing skeleton | Accepted |
| [0032](0032-joining-and-transactional-email.md) | Joining: join requests, invitation secrets, cross-club lookups and transactional email | Accepted |
| [0033](0033-member-imports.md) | Member imports: jobs in the API process, CSV only, staging rows | Accepted |
| [0034](0034-activities-and-schedule.md) | Activities: materialised series and a per-group schedule read model | Accepted |
| [0035](0035-responses-and-attendance.md) | Responses and attendance: separate records, a roster by date, an offline outbox | Accepted |
| [0036](0036-call-ups.md) | Call-ups: only the people called up take part in an activity | Accepted |
| [0037](0037-governing-documents-and-settings.md) | Governing documents: club settings taken from adopted documents | Accepted (Phase 2) |
| [0038](0038-events-and-sign-up.md) | Events with sign-up: a container linked to activities through call-ups | Accepted |
| [0039](0039-notifications.md) | Notifications: a recipient-owned inbox, rendered when read, delivered by the worker | Accepted |
| [0040](0040-responsiveness.md) | Responsiveness: request budgets independent of hardware, one connection per request, cache-first apps | Accepted |
| [0041](0041-privacy.md) | Privacy: consents per purpose, leaving without open assignments, board-decided settings, retention as its own role | Accepted |
| [0042](0042-history-views.md) | History views: who reads history, the column policy, isolation from the everyday paths | Accepted |
| [0043](0043-waiting-lists.md) | Waiting lists: capacity, offers, admission and positions | Accepted |
| [0044](0044-calendar-feeds.md) | Calendar feeds: secret URLs served by the API, signed answer links behind a confirmation | Accepted |
| [0045](0045-billing-invoices-and-dunning.md) | Billing: invoices issued by ClubAdmin, calendar periods, VAT by seller, dunning to read-only | Accepted |
| [0046](0046-club-defined-roles.md) | Club-defined roles: permissions in a catalogue, roles per club | Accepted (P1.15 A1) |
| [0047](0047-child-safety-in-chat.md) | Child safety in chat: no adult alone with a child, open to guardians, a reviewing bot | Accepted |
| [0048](0048-car-pooling-and-attestation.md) | Car pooling, mileage and a general attestation flow | Accepted |
| [0049](0049-documents-meetings-and-signing.md) | Documents, meetings with structured minutes, signing in the app | Accepted |
| [0050](0050-volunteer-duties.md) | Volunteer duties: shifts, quotas per player, sign-up and swaps; automation later | Accepted |
| [0051](0051-reporting-plugins.md) | Plugins for grant reporting and background checks | Accepted |
| [0052](0052-assigned-tasks.md) | Assigned tasks: one system for duty shifts and meeting action items | Accepted |
| [0053](0053-announcements.md) | Announcements: one message, chosen channels, no text in push | Accepted |
| [0054](0054-programmes-and-templates.md) | Programmes and templates: a container for activities and shifts, copied without people | Accepted (built in P2.9) |
| [0055](0055-web-updates-in-place.md) | The web app updates in place; one tap for a single choice | Accepted (built in P2.7b) |
| [0056](0056-call-ups-across-groups-and-series.md) | Call-ups across groups and for series; revoking a call-up with a reason | Accepted (built in P2.10) |
| [0057](0057-contact-details-and-email-change.md) | Registrars see and change members' phone and address; changing one's login email with a code | Accepted (P2.7d) |
| [0058](0058-clothing-sizes-and-jersey-numbers.md) | Clothing sizes per person, asked twice a year until 20; jersey numbers per team | Accepted (P2.11) |
| [0059](0059-app-layout-and-density.md) | The app's layout: compact and comfortable densities, folding sections, swipe for a row's main action | Accepted (P3.1) |
| [0060](0060-step-up-in-the-app.md) | Step-up sign-in in the app: sign in again on `mfa-required` and `reauthentication-required`, retry once | Accepted (P3.2) |
| [0061](0061-profile-pictures-and-avatars.md) | Profile pictures: common and per club, processed by the worker, shown through the presenter like the name; generated avatars | Accepted (P3.3) |
| [0062](0062-dietary-needs.md) | Dietary choices and allergies per person, sealed, with explicit consent; seen by a group's leaders and a food-serving event's organisers | Accepted (P3.4) |
| [0063](0063-bookkeeping.md) | Bookkeeping: the club's own chart, vouchers, currencies at the Riksbank's rates, SIE 4; years locked on adoption and reopened only by several signatures; attestation prepared | Accepted (P3.5) |
| [0064](0064-payments.md) | Payments with the club's own agreement: providers as plugins (Swish, a fake provider), callbacks as hints, receipts, refunds with MFA, everything posted to the club's books | Accepted (P3.6) |
| [0065](0065-member-fees-and-invoices.md) | Member fees: plans with the club's own periods, instalments and groupings; invoice runs with preview; invoices paid through payment requests or by hand; OCR/KID and invoice rules from the country packs; credit notes, reminders, posting | Accepted (P3.7) |
| [0066](0066-automations-and-applets.md) | Automations and applets: versioned manifests without code, a curated trigger catalogue (events, dates, schedules), closed lists of conditions and actions, run as the installer with idempotency, no chains and limits; official applets in the repository, clubs' own reviewed by operators | Accepted (P3.18) |
| [0067](0067-watches.md) | Watches: federation news fetched once for all clubs by a hardened fetcher (feeds) or a reviewed plugin per site; the club's inbox with keywords, forwarding as an announcement draft, the `watch.item` trigger | Accepted (P3.19 part A) |
| [0068](0068-team-cash-desks.md) | Team cash desks: one desk per group in the club's name with its own ledger and a running balance, entries never edited (reversals), receipts as documents in the desk's folder, contributions as payment requests, money held for a desk, reconciliation; posted in series K with the group's cost centre | Accepted (P3.8) |
| [0069](0069-sections-and-collections.md) | Sections and collections: one tree of groups for leading and money (a section is a group, at most five levels), collections across the tree for reach only, inherited membership as reach not insight, derived through a closure table, money rolled up along the tree once | Accepted (built in P3.20) |
| [0070](0070-production-deployment-and-load-testing.md) | Production: signed images, compose, install and deploy scripts that keep the old version on failure, compatibility with the previous version tested in CI, builds per server, load tests through a load-test mode that refuses public URLs, optional local observability | Accepted (P3.16) |
| [0071](0071-product-name-laganda.md) | Product name Laganda: one configurable name in everything people see, the apps' store identifiers `eu.laganda.app` and `laganda://`, the hosted service on `laganda.eu`; the code's own `clubadmin` identifiers renamed once before launch (a one-time exception for the merged migrations) | Accepted (built in P3.21) |
| [0072](0072-match-documentation.md) | Match documentation: tools built into one frame on a match, an append-only event log and one clock from time stamps, recorded without a network, sports and formations as data that clubs extend, playing time for the coaches only | Accepted (P3.22: part A built) |
| [0073](0073-activity-profiles.md) | Activity profiles: what is special about an activity (words, kinds, fields, parts of a group, tools, game forms, rule cards) in one place that clubs extend; everything common stays common | Accepted (P3.23 built; P3.24 next) |
| [0074](0074-backup-vault.md) | A backup vault the server can write but neither read nor delete: public-key encrypted dumps at another provider, read back on the operator's machine | Accepted (S.2 part A) |
| [0075](0075-test-server.md) | The test server: production's twin on names of its own, the demo's people as data, logins for named testers only, email to them alone | Accepted (S.2 part B) |
| [0076](0076-club-budget.md) | Club budget: versions the club adopts, lines per group on accounts or categories, an outcome from monthly sums of the books or from each module, each amount once; papers for the annual meeting | Accepted (P3.10 part A) |
| [0077](0077-public-club-pages.md) | Public club pages: a registry of what can be public, marked by club and team, posts published by a checked pipeline, people only with a consent that is read at every request, never a child's family name, portrait or coming time and place | Accepted (P3.11, not built) |
| [0078](0078-shared-training-content.md) | Shared training content: a club publishes snapshots with a licence (CC BY, CC BY-SA or view only), credit kept as data, videos as links, reports after sharing | Accepted (P3.13; parts A and B built) |
| [0079](0079-facility-booking.md) | Facility booking: places made of units, requests decided as one, confirmed slots that the database keeps from overlapping, activities book their place through hooks | Accepted (P3.15) |
| [0081](0081-invoices-to-customers.md) | Invoices to customers: companies and others outside the club as payers in the fees module, lines from other modules, sent with the PDF by email | Accepted (P3.12, P3.15) |
| [0082](0082-my-training.md) | My training: workouts owned by the person and not by a club, forms of training as modules, shared per team and with mutual friends only, a run shown to others as a closed loop without start and end, routes to follow, own maps | Accepted (P3.25) |
| [0083](0083-where-the-money-goes.md) | Where the money goes: what each part of the club brings in and costs, shown to the members unless the board limits it, never judged | Accepted (D.2) |
| [0084](0084-operator-console.md) | The operator console: prepared actions with a reason, nothing of a club's without its yes, capabilities per operator, updates through a small service on the host, the database watched by numbers | Accepted (P3.26, not built) |
| [0085](0085-service-providers.md) | Service providers: companies with a boundary of their own, approved by operators, asked for quotes with numbers and never names, kinds of service as modules, a fee the provider pays and both see (its size open) | Accepted (P3.27, not built) |
| [0086](0086-app-against-the-test-server.md) | The app against the test server: a right given in production, an address built in, everything kept apart by server | Accepted (S.4) |
| [0087](0087-guide-for-new-clubs.md) | The guide for new clubs: steps that lead to the ordinary settings, one shared progress per club, a derived permission, older clubs not asked | Accepted |
| [0088](0088-text-editor.md) | One text editor for all formatted texts: ProseMirror with exactly our Markdown subset, the textarea stays the form's field, pictures in the text belong to what the text belongs to, the app gets the same editor in a web view | Accepted (P3.28, part A built) |
| [0089](0089-our-own-maps.md) | Our own maps: one map file from OpenStreetMap in our own storage, drawn with MapLibre, so nobody outside learns who looks at which map | Accepted (P3.30, not built) |
| [0090](0090-live-video-and-recordings.md) | Live video and recordings: only for signed-in people, the audience follows from where one starts, each group chooses who may film, through a server of our own and not peer to peer | Accepted (P4.1, not built; DPIA first) |
| [0091](0091-data-protection-contact.md) | The club's data protection contact: a role that receives questions and advises before something sensitive is turned on, while the club decides; an appointed officer is a choice | Accepted (P3.31, part A built) |
| [0092](0092-club-look.md) | A club can make Laganda look like the club: colours, logo and header on every page of the club and in the app, kept readable by the system; Laganda's own look is the starting point | Accepted (P3.32) |
| [0093](0093-association-work-and-what-a-group-shows.md) | Boards, committees and working groups have a profile of their own, suggested by the kind of group, and a group's profile says which functions it shows; never who may do what | Accepted (P3.35, being built) |
