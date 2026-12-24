# Laganda

**Open-source management system for clubs: sport, music, scouting and more.**

Laganda helps clubs run their members, teams, activities, communication and
administration in one place, on the web, Android and iOS. It is inspired by
SportAdmin, MyClub and laget.se, but open source (AGPL-3.0). It can be used
as a hosted service or self-hosted by organisations that have the capacity to
run it.

## Why

Laganda aims to be the Wikipedia of non-profit clubs: a shared tool that
everyone may use, inspect and improve, at the lowest possible running cost. We
call it **democratic club governance**, and it rests on **openness,
accessibility and security**, for individuals and for clubs. Running it costs
money and clubs share that cost, so the hosted service may send invoices; what
it costs, and how the cost is shared, is to be open to all.

Read the manifesto: [English](MANIFESTO.md), [svenska](MANIFESTO.sv.md).

> **Status:** Phases 1 and 2 are built, and most of Phase 3 (money, the app
> for everyone, activity profiles, automations). The API, the background
> worker, the web app and the Android/iOS app run end to end on demo data,
> and the first production server is being prepared. No club uses it for
> real yet, and there are no release dates; see the [roadmap](docs/roadmap.md).

## What it does today

**Members and groups**

- **Members, families and groups.** One person, many clubs and roles;
  guardians and children (with or without their own login), bonus parents,
  contact persons; the member register with filters, CSV export and import
  ([domain model](docs/domain-model.md)).
- **Joining.** Sign-up, finding a club and applying, invitations by link,
  code or email, creating a club, handing over club management
  ([ADR 0018](docs/adr/0018-self-signup-club-managers.md)).
- **Teams, sections and training groups** in a hierarchy, seasons, capacity
  and waiting lists; sections have leaders of their own
  ([ADR 0019](docs/adr/0019-groups-owners-waitlists.md),
  [ADR 0043](docs/adr/0043-waiting-lists.md),
  [ADR 0069](docs/adr/0069-sections-and-collections.md)).
- **Roles the club defines itself**, from a catalogue of permissions
  ([ADR 0046](docs/adr/0046-club-defined-roles.md)).
- **About a person:** profile pictures, clothing sizes, jersey numbers,
  dietary choices and allergies (with consent)
  ([ADR 0058](docs/adr/0058-clothing-sizes-and-jersey-numbers.md),
  [ADR 0061](docs/adr/0061-profile-pictures-and-avatars.md),
  [ADR 0062](docs/adr/0062-dietary-needs.md)).

**Activities**

- **Trainings, matches and meetings**, recurring like in a calendar app;
  group and club calendars and "My schedule" across clubs; calendar
  subscriptions ([ADR 0034](docs/adr/0034-activities-and-schedule.md),
  [ADR 0044](docs/adr/0044-calendar-feeds.md)).
- **Answers, call-ups and attendance**, also across groups
  ([ADR 0035](docs/adr/0035-responses-and-attendance.md),
  [ADR 0056](docs/adr/0056-call-ups-across-groups-and-series.md)).
- **Events with sign-up; cups, camps and match days** as programmes with
  meals and duty shifts, copied to new dates
  ([ADR 0038](docs/adr/0038-events-and-sign-up.md),
  [ADR 0054](docs/adr/0054-programmes-and-templates.md)).
- **Volunteer duties and car pooling**, with mileage claims and attestation
  ([ADR 0048](docs/adr/0048-car-pooling-and-attestation.md),
  [ADR 0050](docs/adr/0050-volunteer-duties.md)).
- **Activity profiles** give a group the words, fields and tools of what it
  does: sport, music (repertoire, sheet music, concert programmes) and
  scouting (patrols, badges); clubs make their own without code
  ([ADR 0073](docs/adr/0073-activity-profiles.md)).
- **Match documentation in the app**, also without a network: line-ups,
  playing time, score and the coach's notes; volleyball from kids' levels to
  beach, with the rules at hand
  ([ADR 0072](docs/adr/0072-match-documentation.md)).

**Communication and documents**

- **Chat** in groups and the club, built for children: no adult is alone
  with a child, parents see their child's chats, and reports go to the
  club's safeguarding officers
  ([ADR 0047](docs/adr/0047-child-safety-in-chat.md),
  [DPIA](docs/dpia-chat.md)).
- **Announcements and notifications** in the app, by push and by email, with
  per-person settings ([ADR 0039](docs/adr/0039-notifications.md),
  [ADR 0053](docs/adr/0053-announcements.md)).
