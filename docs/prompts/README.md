# Implementation prompts

Each work package in [`../roadmap.md`](../roadmap.md) gets one prompt file here,
named `<id>-<slug>.md` (e.g. `P0.4-database-foundation.md`). A prompt is handed
to an AI coding agent (or a human contributor) together with `CLAUDE.md`, and is
also posted as a GitHub issue.

Prompts reference the foundation documents and ADRs instead of repeating them.
Keep each prompt small enough for one reviewable PR (a few days of work at most).

Use [`_template.md`](_template.md). Prompt files are written just before the
work package starts, so they reflect what already exists in the code.

Foundation (Phase 0) prompts are infrastructure-heavy, so they use a single
**Scope** section instead of user stories, data model and API sections.

## How to use a prompt

Give the agent: "Implement `docs/prompts/<file>` following `CLAUDE.md`.
Work on the branch the maintainer names (agents other than the maintainer's
main agent: their own branch, and `MISTRAL.md`), commit with sign-off, keep
CI green, and update the docs the prompt names." Review the result against the prompt's acceptance criteria
before starting the next one.

## Phase 0 — Foundation

| Prompt | Depends on |
|---|---|
| [P0.1 Monorepo scaffolding](P0.1-monorepo-scaffolding.md) | — |
| [P0.2 Local environment](P0.2-local-environment.md) | P0.1 |
| [P0.3 API and worker skeletons](P0.3-api-and-worker-skeleton.md) | P0.2 |
| [P0.4 Database foundation](P0.4-database-foundation.md) | P0.3 |
| [P0.5 Core domain](P0.5-core-domain.md) | P0.4 |
| [P0.6 Authentication](P0.6-authentication.md) | P0.5 |
| [P0.7 Authorization and person visibility](P0.7-authorization-and-visibility.md) | P0.6 |
| [P0.8 Seed data](P0.8-seed-data.md) | P0.7 |
| [P0.9 Web shell](P0.9-web-shell.md) | P0.8 |
| [P0.10 Mobile shell and per-account rate limits](P0.10-mobile-shell.md) | P0.9 |
| [P0.11 Backup and restore](P0.11-backup-and-restore.md) | P0.4 (can run in parallel) |
| [P0.12 Entitlements and billing skeleton](P0.12-entitlements-and-billing-skeleton.md) | P0.7 |

After P0.9 the maintainer can log in to the web app as any demo persona and
test the foundation by hand.

## Phase 1 — MVP (done, 2026-11-12)

Every Phase 1 prompt is implemented and CI is green on `main`. Prompts from
P1.8b on end with an **"As implemented"** section (what was built, the
deviations and the checks); ADRs record the decisions. P1.10 and P1.15 were
split into parts, each delivered and documented on its own.

| Prompt | Depends on |
|---|---|
| [P1.1 Sign-up, club creation, club managers, joining and invitations](P1.1-signup-clubs-and-joining.md) | P0.12 |
| [P1.2 Member register: search, filter, export](P1.2-member-register.md) | P1.1 |
| [P1.3 Guardians and children: add child, co-guardians, relatives, duplicates, own login, age transitions](P1.3-guardians-and-children.md) | P1.2 |
| [P1.3b Adding members by hand and importing them from a file](P1.3b-add-and-import-members.md) | P1.3 |
| [P1.4 Activities: recurring trainings, matches, locations, in-app calendar](P1.4-activities-and-calendar.md) | P1.3b |
| [P1.5 Responses (attending / not attending) and attendance taking](P1.5-responses-and-attendance.md) | P1.4 |
| [P1.6 Events with sign-up forms, deadlines, capacity and waiting lists](P1.6-events-and-sign-up.md) | P1.5 |
| [P1.6b Clean-up after hands-on testing: forms, groups, places, club settings, answers](P1.6b-cleanup-after-testing.md) | P1.6 |
| [P1.7 Notifications: email, push, in-app; preferences](P1.7-notifications.md) | P1.6b |
| [P1.8a Privacy I: consents, leaving, privacy policy, retention](P1.8a-consents-leaving-retention.md) | P1.7 |
| [P1.8b Privacy II: download my data, account deletion, ward erasure](P1.8b-export-and-erasure.md) | P1.8a |
| [P1.9 Audit log and record-history UI](P1.9-audit-and-history-ui.md) | P1.8b |
| [P1.10a Groups admin: owners, seasons, members, archiving](P1.10a-groups-owners-and-members.md) | P1.9 |
| [P1.10b Waiting lists: applying, offers, admission](P1.10b-waiting-lists.md) | P1.10a |
| [P1.11 Calendar subscriptions with answer links](P1.11-calendar-subscriptions.md) | P1.5 |
| [P1.12 Protected identity UI and profile view log](P1.12-protected-identity-ui.md) | P1.9 |
| [P1.13 Billing: plans, subscriptions, invoices, card payments](P1.13-billing.md) (parts A and B) | P0.12 |
| [P1.14 Review fixes and clean-up before Phase 2](P1.14-review-fixes.md) (findings 1–5; finding 6 moved to P1.15 A4) | P1.13 |
| [P1.15 Club-defined roles and permissions, club types](P1.15-roles-and-permissions.md) (parts A1–A4 and B) | P1.14 |

