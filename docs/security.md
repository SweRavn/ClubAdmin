# Security

Laganda holds personal data about children, contact details, health notes,
background-check status and money. Security is a primary requirement, not a
later phase. Backup and disaster recovery are in
[`operations/backup-restore.md`](operations/backup-restore.md).

## Threat model (summary)

| Threat | Example | Main controls |
|---|---|---|
| Cross-tenant leak | Bug lets club B read club A's members | Authorization module + RLS + tenant-isolation tests on every endpoint |
| Privilege escalation inside a club | Player edits roles; parent sees other children's data | Deny-by-default policies, relationship-based permissions, policy tests |
| Fake sign-ups / spam clubs | Bots creating accounts and clubs | Email verification, rate limits, proof-of-work challenges on suspicious requests, clubs per email domain and day, `CLUB_CREATION` policy, abandoned-club archiving |
| Account takeover | Phished admin password, a convincing AI-written message to a club leader | IdP with passkeys, mandatory MFA for elevated roles, rate limiting, breach-password check, session revocation |
| Malicious insider (club) | Leader exports all members' data | Least privilege, field-level scoping, export audit + alerts, rate limits on bulk reads |
| Malicious/compromised operator | Platform staff browsing data | No default operator access, time-limited support grants approved by the club, capabilities instead of one role, a reason and an audit event for every action, separate DB role |
| Exposure of a person with protected identity | Name in a roster, chat, photo, calendar feed or history view reveals a protected member | Central `PersonVisibility` service on every person-bearing output, no attendee names in calendar data, explicit chat acceptance, access log on profile views (ADR 0022) |
| Calendar feed URL leaks | Shared or forwarded `.ics` link | Secret per-person tokens (hashed), revocable and regenerable, no other people's names in feeds, answer links bound to one feed, person, occurrence and answer, behind a confirmation page; paths redacted from logs and traces (P1.11, ADR 0044) |
| Grooming / unsafe contact | Adult contacts a child privately | No adult–minor 1:1 chat without guardian, reporting, moderation, audit |
| Injection / XSS / CSRF | Stored XSS in a message | Parameterised queries (Drizzle), output encoding (React), strict CSP, sanitised rich text, SameSite cookies + CSRF tokens on BFF |
| Malicious upload | Malware in a document | Type allow list, size limits, ClamAV scan, serve from separate domain, `Content-Disposition: attachment` |
| Payment fraud | Someone with a treasurer's session, or an email in the treasurer's name, changes the account members pay to | A second factor and a fresh login to change it, audited; confirm by phone what is asked for by email ([incident.md](operations/incident.md)) |
| Supply-chain attack | Compromised npm package, image or open-source project | Lockfile, pinned versions and digests, seven days' wait, lifecycle scripts disabled by default, OSV scans of dependencies and images, signed images, SBOM |
| Compromised update server | Someone who controls the server or its storage serves their own code to every phone | Updates are signed with a key the server never has, and the app refuses anything else (P3.17, ADR 0028); the server's database role and storage key can only read; what is left is that updates can be withheld |
| The test server is taken over | Whoever controls it shows false content to the testers, or takes what they type on its login page | Named adults only, with a right that production gives and asks about again; its address is built into the app, never sent by a server; no token, ID, link or push address of production's goes there; a band on every screen; another password there; off for everybody with `TEST_SERVER_SWITCH=false` (ADR 0086) |
| New flaws used within hours | AI finds and exploits a published flaw before we update | Daily scans, critical fixes without the wait, images rebuilt weekly with the distribution's fixes and [fetched by the servers themselves](operations/production.md#automatic-security-updates), few exposed services, separated networks |
| Recorded now, decrypted later | Backups or traffic copied today, read by a future quantum computer | AES-256 for stored data, hybrid keys for the vault and TLS ([ncsc.md](ncsc.md#quantum-safe-cryptography)) |
| Ransomware / destructive breach | Attacker deletes DB and backups | Immutable (object lock) off-site copies of the database, the files, the deletion ledger and the audit events with separate credentials that cannot delete or loosen the lock; checked by every restore verification (docs/operations/backup-restore.md); a vault the server can write but not read (ADR 0074) |
| Denial of service | Login flooding, scraping | Rate limiting in Valkey, proof-of-work challenges, request size limits, timeouts, the hosting provider's filtering; no CDN at the start ([how to switch one on](operations/production.md#overload-protection)) |

[ncsc.md](ncsc.md) compares all of this with the recommendations of the
Swedish National Cyber Security Centre: what is met, and what is not.

## Controls

### Identity and sessions
- Zitadel (OIDC). Passkeys preferred; TOTP fallback. MFA mandatory for
  elevated roles (enforced by the API: `@RequireMfa`, from the `amr` claim of
  the ID token bound to the access token, ADR 0024).
- Login policy (`infra/zitadel/laganda.json`): email as login name,
  verified email before the first login (the login UI v2 asks for the
  emailed code, `EMAIL_VERIFICATION`; the API refuses unverified accounts),
  passkeys and TOTP/security keys,
  passwords of at least 15 characters and no other rules (a phrase of a few
  words; the NCSC's recommendation, the maintainer's decision 2026-12-24,
  [#49](https://github.com/SweRavn/Laganda/issues/49)),
  lockout after 10 failed password or code attempts (organisation level only,
  [#2](https://github.com/SweRavn/Laganda/issues/2)), unknown login names not
  revealed (registering with an address that has an account gives a general
  error), self-registration only when `USER_SIGNUP=open`. The login pages
  come from our own build of Zitadel's login UI v2 (`infra/zitadel/login-image`:
  upstream's source at a pinned commit plus our message files; built, signed
  and licence-checked in CI, pinned by digest). New
  passwords that have appeared in a known data breach are refused.
- Only what we use of Zitadel is open to the public: Caddy answers 404 for
  SAML, SCIM, logins through others and the debug pages, and nobody can
  register an organisation of their own (`pnpm auth:configure` turns off the
  form of Zitadel's older login pages). `scripts/smoke.sh` checks both.
- Breached passwords (S.1, ADR 0005): before Zitadel stores a new password
  (registration, change, reset, set by an administrator) it calls the API
  (an Actions v2 target; signed payload, a route Caddy serves on the Docker
  network only). The API asks Have I Been Pwned's range API with the first
  five hex characters of the SHA-1 and compares the rest itself, so neither
  the password nor its hash leaves the installation. Password, hash and
  prefix are never logged, traced or stored in the database (tests); the
  range answers, which are public data, are cached in Valkey for six hours
  by prefix. **It fails open** (the maintainer's decision, 2026-12-13): if
  Have I Been Pwned does not answer within two seconds, or the API is down,
  the password is accepted. The API logs the reason and the Zitadel user ID,
  counts it (`laganda.password_breach.checks`), and the alert
  `LagandaPasswordCheckUnavailable` fires when it persists.
  `PASSWORD_BREACH_CHECK=off` turns the check off (no internet access; run
  `pnpm auth:configure` afterwards).
- Access and ID tokens live 10 minutes; refresh tokens rotate on every use,
  expire after 30 days idle (90 days at most), and a rejected refresh (already
  used: possible theft) ends the session. Users see and revoke their sessions,
  browsers and app installations (`/api/v1/me/sessions`); revoking also ends
  the Zitadel session. Ending a Zitadel session does not invalidate the
  mobile app's refresh token, so a revoked app session goes on a deny list
  and the API refuses all its tokens, refreshed ones included, within
  seconds (ADR 0028). The list is the table `revoked_app_sessions` (a hash
  of the session ID, no person), written before the revocation is
  confirmed. Valkey holds a copy for the check on each request. When Valkey
  is unreachable or was emptied, PostgreSQL answers, so a revoked session
  stays refused.
- Mobile app: authorization code with PKCE in the system browser; the
  refresh token in the OS secure store (Keychain/Keystore, this device only),
  access tokens in memory; the cached data encrypted per account with a key
  in the secure store, excluded from device backups and wiped on logout or a
  change of account. A concert's sheet music (P3.23) and the pictures of
  training plans (P3.13) are kept as plain files in the app's own cache
  directory, and are wiped with the rest. Screens with protected people block screenshots
  (Android `FLAG_SECURE`) and blur the iOS app switcher. Development builds
  (persona picker, trust in the local CA) have their own app ID and are
  never published; the production bundle is checked for development code in
  CI.
- Web: tokens never reach the browser (BFF): they are stored in Valkey,
  encrypted with `SESSION_ENCRYPTION_KEY`. Cookies `__Host-session`
  (`HttpOnly; Secure; SameSite=Lax; Path=/`) and `__Host-csrf`; every login
  creates a new session ID (no session fixation); CSRF double-submit token and
  same-origin check on every state-changing request; `returnTo` accepts only
  paths on the site (no open redirect); login flows are bound to the browser
  by a state cookie (no login CSRF). Logout removes the session, revokes the
  refresh token and ends the Zitadel session.
- Rate limits: `/auth/*` 30 requests per IP and minute (BFF, Valkey); first
  logins (account creation) 10 per IP and minute, shared by all API instances
  through Valkey and **failing closed** (`503`) when Valkey is configured but
  unreachable, so an outage cannot be used to create accounts in bulk; the
  API limits below.
- Token contents are never logged (tests); rejected tokens are logged with the
  reason only.
- Step-up authentication for sensitive actions (exporting member data, viewing
  personal identity numbers, changing administrators, signing, the account
  the club's invoices are paid to): `@RecentAuth(minutes)`. Refunds, which
  only go back to the payer, need a second factor.
- `AUTH_ISSUER` never runs without `AUTH_AUDIENCE`: tokens for another
  application at the same Zitadel are refused. Production requires both and
  `ZITADEL_API_TOKEN`, and refuses placeholder values (ADR 0024).
- `DEV_AUTH` (log in as anyone) is refused unless `NODE_ENV=development` on a
  self-hosted deployment, in both API and web (tests). The one exception is
  a load-test stack (`LOAD_TEST=true`, P3.16, `load/README.md`): production
  mode with development tokens, refused on hosted deployments and whenever
  a public URL is not private (`localhost`, `.test`, `.internal`,
  `.localhost`, private addresses). Under `LOAD_TEST` the IP rate limits
  count per simulated client (`x-load-client`) instead of per address.

### Authorization
- Deny by default: the API refuses to start (and the test suite fails) if a
  route has no `@Endpoint`, or an endpoint's permission has no policy.
- Relationship-based policies (see `domain-model.md`, "Permissions"), each
  with allow and deny tests; a matrix test runs every permission endpoint for
  manager, registrar, owner, coach, member, parent, relative, outsider (another
  club) and operator.
- Denials do not reveal existence: 404 for anything in a club the caller has
  no relationship with, and for people they may not see; 403 only when the
  caller already knows the resource (ADR 0025).
- Guardians act for a ward only with the `act_on_behalf` right
  (`X-On-Behalf-Of`), limited to the ward's memberships; both are recorded.
- Member register exports (P1.2): only club managers and registrars, with a
  second factor and a login in the last 15 minutes; limited per person and
  club per day; each one writes an audit event (`members.exported`: column
  names and whether protected members are included, never values; every
  download `members.export.downloaded`) and emails every club manager, so an
  insider cannot take the register unnoticed. The file is generated by the
  worker, is downloadable only by the requester, again with a login in the
  last 15 minutes, through a pre-signed link valid five minutes, and is
  deleted after 24 hours (worker job; a bucket
  lifecycle rule for `exports/` after two days as a backstop). A requester
  who lost the role before the file is written gets nothing. Cells a
  spreadsheet would run as formulas get a leading apostrophe. Protected
  members and protected guardians, each by their own global or club flag, are
  left out unless asked for, and then marked.
- "Download my data" (P1.8b, ADR 0041): the most sensitive file there is,
  so only the person (or a full guardian, for a ward) requests it, at most
  three a day, with a login in the last 15 minutes; only the requester
  downloads it, again with a recent login, through a pre-signed link valid
  five minutes; it is never emailed (the notice links to the page) and
  never logged; the object key holds the export ID only
  (`data-exports/<id>.zip`), the file is deleted after seven days (worker;
  a bucket lifecycle rule for `data-exports/` after eight days). A
  guardian who is no longer one when the file is written gets nothing.
  Sealed event answers are decrypted only into the subject's or their
  guardian's file. Audited: `privacy.export.requested`,
  `privacy.export.downloaded`.
- Account deletion and ward erasure (P1.8b): scheduling needs a login in the
  last five minutes; a grace period (`ERASURE_GRACE_DAYS`) in which the
  person, or any other full guardian of a ward, can cancel; the job runs
  `privacy.erase_person` as `laganda_retention`, then revokes every
  session (browser sessions deleted, app sessions deny-listed, Zitadel
  sessions ended) and deletes the Zitadel user with the `laganda-api`
  machine user (`IAM_USER_MANAGER`). It is done only when that user is gone,
  tried again until then (`LagandaErasureStuck`), and the login makes no new
  person meanwhile. Audited: `account.deletion.scheduled`,
  `account.deletion.cancelled`, `person.erasure.scheduled`,
  `person.erasure.cancelled`, `person.erased`.
- Adding and importing members (P1.3b): `club.members.add` for registrars
  (club managers with a second factor); `club.members.import` for registrars
  and club managers, always with a second factor, confirming with a login in
  the last 15 minutes. Duplicates are looked for only among the club's own
  people; nobody outside the club is matched or revealed. Every finished
  import emails every club manager (who, counts). Import jobs act as the
  registrar who confirmed; one who lost the role fails the import.
- Invitation secrets (P1.1, ADR 0032): only a SHA-256 hash is stored; links
  carry 32 random bytes, codes 8 characters (about 40 bits, so the lookup is
  rate-limited per IP), both shown once to their creator and passed to the
  web page in a two-minute cookie scoped to the page, never in a URL. Email
  invitation tokens are an HMAC of the invitation ID with
  `INVITATION_TOKEN_KEY` (API and worker). Expired, revoked and used-up
  invitations are indistinguishable from unknown ones. Club search and
  invitation lookup read across clubs only through `app.search_clubs` and
  `app.find_club_invitation` (narrow `lookup_read` policies while they run).
- Guardian and own-login invitations (P1.3): the token is an HMAC of the
  invitation ID (and, for guardian invitations, the time of the last resend)
  with `INVITATION_TOKEN_KEY`, so a resend gives a new link and the old one
  stops working; only a SHA-256 hash is stored, single use, 14 days. The
  link is the only place the token appears (path of
  `/guardian-invitations/<token>` or `?invitation=` of the login). Lookup
  and accept are rate-limited (per IP; accept also per account,
  `joining`); unknown, expired, revoked and used tokens are
  indistinguishable. Accepting needs the caller's verified login email to be
  the invited address (`invitation_email_mismatch`, only for a valid token).
  The landing page and the email name the ward (given name) and the inviter
  only if they are not protected.
- Platform operators have no club access. Whoever handles a club's support
  case can be given 1, 24 or 72 hours to read four pages of it
  (`support_access_grants`, below), with a second factor.
- Relationship and protected sets are cached in Valkey with version keys,
  bumped by the worker on domain events; a change applies on the next request
  after the event is handled (under a second; tested).
- Postgres RLS as a second, independent barrier, enforced for the
  application's own database role: the API and worker connect as
  `laganda_app`, which cannot bypass RLS, run DDL, or change history and
  audit rows. Migrations run as `laganda_owner`; retention jobs as
  `laganda_retention`; operator tooling as `laganda_operator`, whose changes
  are rejected unless they identify the operator (see `architecture.md`,
  "Database").
- Database errors are rethrown without query parameters, and the logger
  redacts `detail`/`params` fields, so values never reach the logs.
- Field-level filtering: endpoints return only fields the caller may see
  (e.g. coaches see guardians' phone numbers, not addresses; addresses only
  managers and registrars, and only if the person shared them with the club;
  `domain-model.md`, "Field visibility").
- Protected identity: names leave the API only through `PersonPresenter`
  (lint rule `laganda/person-names-in-presenters`); rosters read
  `app.visible_group_members`, which hides protected persons unless the
  transaction is marked privileged; every view of a protected person's
  profile by someone else is logged in the profile view log (P1.12,
  `profile_views`; before P1.12 as the audit event `person.protected.viewed`,
  copied in by migration 0026). Who reads it: the person and full guardians
  (all clubs, `app.profile_view_log` refuses anyone else) and club managers
  with a second factor (their club). Turning protection off needs a login in
  the last 15 minutes; the club flag needs a second factor both ways.
  Residual window: other users' apps may show a newly protected person from
  their persisted cache until their next fetch (on foreground and after
  login); the web holds no person cache.

### Operators and their console (P3.26, ADR 0084)
- `/ops` needs a second factor for everything, and a login in the last
  minutes for what is serious: a new manager, a club's access, more time,
  logging someone out, appointing and changing operators.
- Each `ops.*` permission belongs to one capability (`support`, `clubs`,
  `billing`, `messages`, `maintenance`, `operators`). A holder of `support`
  only is refused by every other endpoint (tested per capability). Volunteers
  hold `support` only, after a confidentiality agreement; the database refuses
  anything else, and removing the last holder of `operators`.
- No operator endpoint returns a member's name, address or birth date. Clubs
  show with numbers; a new manager is invited by an address the board has
  given, not chosen from a list. The one name shown is the applicant's own,
  with a request to start a club.
- Every action asks for a reason (`ops.operator_actions`) and writes an audit
  event in the same transaction. One that concerns a club shows in the club's
  own log with an explanation for its managers, a required field of its own;
  the internal reason and which operator it was are never shown there.
- A job's payload and error text never leave the database: the console shows
  the task and one of a few causes. Statements are shown without values.
- An operator cannot open a club to an address of their choice unnoticed: an
  invitation to become manager is told to everyone who administers the club
  (mandatory email and notice, also when it is accepted), opens only after
  seven days while there is anyone, and can be revoked by them. Appointing a
  member directly is refused in such a club.
- Messages to the clubs (`messages`): the sender sees counts and the clubs'
  names. Row-level security keeps the receipts from operators. Sending needs a
  recent login and repeats the version and the numbers on the screen; every
  member is reached only with a second operator's approval, when there is one.
- Support access (P3.26 part D) is no relationship: no policy and no ordinary
  endpoint knows of it. The four endpoints under `ops/support/cases/…/access`
  write the club's audit event and then ask `ops.support_access` in the same
  transaction, on every request: the case's present handler, not ended, not
  closed, and given by somebody who may still give it. Answers are `no-store`.
  Refused and missing look the same to an operator. Protected people are left
  out in the query, without a count.
- What clubs write to the support is untrusted text shown to people with
  rights: rendered as text, never as a link or markup, and the page warns of
  links. It is encrypted with the installation's key and never in a log, a job, a
  notice or the operators' action list.
- The managers' contact list exists only encrypted, in the vault (ADR 0074).
  `ops.manager_contact_list()` runs with the caller's rights and may be run by
  the database's superuser only.
- `LagandaOperatorsChanged` fires on any change of who operates
  (`docs/operations/incident.md`).

### The app against the test server (S.4, ADR 0086)
- **The right** (`ops.test_users.manage`) is given by login address, with a
  reason and a recent login. An address without an account, a child, an unknown
  birth date and somebody who has the right already get one and the same
  answer; every try is audited and counts towards 20 an hour.
- **The address** comes from the build (`app.config.ts` stops a build with
  half of it, without https or with production's host). No answer, link, notice
  or setting can give another. `GET /me` says yes or no.
- **Apart on the phone:** every key, store and directory gets its name from
  `named()` in `apps/mobile/src/server.ts`; `server-names.test.ts` fails for one
  that does not. Production's names are unchanged.
- **One server per run.** Changing starts the app's JavaScript again. Before
  that nobody gets a token any more, and a refresh on its way is stored first.
  The one exception is `state/production-check.ts`: `GET /me` with production's
  login, to production.
- **Notices and links** belong to production. On the test server the app
  registers no push address, never looks up a link, and opens both only after
  going back.
- `test-server.test.tsx` runs the whole app against two pretend servers, keeps
  every request and fails if one of production's values reaches the test server.
- **What is left:** an invitation code typed by hand on the test server is sent
  there (the page says so); both servers see the phone's network address and
  model; the update server is asked for updates as usual.

### Billing (P1.13, billing on only)
- Club managers choose plans with a second factor; club managers and
  treasurers keep the billing details (MFA). They write only their club's
  billing details and the selection columns of its subscription (a guard
  trigger refuses the rest); invoices, payments and statuses are written by
  system jobs and operators only (RLS).
- Issued invoices are immutable (trigger), numbered without gaps (row lock),
  amounts are integers, totals are the sums of their lines (tests).
- Invoice PDFs are downloaded through a pre-signed URL valid five minutes,
  for club managers and treasurers; emails carry the PDF as an attachment and
  at most a link to the logged-in billing page, never a public link.
- Operators act as operators with MFA, audited, and see clubs by name and
  country only (`billing.club_refs`), never member data.
- Card payments (part B): the provider's hosted pages only (PCI DSS SAQ A,
  no card data on our pages or in logs; we keep the card's brand, last four
  digits and expiry, and the provider's IDs). Webhooks: signature on the raw
  body (HMAC-SHA256, five minutes' tolerance), rate-limited per address,
  recorded by event ID only (no payload; the worker fetches the event from
  the provider), idempotent by event ID and by payment reference. The
  provider's secret key and webhook secret come from the environment; error
  messages from the provider are never logged (they may echo customer data).
  The web app's CSP `form-action` allows the provider's checkout origin
  (`BILLING_CHECKOUT_ORIGINS`) and action redirects go only there.

### Bookkeeping (P3.5, ADR 0063)
- Reading needs `club.accounting.read`, keeping the books
  `club.accounting.manage`; enabling bookkeeping, closing, locking and
  unlocking periods, reopening a year before adoption, recording an
  adoption, SIE export and import need `club.accounting.close` and MFA.
- Posted vouchers and their lines are immutable (triggers); corrections are
  reversing vouchers; numbers are gapless under a row lock; posting checks
  the balance and the locked date in the database.
- An adopted (or, with the `closing` rule, a closed) year reopens only by a
  multi-signature request: distinct signers with
  `club.accounting.sign_reopening`, each with MFA and a login of the last
  10 minutes, the SHA-256 of the request recorded with each signature
  (ADR 0049); an auditor (`club.accounting.audit`) among them when the
  club requires it; one refusal ends it, it expires after 30 days. Every
  step is audited and notified.
- SIE imports are parsed strictly (700 kB, PC8, every line validated, at
  most 100 issues listed), shown as a dry run, and applied in one
  transaction or not at all. Exports and CSV reports never contain
  counterparts' names.
- Exchange rates are fetched from the Riksbank outside any transaction,
  with a timeout and without redirects; the optional `RIKSBANK_API_KEY`
  comes from the environment.

### Payments (P3.6, ADR 0064)
- Each club uses its own provider agreement: the money never passes
  Laganda. The Swish certificate and key are the club's plugin secrets
  (encrypted, write-only, uploaded as files); the plugin's requests use
  them for mutual TLS and reach only the manifest's hosts.
- Callbacks are not trusted: the public endpoint takes a random per-payment
  token (stored hashed), is rate limited, always answers 204, stores
  nothing from the body and only makes the host ask the provider. The host
  applies the provider's answer to the locked row once, and never books a
  paid amount other than the request's: the treasurers are told.
- No answer is not a refusal: a payment or refund whose call was lost stays
  pending, blocks a new attempt and counts as refunded until the provider or
  a treasurer (`club.payments.manage`, MFA, audited) says how it ended.
- At most one pending attempt per request (a unique index); provider calls
  run outside transactions; references are unique per club and provider.
- Paying needs to be the request's payer, a guardian with
  `act_on_behalf` or the person; the club's payments need
  `club.payments.read`; refunds need `club.payments.manage` and MFA.
- The payer's phone number goes to the plugin only for the call and is
  never stored or logged; logs carry payment and request IDs only. Push
  notices of a receipt carry no amounts or names.

### Member fees (P3.7, ADR 0065)
- Invoice numbers are gapless per club, taken under the series' row lock;
  a run is idempotent through a partial unique index on plan, person and
  period, so a double confirmation adds nothing. An invoice is never
  edited: credit notes, with MFA, as are changes to a plan with invoices.
- Paying uses the invoice's P3.6 payment request and its checks; payments
  by hand, reminders and credits need `club.fees.manage`. The leaders' view
  shows paid or not, never amounts, only when the club turns it on.
- An exemption's reason is shown only to `club.fees.manage`. PDFs are
  rendered once from the invoice's rows, stored privately and handed out
  as short-lived signed links; protected people's names and a protected
  payer's address are left out. Logs carry invoice and run IDs only.
- `app.open_fee_invoice_count` reads past the tenant policy only for the
  caller, their wards or inside the club's own context, and returns a
  count.

### Team cash desks (P3.8, ADR 0068)
- Receipts are documents in the desk's own receipt folder (purpose
  `receipts`), hidden from the archive's lists and reached only through
  the desk's routes, which check `group.cash_desk.*` or
  `club.cash_desks.*`. The folder's audience is the roles holding a cash
  desk permission, never the whole group. Receipts and the folder cannot
  be renamed, replaced, moved or deleted (accounting records).
- Uploads take JPEG, PNG or PDF up to 15 MB through pre-signed URLs into
  the folder; ClamAV scans each before it can be downloaded (ADR 0049).
  The app re-draws a photo as a JPEG of at most 2048 px on the phone, so
  EXIF and location never leave it; files uploaded on the web are kept as
  they are (the receipt is the record).
- Entries are never edited or deleted: a trigger refuses it, and only the
  retention role may delete. A keeper may reverse only their own deposit
  or cost, on the day they recorded it; every other reversal, creating,
  changing and closing a desk and transfers need `club.cash_desks.manage`
  and MFA. Nothing on cash desks is done on behalf of someone.
- The balance and held money change only under the desk's row lock in the
  entry's transaction; transfers lock desks in ID order. Idempotency keys
  make a repeated entry or contribution from the app return the first; a
  provider's payment and each refund are recorded once (unique indexes),
  and a share whose payment is pending cannot be cancelled.
- Reconciliation is separated from recording: nobody reconciles a period
  in which they recorded entries, a reconciliation never goes back, and
  entries dated on or before it are refused. Attestation of entries waits
  for #27.
- No names in notices or exports: a contribution's notice and reminder
  are fixed texts with a link, without amounts or names, sent to the payer
  or the guardians, never a child; the CSV export has no names or person
  IDs and cells are never read as formulas; the families' summary has
  totals only. A cancelled share's reason is shown only to those who keep
  the desk. Logs and audit events carry IDs and amounts only.

### Paying claims and buying out duties (P3.9, ADR 0048 and 0050)
- Nobody decides, batches or marks paid their own claim: the service
  refuses it, and a database constraint does for who made a batch and who
  marked a claim paid. `club.expenses.pay` needs MFA and is never used on
  behalf of someone.
- A payout account is sealed with the club's data key. After it is saved
  only its last digits are shown, also to its owner on the web and in the
  app; in full it is only in the owner's data export and in a batch's
  payment file and payment list, whose every download and view is audited.
  Changing it needs a second factor and is told to the owner by email. A
  keyed fingerprint stops the file and the list of a batch made before the
  account changed.
- Account numbers and holders are never in logs, notices, audit events,
  CSV exports, reports or the vouchers.
- A claim's receipts are uploaded, scanned and served as the cash desks'
  receipts are, and read only by the claimant, those who attest the claim
  and those who pay. Uploads that no claim or entry used within 48 hours
  are deleted (`documents:unattached_receipts`). The app re-draws a photo,
  so EXIF and location never leave the phone; an unsent claim and its
  photos wait in the app's own files.
- The payment file is written for the ISO 20022 schema pain.001.001.03 but
  is not checked against the published schema files: a club is told, on the
  screen and in the help, to try a small file with its bank first.
- A buy-out's amount is the one the family was shown, compared by the
  server. The planners' list shows people through the presenter.

### Automations (P3.18, ADR 0066)
- Applets are declarations, never code: a manifest is checked against the
  shared schema and the trigger, condition and action catalogues, and one
  that uses anything else, a variable its trigger lacks or an undeclared
  parameter is refused. There is no outbound HTTP, no email to outside
  addresses and no action that changes data.
- A run acts as the installer, in a tenant transaction, after checking the
  club's entitlement and that the installer still holds
  `club.automations.manage`, the trigger's and every action's permission;
  if not, the installation is paused and the managers are told. Runs are
  audited as `automation.run` on the installer's behalf.
- Runs are idempotent per installation and occurrence; what a run writes
  is marked `caused_by` and never triggers automations (depth 1); bulk
  changes reach only installations that ask for them; more than 50
  recipients waits for a manager, at most 500 runs per club and day, three
  failures in a row pause.
- Club applets offered to the catalogue are reviewed by operators
  (`ops.applets.review`, MFA), who see the manifest and texts only and can
  block an applet, pausing every installation of it. Official applets are
  reviewed in pull requests and loaded at start; a broken one stops the
  start.
- Logs carry run, installation and applet IDs and reason codes only.

### Outbound fetching and watches (P3.19, ADR 0067)
- Every fetch of an arbitrary URL goes through
  `@laganda/server-kit/safe-fetch`. It allows HTTPS only, on port 443,
  with no credentials in the URL. It resolves DNS itself and refuses
  non-public addresses: loopback, private, link-local including
  169.254.169.254, CGNAT, multicast, reserved, unique-local, and IPv4
  embedded in IPv6. It connects to the checked address, so DNS
  rebinding fails. Each of at most three redirects is checked again, and
  credentials are dropped across hosts. It stops at ten seconds and
  1 MiB, also after decompression, and sends no cookies. The only
  exception is development fixture hosts (`WATCH_FETCH_PRIVATE_HOSTS`),
  which are refused in production. Tests cover private addresses,
  redirects to them, mixed DNS answers, sizes, compression bombs and
  timeouts.
- Feeds are parsed without DTD entities (documents that declare any are
  refused). Only plain text is kept: a title, a summary of at most 500
  characters and an http(s) link. A forwarded item becomes inert text in
  an announcement draft that a person reviews.
- Sites without a feed are read by reviewed news-source plugins, limited
  to their declared hosts, with a neutral context (no club, secrets or
  state); their output is validated by the host.
- Sources and items are global and public. Clubs see only what they
  follow; operators see a source's health and how many clubs follow it,
  never which. Logs carry source, item and club IDs and error codes only.

- **Fixed outbound hosts** (called by our code with a timeout and without
  redirects, not through the fetcher above; allow them in an egress
  firewall): `api.pwnedpasswords.com` (new passwords: five characters of a
  hash, `PASSWORD_BREACH_RANGE_URL`), `api.riksbank.se` (exchange rates).
  Email, push, payments and backups go to the hosts the operator configures.

### Public club pages (P3.11, ADR 0077)

- The only personal data the product gives to somebody who has not logged in.
  A visitor's request has an anonymous actor and **no tenant**: row-level
  security gives it nothing, and it reads through `SECURITY DEFINER`
  functions (`app.public_*`, migration 0104) that answer with ready-made JSON
  for clubs whose page is on. The helper that sets the tenant inside them is
  granted to no role. `app.publishable_people` decides who may be named and
  never returns a child's family name.
- Answers are closed schemas without person IDs. A test walks every public
  answer of the demo data for IDs, birth dates, children's family names and
  login addresses; another asks the database directly as a visitor.
- A page that is off answers exactly as one that does not exist.
- **The web's proxy** takes `Cookie` and `Authorization` away from requests to
  `/c/*` before anything else sees them, sets a header the browser cannot set
  itself, and answers with a CSP that allows images from the site only, no
  connections and no forms. No cookie is set. One page, `/c/<slug>/report`, may
  send a form, and only to the site itself.
- **Pictures in posts** (part B) are answered by the API at every request:
  the consent of everybody picked is read then. A picture that waits, was
  reported or was removed answers exactly as one that never existed. They
  are re-encoded by the worker (no metadata, no original kept), and a hidden
  face is painted over in every stored size.
- **Publishing happens in one place**, the worker's `public_posts:check`,
  which reads what is true then and not what the writer's page or phone said.
  A child's post waits for an adult. A typed name of a member who may not be
  shown, an email address, a telephone number or a personal identity number
  stops the text; the writer is not told which, or about whom.
- **A report** needs no login and stores nothing about who sent it. It can hide
  at most five pictures a day in a club, never one a leader has restored; five
  reports an hour for each address.
- The club's texts are shown as text or as the shared Markdown subset; its
  colours are parsed and computed, never written through; its logo is
  re-encoded by the worker and never an SVG.
- Rate limits per address: 120 page requests and 600 pictures a minute.
- Withdrawals and the protected flag take effect at the next request, on every
  instance; if the cache's invalidation is lost, within 60 seconds.
### Facility booking (P3.15, ADR 0079)
- **A space is never let twice.** The units of confirmed bookings are held
  apart by an exclusion constraint in the database, whatever the code does;
  of two approvals at the same moment one gets `409 space_taken`.
- **Deciding is a permission of its own** (`club.bookings.decide`), never on
  behalf of someone. A leader asks for their group and cannot approve it.
- **Who rents privately** is named, through the presenter, only to those who
  decide, those who read the fees and the renter. The calendar, the checks
  and "what is in the way" say "Uthyrd" to everyone else. Notes are read by
  the renter and those who decide. Notices and events carry IDs, place and
  time.
- Only adults rent, for themselves.

### Data protection
- TLS 1.3 to everyone who can (Caddy; 1.2 for older clients), with
  quantum-safe key exchange (X25519MLKEM768) where the client supports it, and
  HSTS. Traffic between the containers stays on the machine and is not
  encrypted, the database's included: **PostgreSQL or Valkey on another
  machine must use TLS** (`sslmode=verify-full`, `rediss://`).
- Encryption at rest: encrypted volumes; backups encrypted client-side before
  leaving the host (pgBackRest, AES-256-CBC, `BACKUP_CIPHER_PASS` from the
  secret store, never in a file on the database host). Backup credentials are
  separate from the application's: the application's S3 key cannot read or
  delete backups; the backup key only reads the files bucket
  (docs/operations/backup-restore.md, ADR 0030).
- Field-level envelope encryption (AES-256-GCM, per-club data keys wrapped by a
  master key kept outside the database) for: personal identity numbers,
  medical/allergy notes, salary data, bank details. Implementation
  (`@laganda/server-kit/crypto`, P0.5): data keys in `crypto.data_keys`, one
  per club plus a global key for global tables; master keys from
  `ENCRYPTION_MASTER_KEYS` (`id:base64key`, current first; older keys only
  unwrap, so rotation means adding a key and rewrapping the data keys). Each
  ciphertext is bound to its table, column and row (AES-GCM associated data).
  Matching without decrypting uses blind indexes (HMAC-SHA256, per-purpose
  keys derived from `BLIND_INDEX_KEY`). Record history stores encrypted
  columns as `[changed]` only. Decrypting a personal identity number is
  audited (`person.personal_identity_number.viewed`).
- Notifications (P1.7, ADR 0039): push tokens are sealed (AES-256-GCM, key
  derived from `NOTIFICATION_TOKEN_KEY`) and looked up by their SHA-256;
  push texts and notification params never hold people's names, notes or
  addresses. Unsubscribe links are HMAC-signed for one account and
  category, never stored; the public unsubscribe endpoint is rate-limited
  per IP and can only turn email off. Settings changes, device
  registrations and removals, and unsubscribes are audited
  (`account.notification_settings.updated`, `push_device.registered`,
  `push_device.removed`, `notifications.unsubscribed`).
- Calendar subscriptions (P1.11, ADR 0044): the feed secret is 32 random
  bytes (base64url) in the path `/cal/<secret>.ics`, shown once; only its
  SHA-256 is stored (`calendar_feeds.token_hash`, redacted in the record
  history and never in audit or the history view). Answer links
  (`/answer/<token>`) carry feed, activity, person and answer with a
  16-byte HMAC-SHA256 under `CALENDAR_TOKEN_KEY` (required in production
  while `FEATURE_CALENDAR_FEEDS` is on; rotating it ends all answer links,
  not the feeds), are never stored, stop working with their feed and after
  the activity, and only `POST` answers (audited as `activity.response.set`
  with `via_calendar_link`). `scrubUrl` redacts the `/cal/`,
  `/calendar-answers/` and `/answer/` segments in logs and traces; the
  responses send `Referrer-Policy: no-referrer`. Rate limits: per IP on the
  routes (feeds 300/min, answer links 20/min), per feed 60/min, per answer
  token 10/min, and unknown secrets count double per IP (150/min), so
  guessing is throttled. Feed changes are audited
  (`calendar_feed.created`, `.updated`, `.regenerated`, `.revoked`).
- Privacy (P1.8a, ADR 0041): retention and erasure run in the worker as
  `laganda_retention` (its own `DATABASE_RETENTION_URL`); the app roles
  cannot call `privacy.erase_person` or `privacy.purge_former_member`, nor
  delete consents, audit events or history. Consents, consent texts,
  board decisions and policy versions are audited (`consent.given`,
  `consent.withdrawn`, `consent.recorded` without the club's note,
  `consent_text.published`, `club.settings.decided`,
  `club.privacy_policy.published`, `person.club_data.purged`). Leaving a
  club and stepping down need a recent login (15 minutes).
- Background-check documents are **never stored**; only type, verified date,
  verifier, validity end.
- Personal data never written to logs, traces or error reports (redaction
  middleware + tests). Domain errors carry only a stable code; input
  validation errors and database constraint errors are never echoed (tests).

### Application hardening
- Strict Content Security Policy with a fresh nonce per request (the web
  app's proxy, `apps/web/src/server/security-headers.ts`): scripts and styles
  only with the nonce (`'strict-dynamic'`), no `unsafe-inline` or
  `unsafe-eval`, Trusted Types for DOM script sinks, `frame-ancestors 'none'`
  (except for explicit embeds, later), `object-src 'none'`, `base-uri 'none'`,
  `form-action` limited to the site and the identity provider. Also
  `X-Frame-Options`, `nosniff`, `Referrer-Policy: same-origin`, COOP/CORP,
  `Permissions-Policy` and HSTS. `next dev` alone relaxes the policy (eval,
  inline styles, no Trusted Types); the production build is checked in CI
  (ADR 0027). Signed-in pages allow one Trusted Types policy beside Next.js'
  own, `ProseMirrorClipboard`: the text editor reads pasted HTML in an inert
  document and takes only what its schema has (ADR 0088). No analytics or third-party scripts; URLs carry IDs only, never
  personal data.
- The help (`/help/...`, P3.14) is public and the same for everyone: the
  server reads no session or other cookie there and sets none (`getSession`
  answers null), so nothing about a person can end up in a page or a cache.
- "Viewing as" a ward is session state in the BFF; the browser cannot send
  `X-On-Behalf-Of` itself (the BFF drops it and sets it from the session).
- User content (rich text) sanitised server-side with an allow list.
- Uploads go directly to object storage via short-lived pre-signed URLs, are
  scanned before becoming visible, and are served from a separate origin.
  **Member import files (P1.3b, ADR 0033)** are the exception to scanning:
  they are never shown or served, only read once as text by the API and
  deleted. The web server puts the file to a pre-signed PUT link (15 minutes,
  `content-length` signed: at most 10 MB, the size declared when the import
  started) under the club's prefix `imports/<club_id>/`; the parser refuses
  more than 20,000 rows, NUL bytes and broken quoting with a code, never
  evaluates a cell (formulas stay text), and logs IDs and counts only. The
  file's rows are kept sealed (field encryption) until the import is purged.
- **The file archive (P2.2, ADR 0049).** Uploads start at a folder or a
  file the caller manages: the API checks the type against the allow list
  (by extension; the content type is derived, never taken from the client),
  the size (at most 25 MB) and the club's storage limit (under the club's
  lock), then signs a PUT for 15 minutes with `content-length` and
  `content-type` signed, under `documents/<club_id>/`. The version is
  invisible until the worker has checked that the file is there, of its
  size and starts like its type (a renamed program is refused), and clamd
  found nothing (`CLAMAV_HOST`, required in production); an infected or
  refused file is deleted from storage. Downloads are 5-minute pre-signed
  GETs on the storage's own origin with `Content-Disposition: attachment`;
  downloads of files with an audience narrower than the club are audited.
  File names and contents never appear in logs (IDs only), nor in push
  or email texts (a document notice names the group or club). Attaching a
  document to a notice shows it to the notice's readers, so the caller
  must read it first. Public documents (`/public/clubs/:slug/documents`)
  are only files whose audience includes `public`, rate limited per
  address.
- **Shared training content (P3.13 part D, ADR 0078).** `/training` is read
  without an account as an anonymous visitor: row-level security shows only
  listed items with the reach `public`, never a person or the club's own
  library. The pages use no cookies and load nothing from other sites. The
  picture route checks at every request that the item is still shown, and
  sends the bytes itself, so no address of a file leaves the API. Signed links
  that signed-in users already have work until they expire. A report is limited
  per address, may get a challenge, and stores neither who sent it nor their
  address on the network. Operators decide with `ops.shared_content.review`
  and a second factor.
- **Real-time connection (P2.1).** The chat's WebSocket
  (`/api/v1/realtime`) opens only with a single-use ticket (32 random bytes,
  only its SHA-256 stored in Valkey for 60 seconds, consumed on use) issued
  to the logged-in person (`POST /realtime/tickets`; never for a ward acted
  for); tokens never travel in URLs. Browsers must come from `CORS_ORIGINS`
  (the `Origin` header); at most `REALTIME_MAX_CONNECTIONS_PER_PERSON` (10)
  connections per person and instance; client frames are at most 1 KB
  (`typing`, `ping`), typing at most every two seconds per chat and only in
  chats the person is an active member of. Events carry IDs only; content
  is fetched through the API with its policies and presenter. Dead
  connections are closed after a missed ping (30 seconds). The web CSP
  allows `connect-src` to the API's WebSocket origin (`PUBLIC_API_URL`).
- **Chat (P2.1, ADR 0047).** Message texts are never logged, never in
  real-time events, never in record history (redacted; the versions table is
  the record); a deleted message is hidden, not removed. Sending is limited
  per account (120 a minute). Encrypted in transit and at rest, not end to
  end (moderation and safeguarding review must stay possible).
- **Safeguarding cases (P2.1 part B).** Reports go to the club's
  safeguarding officers only (`club.safeguarding.handle`, second factor);
  the reported person never sees a report. Reading a reported chat needs a
  second officer's confirmation (two-person rule, 24 hours), and each page
  read is an audit event; hiding, muting and closing are audited too, and
  the person concerned is told. Reporting is limited per account (20 an
  hour).
- **Questions about personal data (P3.31, ADR 0091).** Texts and an
  outsider's address are sealed with the club's key and never in logs, record
  history, notices, jobs or events. A case is read only after "Öppna
  ärendet", which is audited; the role gives no other way to a member's
  details. The public form is challenged and limited (five an hour per IP, 30
  a day per club), answers the same for every address and sends no email by
  itself. What an outsider writes is shown as plain text without links, and
  an answer's subject and sender hold nothing they wrote.
- Request body limits and timeouts.
- **Rate limits** (fixed one-minute windows in Valkey, shared by all API
  instances; in memory without Valkey; `429` problem details with
  `Retry-After`; requests are let through if Valkey is unreachable, except
  account creation above). Defaults, all configurable (`RATE_LIMIT_*`):

  | Counted per | Applies to | Default per minute |
  |---|---|---|
  | Client IP | Requests without a valid login (no token, or a rejected one) | 300 |
  | Account | Every authenticated request (a guardian acting for a ward uses the guardian's budget) | 600 |
  | Client IP | Authenticated requests: backstop against token stuffing from one address | 6,000 |
  | Club | Bulk reads (`bulkRead` endpoints: rosters, the member register) | 1,200 |
  | Account | Bulk reads | 240 |
  | Account, per hour | Joining (`accountLimit: "joining"`): club search, join requests, invitation acceptance, club creation (anti-abuse, ADR 0018) | 120 |
  | Client IP | Public invitation lookup (`GET /invitations/lookup`): guessing codes | 20 |
  | Person and club, per 24 hours | Member register exports (`MEMBER_EXPORTS_PER_PERSON_DAY`; per club `MEMBER_EXPORTS_PER_CLUB_DAY`, 30) | 10 |
  | Club, per 24 hours | Member imports started (`MEMBER_IMPORTS_PER_CLUB_DAY`) | 20 |
  | Club, per 24 hours | Invitations sent by imports (`MEMBER_IMPORT_INVITATIONS_PER_CLUB_DAY`; the rest are left out and counted) | 2,000 |

  Some routes set their own limit (`@Endpoint({ rateLimit })`: event
  registrations 60, chat messages 120, starting a payment 20, invitation
  lookups 20, giving somebody the test server 20 an hour). With a login it counts **per account** (the AuthGuard, after
  the token is verified), so people behind one address (a hall's Wi-Fi, a
  mobile operator's CGNAT) do not share it, plus a per-IP backstop of 20
  times the limit; without a login it counts per client IP
  ([#46](https://github.com/SweRavn/Laganda/issues/46), found by the load
  tests).

  **Challenges on suspicious sign-up and joining** (S.1, ADR 0018). Creating
  a club, asking to join, accepting an invitation, reporting shared content
  and the public invitation lookup (`@Endpoint({ challenge: true })`) answer `428 challenge-required`
  with a proof-of-work puzzle when the request is suspicious: the account
  made more than 10 or the address (IPv6: the /64) more than 20 of these
  requests in the last hour (`ANTI_ABUSE_SOFT_*`), the account is less than
  an hour old, or the address is in a range the operators listed. Everyone
  else passes without a puzzle or an extra round trip. The browser and the
  app solve it with the platform's own SHA-256 (about a second on a phone,
  `ANTI_ABUSE_CHALLENGE_BITS`; each step doubles it) and repeat the request.
  A solution is signed for its route and account, lasts five minutes and
  works once (Valkey; accepted if Valkey is unreachable, like the limits
  above). Nothing about the visitor is collected: no cookie, no third
  party. It makes bulk abuse cost computing time; it does not tell people
  from programs.

  A browser without JavaScript cannot solve it: its suspicious requests have
  a small budget instead (5 per account and 10 per address and hour,
  `RATE_LIMIT_UNCHALLENGED_*`), then a text says to turn on JavaScript or
  wait. Any client can claim this, so the budget is also what an attacker
  gets for free. `ANTI_ABUSE_CHALLENGE=off` turns challenges off.

  Operators keep the list of ranges under Drift → Misstänkta nätverk
  (`/ops/suspicious-networks`, permission `ops.anti_abuse.manage`, MFA). An
  entry ends by itself (30 days by default, at most a year) and is then
  deleted; each API instance reads the list every minute. Adding and
  removing is audited with the entry's ID, and the history leaves the
  address and note out.

  **Clubs per email domain** (hosted service only): at most 3 clubs in 24
  hours by people with the same login-email domain
  (`CLUB_CREATIONS_PER_DOMAIN_DAY`; subdomains count together), 200 for
  public mail providers (`CLUB_CREATIONS_PER_PUBLIC_DOMAIN_DAY`, list
  `PUBLIC_EMAIL_DOMAINS`). A creation that fails does not count. The counter
  holds a keyed hash; the domain is never stored or logged. Over the limit:
  `429` with `club_creation_domain_limit` and, with
  `OPERATOR_CONTACT_EMAIL`, a link to write to the operators, who can create
  the club themselves.

  Metrics: `laganda.challenges` (`outcome` issued, solved, failed,
  unchallenged; `reason`) and `laganda.club_creation.domain_refusals`.

  Sizing: a web page view makes about five API calls (`/me`, `/me/clubs`,
  `/me/wards`, the page's own data), a mobile cold start about six (`/me`,
  `/me/clubs`, `/me/groups`, `/me/wards`, `/meta/client`, the screen's data).
  600 per account allows about 100 page views a minute, far more than a person
  clicks. The IP backstop lets about 50 busy members share one address (club
  house, school, mobile carrier NAT). The web app forwards the browser's
  address (`X-Forwarded-For`, the API trusts it as a proxy), so the per-IP
  limits apply to browsers, not to the web server. The local environment uses
  the same defaults.
- Secrets in `.env`, readable by its owner only, and in the operator's
  password manager; never in the repository; rotated on staff changes.

### App updates (P3.17, ADR 0028)
- The signing key is on the maintainer's computer only (decided 2026-12-24),
  never on the server, in the repository or in GitHub's secrets. Tests: a changed or
  unsigned manifest, and one signed with another key, are refused with the
  verification the app uses.
- The update server is open to everyone and gets no `.env`: the role
  `laganda_updates` reads the served rows of one table (row-level security),
  and the storage key reads one bucket. Caddy lets through `/manifest` and
  `/assets/*` only. Nothing is published over HTTP.
- An SSH key for publishing can be limited to app update commands
  (`publish-app-update.sh --from-ssh`, a closed list).
- It logs counts per update ID, never addresses or anything about the phone.

### Networks
In production (`infra/docker/compose.prod.yml`, S.3) only Caddy publishes
ports, and the containers are on four networks:

| Network | On it | Way out to the internet |
|---|---|---|
| `backend` | Caddy, web, API, worker, the update server, Zitadel, its login pages, Garage, the backup sidecar, the metrics services | yes |
| `data` | PostgreSQL; API, worker, the update server, Zitadel, the backup sidecar | yes (backups) |
| `cache` | Valkey; web, API, worker | no |
| `scan` | ClamAV, which opens files from strangers; worker | yes (virus signatures) |

So Caddy, the login pages, the metrics and ClamAV cannot reach a database, and
web cannot reach PostgreSQL. No container can gain privileges
(`no-new-privileges`); the API, the worker, web, the update server, Valkey, ClamAV and Grafana
run as an ordinary user without any capability on a read-only file system. Development keeps one
network. What is left: [#53](https://github.com/SweRavn/Laganda/issues/53).

### Audit
- Append-only `audit_events` table: actor, on-behalf-of, club, action,
  resource, before/after field names (not values for sensitive fields), IP hash,
  request id, timestamp.
- Audit events are also written, IDs only, to an object-locked bucket at the
  backup provider within minutes (`audit:stream`, S.1): nobody can delete them
  there before the audit retention has passed, and every restore verification
  compares the two and fails on a deleted or changed event
  (docs/operations/backup-restore.md, "Audit stream").
- Audit events are kept `AUDIT_RETENTION_MONTHS` (an installation setting,
  default 24, at least 12) and then deleted by `audit:retention` (P1.8a).
- Club managers (with a second factor) view their club's audit log at
  `/clubs/:id/audit` (P1.9, ADR 0042): action names and field names only,
  never values, `ip_hash` or `request_id`; operators can see operator actions
  only (not built yet).
- **Record history** (ADR 0017): a database trigger on every table records
  each insert/update/delete with changed columns, old/new values, actor and
  request id in `history.record_changes`. Insert-only for the app role,
  RLS-scoped by club. This also captures changes made outside the application
  (operator SQL, migrations).
- **Who reads history** (ADR 0042, amending ADR 0017): club managers and
  registrars read the panels of members, groups, activities, series and
  events; club managers with a second factor the club-wide changes. Values
  follow field visibility on the current record (a field no longer shared is
  left out entirely); redacted and erased values never show; people pass the
  presenter. Reading a protected member's history is access-logged
  (`person.protected.viewed`, `changed_fields = ['history']`, until P1.12).
  The person gets their own history in "download my data". Reads run on
  their own small read-only pool with a statement timeout (optionally a
  replica) and a per-account rate limit (`RATE_LIMIT_HISTORY_MAX`), so a
  burst of history reads cannot take the database from everyone else.

### Development process
- CI on every push: lint, typecheck, tests, licence check, dependency scanning
  (OSV-Scanner), static analysis (CodeQL), secret scanning. The container
  images are scanned daily (`image-scan.yml`): a serious flaw with a fix in
  our own fails the run; others' are listed. `main` is not protected yet
  ([#51](https://github.com/SweRavn/Laganda/issues/51)). Vulnerabilities without a usable
  fix are listed in `osv-scanner.toml` with the reason they do not affect us
  and a review date ([#13](https://github.com/SweRavn/Laganda/issues/13)).
- New dependency versions are installed only once they are seven days old
  (`minimumReleaseAge` in `pnpm-workspace.yaml`, Renovate's delay): most
  malicious releases are found and pulled within days. **Exception: fixes
  for critical vulnerabilities** (an advisory rated critical, CVSS 9.0 or
  higher, affecting a package in the lockfile) are installed as soon as the
  fixed version is out, through `minimumReleaseAgeExclude`: one exact
  `name@version` per entry, never a package name or range, under a comment
  with the advisory ID, "critical" and the date the version turns seven
  days old ("until YYYY-MM-DD"). The entry is removed after that date; a
  test in `packages/config` (`release-age.test.ts`) fails on entries that
  break these rules or have expired. Before adding one: check that the
  release comes from the package's usual maintainers and repository, and
  read the diff of the fix. Fixes for lower severities wait the seven days;
  meanwhile the advisory goes into `osv-scanner.toml` with an
  `ignoreUntil` just after that date.
- Security-relevant PRs (auth, policies, RLS, crypto, uploads) need an extra
  reviewer and a checklist.
- Yearly external penetration test once the hosted service has real users;
  public `SECURITY.md` with a disclosure process and `/.well-known/security.txt`.

## Incident response

What to do, whom to call and templates:
[operations/incident.md](operations/incident.md). In short:

1. Detect: alerts on many exports, many refused requests, row-security
   violations, changed operators, many failed logins, locked accounts and
   second factors removed from accounts with elevated roles
   (`infra/docker/observability/alerts.yml`). The logs are copied to a locked
   bucket at another provider (the `log-shipping` profile).
2. Contain: revoke sessions/keys, block accounts, put affected clubs in
   read-only mode if needed.
3. Assess what data and which clubs are affected (audit log).
4. Notify: as data processor, inform affected clubs (data controllers) without
   undue delay so they can notify the supervisory authority (IMY in Sweden)
   within 72 hours; templates in `operations/incident.md`.
5. Recover (see backup doc), rotate all credentials, post-mortem published to
   affected clubs.
