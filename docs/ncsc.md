# Laganda and the NCSC's recommendations

The Swedish National Cyber Security Centre (NCSC) describes the threats
against Swedish organisations and what to do about them. This page goes
through its advice and says where Laganda follows it, where it does not, and
who has to act (S.3).

- **Read:** 2026-12-23. The [threat page][page] carries the NCSC's assessment
  of November 2026 and links to the [threat report 2026–27][report] and the
  advice below.
- **Not read:** CERT-SE's own pages (cert.se) and the advice on operational
  technology (industrial control systems), which Laganda does not have.
- **Look again** once a year, and when the NCSC publishes a new assessment.

**Status:** *met*, *partly*, *not met*, or *n/a* (does not apply). **Who:**
*product* (this repository), *operator* (who runs a server), *club*. "Met" for
the operator means that the product or a guide makes it possible; the
operator must still do it: [production.md, "Securing the
server"](operations/production.md#securing-the-server).

## The ten measures

Source: [10 rekommenderade säkerhetsåtgärder][ten].

### 1. Detect security events ([source][m1])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Log who did what, when and from where | product | met | Audit events and record history ([security.md, "Audit"](security.md#audit)); IP addresses only as keyed hashes |
| Log changed permissions, privileged acts, access to sensitive data | product | met | `packages/shared/src/audit-actions.ts` (`role.*`, `platform.operator.*`, `*.viewed`, `*.exported`) |
| Log successful and failed logins | product | met | In Zitadel's event log; failures, lockouts and removed second factors are also counted by the API for the alerts (`login-events`) |
| Protect the logs from change; a separate log service | product, operator | partly | Audit events are append-only and streamed to an object-locked bucket ([backup-restore.md, "Audit stream"](operations/backup-restore.md#audit-stream)). The containers' and SSH's logs go to another such bucket once the operator sets it up ([README, "The logs outside the machine"](../infra/docker/observability/README.md#the-logs-outside-the-machine)) |
| Room for the logs | product | met | Log rotation in `compose.prod.yml`; disk alerts in `alerts.yml` |
| The same time everywhere | operator | met | Ubuntu and Debian synchronise the clock; containers use the machine's. Check: "Securing the server" |
| Alert on the unusual | product, operator | partly | Alerts on row-security violations, operator changes, many exports, many refusals, many failed logins, locked accounts and removed second factors (`infra/docker/observability/alerts.yml`, tested in CI). They need the observability profile |
| Report crimes to the police | operator | met | [incident.md](operations/incident.md) |

### 2. Install security updates quickly ([source][m2])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Know what you run | product | met | Lockfile, images pinned by digest, an SBOM for each image (`images.yml`) |
| Watch for vulnerabilities | product | met | Dependencies on every push and weekly (`security.yml`); operating-system packages and other suppliers' images daily (`image-scan.yml`). Caddy, the only container the internet reaches, is built by us with the current Go and fixed libraries (`infra/docker/caddy-image`); Valkey, ClamAV and Grafana are the official images with the distribution's fixes (`infra/docker/services-image`). A serious flaw with a fix in any image we build fails the scan. Garage's image lists no packages and cannot be scanned: follow its releases |
| Update quickly, exposed systems first; automate | product | partly | Critical fixes skip the seven days' wait ([security.md, "Development process"](security.md#development-process)). Images are rebuilt weekly with the distribution's fixes, and a server fetches them by itself every week, the test server first, and goes back if something fails ([production.md, "Automatic security updates"](operations/production.md#automatic-security-updates)). New versions come with a release. But nothing proposes new versions until Renovate is installed: [#51][i51] |
| Update the server itself | operator | met | Automatic security updates: "Securing the server" |
| Only genuine, signed updates | product, operator | met | cosign signatures; `LAGANDA_VERIFY=true` requires them |
| Look for intrusion after a late update | operator | met | [incident.md](operations/incident.md), "After a serious vulnerability" |

### 3. Accounts and strong authentication ([source][m3])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Personal accounts | product | met | One account per person; no shared logins (`docs/domain-model.md`) |
| A second factor for administrators and exposed services | product | met | Required by the API for elevated roles and operators (`@RequireMfa`, ADR 0024) |
| Phishing-resistant factors for the most privileged | product, operator | partly | Passkeys and security keys work ([second-factor.md](operations/second-factor.md)) but are not required. Operators should use them: "Securing the server" |
| Passwords of at least 15 characters | product | met | No other rules, so a phrase of a few words works (`infra/zitadel/laganda.json`; decided 2026-12-24, [#49][i49]) |
| Refuse known passwords | product | met | Breached-password check (ADR 0005) |
| Disable unused, temporary and leavers' accounts | product, club | partly | Leaving a club ends the access. Unused accounts and roles for a limited time: [#50][i50] |
| Disable rather than delete | product | met | Roles and memberships end, with history; deletion has a waiting period (`account.deletion.scheduled`) |
| Different passwords in test and production; no defaults | product | met | `scripts/install.sh` generates every secret; the test server has its own (ADR 0075) |
| SSH with keys | operator | met | "Securing the server" |

### 4. Limit and protect high privileges ([source][m4])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| No more rights than needed, split between people | product, club | met | Deny by default, roles made of single permissions, access tests for every endpoint (`authorization.integration.test.ts`) |
| Rights only while needed | product | partly | Step-up before sensitive acts (`@RecentAuth`). Roles with an end date: [#50][i50] |
| Record who gave which right | product | met | `role.assigned` with who and when |
| Separate accounts for administration and daily use | operator | met | Zitadel's administrator is its own account. A club's administrators use one account with a second factor and step-up: **decision**, two accounts for volunteers would be shared or forgotten |
| A dedicated computer for administration | operator | n/a | **Decision:** out of proportion for one operator; a security key and an updated, encrypted computer instead |

### 5. Harden systems ([source][m5])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Remove what is not needed | product | partly | The apps' containers run as an ordinary user, without capabilities, read-only, and without npm. Zitadel still runs as root: [#53][i53] |
| A local firewall; follow the suppliers' guidance | operator | met | "Securing the server" |
| Test the security regularly | product | partly | CodeQL and access tests on every push; a yearly external test once there are real users ([security.md](security.md#development-process)) |
| Hardening survives updates | product | met | It is in `compose.prod.yml` and `Dockerfile`, and CI installs and updates with it (`production.yml`) |

### 6. Back up and test restoring ([source][m6])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Copies of data, accounts, permissions | product | met | Both databases and the files ([backup-restore.md](operations/backup-restore.md), ADR 0030) |
| Copies of configuration and keys | operator | met | The configuration is in the repository; `.env` is copied to a password manager ([steg-for-steg.md](operations/steg-for-steg.md)) |
| A copy an attacker cannot reach | product | met | Object lock, and a vault the server can write but not read (ADR 0074) |
| Test restoring, also to an empty system | product, operator | met | CI restores into an empty server on every change (`infra/backup/ci-drill.sh`); monthly `pnpm ops:verify-backup` |

### 7. Segment the network ([source][m7])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Separate systems; only necessary traffic | product | met | PostgreSQL and Valkey are on networks of their own, which Caddy, the login pages and the monitoring are not on (`compose.prod.yml`) |
| Document the flows | product | met | [security.md, "Networks"](security.md#networks) |
| Test separate from production | operator | met | Separate servers and secrets (ADR 0075) |

### 8. Only approved software ([source][m8])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Allow only known programs to run | product, operator | partly | Only signed images pinned by digest, with read-only file systems for the apps, Valkey, ClamAV and Grafana. No allow list on the server itself: **decision**, it runs nothing but Docker |

### 9. Replace old software and hardware ([source][m9])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| A plan for the life cycle | product, operator | partly | Long-term versions (Node LTS, PostgreSQL 18, Ubuntu LTS). New versions are proposed once Renovate runs: [#51][i51] |

### 10. Control access to the internet ([source][m10])

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Limit and log outgoing traffic | product, operator | partly | Pages that clubs choose are fetched through a guarded fetcher (ADR 0067), and Valkey has no way out. The rest is open: [#53][i53] |

## Ransomware

Sources: [prevent][ransom1], [when it happens][ransom2].

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| The ten measures, backups first | all | partly | Above |
| A plan with roles, contacts and communication | operator | met | [incident.md](operations/incident.md); fill in the names |
| Practise it | operator | not met | Once a year, first before the first real members: [steg-for-steg.md](operations/steg-for-steg.md) |
| Do not pay; report; isolate | operator | met | [incident.md](operations/incident.md) |

## Overload attacks

Sources: [exposure][dos1], [defences][dos2], [plan][dos3], [testing][dos4].

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Know what is exposed | product | met | Only Caddy publishes ports ([security.md, "Networks"](security.md#networks)) |
| Limits, indexes, uploads only when logged in | product | met | Rate limits, request budgets and timeouts ([security.md](security.md#application-hardening), ADR 0040) |
| Fail gracefully | product | partly | The mobile app shows what it has saved; the web needs the server |
| Filtering, CDN, web application firewall; several DNS providers | operator | not met | The provider's own filtering only. Decided 2026-12-24: none at the start, taken up again before the first large club joins. How to switch one on: [production.md, "Overload protection"](operations/production.md#overload-protection) |
| Keep a way in for the administrator | operator | met | The provider's console; SSH is separate from the web |
| Watch from outside | operator | met | [production.md, "Monitoring"](operations/production.md#monitoring-and-backups) |
| A plan, tested | product, operator | partly | [incident.md](operations/incident.md); load tests every night (`load/README.md`), no attack exercise |

## The supply chain

Source: [Hoten mot de digitala leveranskedjorna][chain], recommendations 1–27.
28 onwards are for authorities and states.

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| 1–9, for suppliers: secure the development, be open about flaws | product | partly | Signed images, SBOM, public code, [SECURITY.md](../SECURITY.md) and `/.well-known/security.txt`. `main` is not protected: [#51][i51] |
| 10–14: suppliers only one can replace | product, operator | met | Open source and standard protocols (S3, SMTP, OIDC, PostgreSQL); any server with Docker will do. Apple and Google cannot be replaced: the web app works without them |
| 15–16: know the chain; check before use | product | met | Lockfile, seven days' wait, install scripts off, licence and vulnerability checks |
| 17–18: a plan for interruptions | operator | met | Backups at another provider than the server; restoring to a new one ([runbooks](../infra/backup/runbooks/)) |
| 19–27: demands on suppliers | operator | partly | EU providers and data-processing agreements ([gdpr.md](gdpr.md)). Open-source projects give no guarantees: we check instead |

## Quantum-safe cryptography

Source: [national recommendations 2026][quantum]: make an inventory,
understand it, plan, and be done by 2030 for particularly sensitive
information and by 2035 for the rest. **Partly met**: the inventory is here,
and the most urgent part (what can be copied today and read later) is done
where we decide. The rest: [#54][i54].

| Where | Algorithm | Quantum-safe |
|---|---|---|
| TLS to browsers and apps | X25519 with ML-KEM-768, or X25519 for older ones | with a client that supports it |
| Sensitive fields in the database | AES-256-GCM | yes |
| Backups | AES-256-CBC (pgBackRest) | yes |
| The vault | age, X25519 with ML-KEM-768 (`age-keygen -pq`) | yes; keys made without `-pq` are not |
| TLS to backup buckets, email, push, payments | the provider's | unknown |
| Login tokens, certificates, image and app signatures | RSA, ECDSA, Ed25519 | no; not urgent, a signature protects only today |

## AI-assisted attacks

Sources: [for organisations][ai1], [technical measures][ai2].

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| The basics, faster | all | partly | Above; attackers use new flaws within hours, so measure 2 matters most |
| Confirm payments and changed details another way | operator, club | partly | Changing the account members pay to needs a second factor and a fresh login (`fees.integration.test.ts`); by phone for anything asked for by email: [incident.md](operations/incident.md), "Before anything happens" |
| Review code, also with AI; release in steps | product | met | CodeQL, tests and a test server first; the old version keeps running until the new one is ready |
| Decide which AI tools may be used; keep a person in the loop | product | met | AI agents write code under the rules in `CLAUDE.md` and `MISTRAL.md`; the maintainer decides what is released. They never get production data or secrets |
| Limit AI in the product | product | n/a | Laganda has no AI function |

## Other advice

| Recommendation | Who | Status | Where, or what is missing |
|---|---|---|---|
| Traffic from [anonymising networks][anon] | product | partly | Operators can list address ranges that must solve a challenge ([security.md](security.md#application-hardening)); no ready-made list. **Decision:** not blocked, members may need them |
| [ANTS][ants]: free warnings about your addresses | operator | met | Sign up: "Securing the server" |
| Leadership takes responsibility; a risk analysis | operator, club | partly | The threat model in [security.md](security.md) and the data-protection work in [gdpr.md](gdpr.md); whoever runs the hosted service decides on this page's open points |

[page]: https://www.ncsc.se/sv/cybersakerhet/cyberhotlandskapet/
[report]: https://www.ncsc.se/siteassets/publikationer/det-svenska-cyberhotlandskapet-nationell-rapport-om-antagonistiska-cyberhot-26-27.pdf
[ten]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/
[m1]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/1-sakerstall-formagan-att-upptacka-sakerhetshandelser/
[m2]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/2-installera-sakerhetsuppdateringar-skyndsamt/
[m3]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/3-forvalta-behorigheter-och-anvand-stark-autentisering/
[m4]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/4-harda-systemen/
[m5]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/5-gor-sakerhetskopior-och-verifiera-att-informationen-gar-att-lasa-tillbaka/
[m6]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/6-sakerhetskopiera-och-testa-aterstallning-av-information/
[m7]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/7-segmentera-och-kontrollera-atkomst-i-natverket/
[m8]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/8-sakerstall-att-endast-godkand-mjukvara-far-koras--vitlistning/
[m9]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/9-uppgradera-mjuk--och-hardvara/
[m10]: https://www.ncsc.se/sv/cybersakerhet/10-rekommenderade-sakerhetsatgarder/10-kontrollera-internetatkomst/
[ransom1]: https://www.ncsc.se/sv/cybersakerhet/utpressningsangrepp/forebygg-utpressningsangrepp/
[ransom2]: https://www.ncsc.se/sv/cybersakerhet/utpressningsangrepp/drabbad---agera-snabbt-och-anmal/
[dos1]: https://www.ncsc.se/sv/cybersakerhet/overbelastningsangrepp/forsta-din-exponering/
[dos2]: https://www.ncsc.se/sv/cybersakerhet/overbelastningsangrepp/forsta-ditt-forsvar/
[dos3]: https://www.ncsc.se/sv/cybersakerhet/overbelastningsangrepp/skapa-en-incidenthanteringsplan/
[dos4]: https://www.ncsc.se/sv/cybersakerhet/overbelastningsangrepp/testa-din-incidenthanteringsplan/
[chain]: https://www.ncsc.se/sv/radgivning-och-stod/risk-och-sarbarheter-inom-cybersakerhet-och-cyberfysiska-system/hot-och-metoder-inom-cybersakerhet/digitala-leveranskedjor/
[quantum]: https://www.ncsc.se/siteassets/publikationer/nationella-rekommendationer-for-overgangen-till-kvantsaker-kryptografi-2026_tga.pdf
[ai1]: https://www.ncsc.se/siteassets/publikationer/skydda-dig-mot-ai-forstarkta-angrepp-rek-for-beslutsfattare-och-organisationer.pdf
[ai2]: https://www.ncsc.se/siteassets/publikationer/skydd-mot-ai-forstarkta-angrepp-teknikska-och-operativa-atgarder.pdf
[anon]: https://www.ncsc.se/sv/cybersakerhet/anonymiseringsnatverk/rad-och-rekommendationer/
[ants]: https://www.ncsc.se/sv/cybersakerhet/cert-se/ants/
[i49]: https://github.com/SweRavn/ClubAdmin/issues/49
[i50]: https://github.com/SweRavn/ClubAdmin/issues/50
[i51]: https://github.com/SweRavn/ClubAdmin/issues/51
[i53]: https://github.com/SweRavn/ClubAdmin/issues/53
[i54]: https://github.com/SweRavn/ClubAdmin/issues/54