Findings from the maintainer's review of Phase 1 go into a new review
prompt (like P1.14) before Phase 2 starts.

## Phase 2 — Communication and compliance

| Prompt | Depends on |
|---|---|
| [P2.1 Chat: channels, real time, "Mina kanaler", child safety](P2.1-chat.md) (parts A–C) | P1.15 |
| [P2.2 Documents I: file archive, audiences, documents attached to notices](P2.2-file-archive.md) | P1.15 |
| [P2.3 Announcements: the board, email and push in one message](P2.3-announcements.md) | P2.2 (audiences) |
| [P2.4 Documents II and meetings: governing documents, agendas, minutes, signing](P2.4-governing-documents-and-meetings.md) | P2.2 |
| [P2.5 Car pooling, mileage and a general attestation flow](P2.5-car-pooling-and-attestation.md) | P1.15 |
| [P2.6 Volunteer duties](P2.6-volunteer-duties.md) | P2.4 (tasks, ADR 0052), P2.5 |
| [P2.7 Plugins for grant reporting and background checks; LOK and LAM](P2.7-reporting-plugins.md) | P1.15 |
| [P2.8 Background-check plugins for Sweden and Norway; tracking screens](P2.8-background-check-plugins.md) | P2.7, P2.1, P2.6 |
| [P2.7b Web fixes from testing: updates in place and one-tap answers (ADR 0055), leaders answer too, car pools in one tap, roles overview, navigation, search as you type, unsaved changes, waiting lists, chat, role names, demo data](P2.7b-web-feedback-fixes.md) | P2.7 |
| [P2.7c Fixes from testing: car pools in the answer, field errors in forms, removing places, the club menu, an Administration page](P2.7c-testing-fixes.md) | P2.7b |
| [P2.7d Fixes from testing: contact details for the registrar, own profile and email, a series' place per weekday, single sessions from the series, rides in one menu, Home as the schedule](P2.7d-testing-fixes.md) | P2.7c |
| [P2.7g Mobile: attendance, creating activities, announcements, car pools and chats in the app](P2.7g-mobile-everyday-actions.md) | P2.7d |
| [P2.9 Programmes and templates: cups, camps, match days copied to new dates](P2.9-programmes-and-templates.md) | P2.6, P1.6 |
| [P2.10 Call-ups across groups, for series, and revoking a call-up](P2.10-call-ups-across-groups.md) | P2.7b |
| [P2.11 Clothing sizes and jersey numbers](P2.11-clothing-sizes-and-jersey-numbers.md) | P2.10 |

## Phase 3 — The app for everyone, money and content

| Prompt | Depends on |
|---|---|
| [P3.1 A compact app](P3.1-compact-app.md) | P2.7g |
| [P3.2 Administration in the app](P3.2-administration-in-the-app.md) | P3.1 |
| [P3.3 Profile pictures](P3.3-profile-pictures.md) | P3.1 |
| [P3.4 Dietary choices](P3.4-dietary-choices.md) | P2.11 |
| [P3.5 Bookkeeping](P3.5-bookkeeping.md) | P3.4 |
| [P3.6 Payments](P3.6-payments.md) | P3.5 |
| [P3.7 Member fees and invoicing](P3.7-member-fees.md) | P3.6 |
| [P3.11 Public club pages](P3.11-public-club-pages.md) (parts A–C) | P3.3, P3.22 |
| [P3.11b Club addresses: subdomains and own domains](P3.11b-club-domains.md) | P3.11, P3.21 |
| [P3.18 Automations and applets](P3.18-automations-and-applets.md) | P3.7 |
| [P3.19 Watching federations and foundations](P3.19-watches-and-foundations.md) | P3.18 |
| [P3.8 Team cash desk](P3.8-team-cash-desk.md) | P3.6, P3.2 |
| [P3.16 Production deployment, updates and load tests](P3.16-production-and-load.md) | P3.1–P3.15 |
| [P3.17 Over-the-air app updates](P3.17-app-updates.md) | P3.16 |
| [P3.20 Sections and collections](P3.20-sections.md) | P3.8 |
| [P3.21 Product name: Laganda](P3.21-product-name.md) | P3.16 |
| [P3.22 Match documentation and playing time](P3.22-match-documentation.md) | P1.5, P2.10, P2.11 |
| [P3.23 Activity profiles: sport, music and scouting](P3.23-activity-profiles.md) | P3.20, P3.22 |
| [P3.24 Volleyball at every level, beach, and rule cards](P3.24-volleyball-and-rule-cards.md) | P3.23 |
| [P3.12 Sponsors](P3.12-sponsors.md) (parts A–D) | P3.7; part D: P3.11 |
| [P3.13 Training plan library](P3.13-training-library.md) (parts A–D) | P3.1 |
| [P3.14 User documentation and help in the apps](P3.14-user-help.md) (parts A–E) | the frame: —; the texts: the screens they describe |
| [P3.15 Integration plugins and facility booking](P3.15-facility-booking.md) (parts A–F) | P3.7; part F: P3.11 |
| [P3.25 My training](P3.25-my-training.md) (parts A–F) | P3.9–P3.15 |
| [P3.26 The operator console and the care of the database](P3.26-operator-console.md) (parts A–F) | part A: —; B–E: P3.16, P3.17; part F: D.1 |
| [P3.27 Service providers: travel first](P3.27-service-providers.md) (parts A–D) | the first clubs running, P2.5, P3.26 part B; part C: D.1 |
| [P3.28 A text editor for all formatted texts](P3.28-text-editor.md) (parts A–D) | part A: P3.13; B: P3.11; C: P2.4, P3.18; D: B and the first app build |
| [P3.29 A group's files, and a blog for whom it chooses](P3.29-group-files-and-blog.md) (parts A–D) | P2.2, P3.11 part B, P3.20; parts B–D: P3.28 part B |
| [P3.30 Maps from our own server](P3.30-maps.md) (parts A–C) | —; before P3.25 |
| [P3.31 The club's data protection contact](P3.31-data-protection-contact.md) (parts A–D) | —; part D: P3.26 |
| [P3.32 The club's own look](P3.32-club-look.md) (parts A–C) | P3.11 A |
| [P3.33 Easier to use: the web](P3.33-easier-web.md) (parts A–F) | —; try with five people before B and C |
| [P3.34 Easier to use: the app](P3.34-easier-app.md) (parts A–E) | part A: —; B, C and E: P3.33 parts A–C |
| [P3.35 Association work, and what a group shows](P3.35-association-work.md) | P3.23, P3.33 part D, P3.34 part C |
| [P4.1 Live video and recordings](P4.1-live-video.md) (parts A–D) | P3.22, P3.31 parts A–B; part A (DPIA and trial) can start earlier |
| [P4.2 The app on iPhone](P4.2-ios.md) (parts A–C) | the app in use on Android; an Apple Developer account |

The prompts are numbered in the order they are built. Each prompt is checked against the code as it is when it
starts (as P1.15 B was) and adjusted before it is implemented. Permissions
are entries in the catalogue (ADR 0046); each prompt names the template
roles that get a new permission, and every club can change its roles.

## Fas S — Security before launch

| Prompt | Depends on |
|---|---|
| [S.1 Security before launch](S.1-security-before-launch.md) | P0.6, P0.11, P1.1 |
| [S.2 Before the first production server](S.2-before-the-first-server.md) | S.1, P3.16 |
| [S.3 Laganda against the NCSC's recommendations](S.3-ncsc-recommendations.md) | S.2 |
| [S.4 The app against the test server](S.4-app-against-the-test-server.md) | S.2, P3.17 |

## Fas D — Democratic club governance

| Prompt | Depends on |
|---|---|
| [D.2 Where the money goes in the club](D.2-where-the-money-goes.md) | P3.10 |