- **Documents and board work:** a file archive, governing documents,
  agendas, minutes and signing in the app
  ([ADR 0049](docs/adr/0049-documents-meetings-and-signing.md)).

**Money**

- **Member fees and invoices**, with family caps and sibling discounts
  ([ADR 0065](docs/adr/0065-member-fees-and-invoices.md)).
- **Payments** through the club's own agreement; Swish so far
  ([ADR 0064](docs/adr/0064-payments.md)).
- **Bookkeeping**: double entry, the club's own chart of accounts, SIE 4
  ([ADR 0063](docs/adr/0063-bookkeeping.md)).
- **Team cash desks** with receipts from the app
  ([ADR 0068](docs/adr/0068-team-cash-desks.md)).

**Reports and automation**

- **Plugins** for grant reporting (LOK-stöd, the Norwegian samordnet
  rapportering) and background checks ([plugins](docs/plugins.md)).
- **Automations:** "when this happens, do that", ready-made or the club's own
  ([ADR 0066](docs/adr/0066-automations-and-applets.md)), and news from
  federations ([ADR 0067](docs/adr/0067-watches.md)).

**Privacy, security and operations**

- **Privacy.** Consents, "download my data", account deletion, retention,
  protected identity, record history and the audit log
  ([GDPR](docs/gdpr.md)).
- **Security.** Each club's data is kept apart in the database, two-factor
  authentication for sensitive pages, breached passwords refused
  ([security](docs/security.md)).
- **Operations.** Installation and updates by script, a test server beside
  production, point-in-time backups and an encrypted off-site copy that the
  server can write but not read
  ([production](docs/operations/production.md),
  [backup and restore](docs/operations/backup-restore.md)); performance
  budgets checked in CI ([performance](docs/performance.md)).
- **Optional billing** for a hosted service, off by default
  ([hosting and billing](docs/hosting-and-billing.md)).

Swedish, English and Norwegian (bokmål); country packs for Sweden and Norway.

## Planned

From the [roadmap](docs/roadmap.md): paying claims and buying out duties, a
club budget, public club pages at the club's own address, sponsors, a
training plan library, help in the apps, facility booking, and app updates
from our own server (the rest of Phase 3); tournaments, live
streaming, payroll and bookkeeping integrations (Phase 4).

## Getting started (development)

### Prerequisites

- **Node.js 24** (the exact version is in `.nvmrc`). Install it with a version
  manager instead of the system package, which is often older:

  ```bash
  curl -fsSL https://fnm.vercel.app/install | bash   # installs fnm
  source ~/.bashrc
  cd ClubAdmin
  fnm install && fnm use                              # reads .nvmrc
  node -v                                             # v24.x
  ```

  To switch automatically when entering the folder, use
  `eval "$(fnm env --use-on-cd)"` in `~/.bashrc`. nvm works too
  (`nvm install && nvm use`).
- **pnpm** via Corepack (bundled with Node): `corepack enable`. The pnpm version
  is pinned in `package.json`.
- **Docker** with Compose v2: Docker Desktop on macOS and Windows, Docker Engine
  on Linux.

### Windows (WSL2)

Develop inside WSL2 (Ubuntu), not in Windows directly:

1. **Clone the repository inside WSL**, e.g. `~/ClubAdmin`, not under
   `/mnt/c/...`. On the Windows drive, installs are many times slower and file
   watching does not work.
2. **Docker:** install Docker Desktop on Windows, then enable
   *Settings → Resources → WSL integration* for your Ubuntu distro and open a
   new WSL terminal. `docker version` inside WSL should show both client and
   server.
3. Install Node 24 inside WSL as above.
4. **Android app:** the emulator runs in Windows; `docs/android-emulator.md`
   has every step (Android Studio, `adb` from WSL, the emulator's hosts file,
   and the ready-made build from CI).

#### Troubleshooting on Windows

Problems seen on a Windows machine and how they were solved:

| Symptom | Cause | Fix |
|---|---|---|
| Explorer says `\\wsl.localhost\Ubuntu` "is not available", and `Import-Certificate` (printed by `pnpm dev:trust-ca`) says "The certificate file could not be found", although WSL works in the terminal | Windows' access to the WSL files had stopped working | `wsl --shutdown` in PowerShell, open the Ubuntu terminal again, run the `Import-Certificate` command again |
| After that, `pnpm dev:doctor` shows `garage` and `caddy` as **exited** (their logs look normal, the health status stays `starting`) | Docker Desktop did not start those containers again after the WSL restart | `pnpm dev:services` starts them |
| `pnpm dev:services` then fails with `ECONNRESET` (`Database: ECONNRESET, trying again…`) | Docker Desktop's port forwarding to the containers that kept running (PostgreSQL) was stale after the WSL restart | `pnpm dev:down && pnpm dev:services` (stops and starts all containers; data is kept). If that does not help, restart Docker Desktop |
| Firefox: **SEC_ERROR_BAD_SIGNATURE** ("Den andra partens certifikat har en ogiltig signatur") on `https://laganda.localhost`; Firefox's own list of certificate authorities has no Caddy entry | Caddy's local CA had been created anew (e.g. after `pnpm dev:clean` or removing the `caddy-data` volume), but Windows still trusted the old "Caddy Local Authority" root with the same name. Firefox takes the Windows roots, so it checked the new server certificate against the old root | 1. In WSL, `pnpm dev:trust-ca` (exports the current root to `.local/caddy-root.crt`), then `openssl x509 -in .local/caddy-root.crt -noout -fingerprint -sha1` shows its SHA-1. 2. In PowerShell, `Get-ChildItem Cert:\CurrentUser\Root, Cert:\LocalMachine\Root \| Where-Object Subject -like "*Caddy*" \| Format-List Subject, Thumbprint, NotBefore` lists the Caddy roots Windows trusts (`Thumbprint` is the SHA-1 without colons). 3. Remove each one with another thumbprint: `Remove-Item Cert:\CurrentUser\Root\<thumbprint>` (in `LocalMachine`, from an administrator PowerShell). 4. If the current root is not in the list, run the `Import-Certificate` command that `pnpm dev:trust-ca` printed. 5. Restart Firefox completely. Chrome and Edge use the same Windows roots |
| The login page opens on `http://localhost:3000`, but every persona answers **403 Forbidden** | Port 3000 is Next.js without Caddy; logging in only accepts forms from the app's own origin (`PUBLIC_WEB_URL`, `https://laganda.localhost`), and the session cookies are HTTPS-only | Open **https://laganda.localhost/login** instead (Chrome, Edge and Firefox resolve `*.localhost` themselves) |
| `pnpm dev:doctor` warns that `*.localhost` names do not resolve | Programs inside WSL (the API, the tools) need the names; browsers on Windows do not | Add `127.0.0.1 laganda.localhost api.laganda.localhost auth.laganda.localhost mail.laganda.localhost` to `/etc/hosts` in WSL (if it is gone after a WSL restart, to `C:\Windows\System32\drivers\etc\hosts`) |

### First run

```bash
corepack enable
pnpm install
pnpm dev:doctor      # checks Node, Docker, ports, certificates; prints fixes
pnpm dev:services    # PostgreSQL, Valkey, Zitadel, Garage, Mailpit, Caddy
pnpm dev:trust-ca    # once, so browsers trust https://laganda.localhost
pnpm dev             # services + apps
```

`pnpm dev` seeds the demo scenario on its first start (clubs, groups,
personas and activities, [docs/seed-data.md](docs/seed-data.md));
`pnpm db:reset` starts over. See [`docs/development.md`](docs/development.md) for
daily use and troubleshooting, and `CLAUDE.md` for all commands and rules.

### Where things are

| What | Where |
|---|---|
| The web app | https://laganda.localhost |
| The login service (Zitadel itself, not the app) | https://auth.laganda.localhost |
| The API | https://api.laganda.localhost/api/v1 |
| All email the system sends (Mailpit) | http://127.0.0.1:8025 |

### Logging in

- **As a demo persona:** https://laganda.localhost/login lists the
  personas (`DEV_AUTH`, development only), grouped by club, each with what it
  tests. Tick "as if logged in with two-factor authentication" for pages that
  need it (club managers' settings, roles).
- **With your own account:** "Create an account" on the same page. The
  verification code is sent to Mailpit, not to your real inbox. Stuck on
  Zitadel's "Activate your user account"? Use "Log in with another account"
  on the login page ([troubleshooting](docs/development.md)).
- `pnpm dev:idp-sync` makes the personas real Zitadel users (password
  `demo-password-123`).

### Joining a club

A new person completes their profile, then on the start page either
**finds a club** (`/clubs/find`) and applies (the club's managers decide;
the person gets a notice), **uses an invitation** (a link or a code), or is
**invited by email** by a club manager or registrar. In the demo:
Strandvikens VK approves applications (Anna or Sara: "Ansökningar"), IK
Norrbacka lets everyone join at once, Fjordvik IL only by invitation
(`pnpm db:seed` prints its invitation link and code).

### The mobile app

`pnpm --filter @laganda/mobile android` / `ios` / `start` builds and runs
the development app ([development](docs/development.md), "Mobile app");
[docs/android-emulator.md](docs/android-emulator.md) covers the emulator on
Windows/WSL and the ready-made build from CI.

### Billing on and off

Billing is off by default (`BILLING_ENABLED=false`): self-hosted
installations see nothing of it. Turn it on in `.env.local` to try plans,
invoices and the fake card provider
([hosting and billing](docs/hosting-and-billing.md)).

## Running it yourself

Laganda can be self-hosted on one Linux machine with Docker:
`scripts/install.sh` installs it from ready-made images and
`scripts/deploy.sh` updates it. Follow
[docs/operations/production.md](docs/operations/production.md), or the
checklist in Swedish,
[docs/operations/steg-for-steg.md](docs/operations/steg-for-steg.md).

## Documentation

| Document | Contents |
|---|---|
| [MANIFESTO.md](MANIFESTO.md) | Why Laganda exists and what it stands for ([svenska](MANIFESTO.sv.md)) |
| [CLAUDE.md](CLAUDE.md) | Conventions and rules for anyone (human or AI) writing code here |
| [docs/development.md](docs/development.md) | Daily development, logging in, tests, troubleshooting |
| [docs/android-emulator.md](docs/android-emulator.md) | The Android emulator on Windows/WSL, the CI build |
| [docs/vision.md](docs/vision.md) | Goals, users, scope, non-goals |
| [docs/architecture.md](docs/architecture.md) | System design, stack, repository layout |
| [docs/domain-model.md](docs/domain-model.md) | Core entities: people, clubs, teams, roles, guardians |
| [docs/security.md](docs/security.md) | Threat model and security controls |
| [docs/api/](docs/api/problems.md) | API conventions: problem details, the data export format |
| [docs/ncsc.md](docs/ncsc.md) | The NCSC's recommendations: what is met and what is not |
| [docs/operations/incident.md](docs/operations/incident.md) | What to do in a security incident |
| [docs/operations/production.md](docs/operations/production.md) | Installing, updating and running a server; the test server |
| [docs/operations/steg-for-steg.md](docs/operations/steg-for-steg.md) | Checklist in Swedish for setting up the servers |
| [docs/operations/second-factor.md](docs/operations/second-factor.md) | Two-factor authentication: testing the apps, lost phones |
| [docs/operations/google-play.md](docs/operations/google-play.md) | Publishing the Android app |
| [docs/operations/backup-restore.md](docs/operations/backup-restore.md) | Backup, restore and disaster recovery |
| [docs/performance.md](docs/performance.md) | Performance budgets and design rules |
| [docs/gdpr.md](docs/gdpr.md) | Privacy and data protection |
| [docs/hosting-and-billing.md](docs/hosting-and-billing.md) | Hosted vs self-hosted, optional billing |
| [docs/licensing.md](docs/licensing.md) | AGPL-3.0 and dependency licence policy |
| [docs/roles-and-permissions.md](docs/roles-and-permissions.md) | Every permission and the built-in roles (generated) |
| [docs/plugins.md](docs/plugins.md) | Plugins: grant reporting (LOK, samordnet rapportering) with the rules' sources, background checks |
| [docs/seed-data.md](docs/seed-data.md) | Demo clubs and personas for development |
| [docs/roadmap.md](docs/roadmap.md) | Phases and modules |
| [docs/adr/](docs/adr/README.md) | Architecture decision records (index) |
| [docs/prompts/](docs/prompts/README.md) | Implementation prompts, one per work package (index) |

## Contributing

Read [CLAUDE.md](CLAUDE.md) first: it holds the rules (tenant isolation,
audit, privacy, i18n, performance budgets) and the commands. Commits follow
Conventional Commits and are signed off (`git commit -s`, DCO); before
pushing, run `pnpm lint`, `pnpm typecheck`, `pnpm test` and, with the
services running, `pnpm test:integration`.

## License

Laganda is licensed under the [GNU Affero General Public License v3.0](LICENSE)
with an [additional permission for app-store distribution](LICENSE-APP-STORE-EXCEPTION.md).
If you run a modified version as a network service, you must offer its source
code to its users.
