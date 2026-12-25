# 0084 — The operator console: prepared actions, and never a way round the clubs

**Status:** Accepted (the maintainer's decisions of 2026-12-25). Part A of P3.26
(the database, point 9) is built, the rest is not. Builds on ADR 0025
(authorization), 0045 (billing), 0070 (deployment), 0074 (vault) and the
[manifesto](../../MANIFESTO.md).

**Context.** Whoever runs Laganda works in a terminal, in SQL and in Zitadel's
console. `/ops` exists since P1.13, with club types, plugins, applet reviews,
watched sources, suspicious networks and billing, but shows nothing about how
the system is doing, cannot help a club and cannot reach the clubs. Support is
to be shared by a community later. A console is also the best target an
attacker can find: one login that reaches everything.

**Decision.**

1. **One console, `/ops`, extended.** Not a separate app. It answers "is
   anything wrong, and what do I do about it" on its first page.
2. **Prepared actions, no free tools.** No SQL, no shell, no "log in as". Each
   action is written in code, does one thing, asks for a reason, needs a second
   factor (a recent sign-in for the serious ones) and writes an audit event.
   One that concerns a club shows in the club's own log.
3. **Operators do not see club data.** What is on the platform's level (state
   of the club, its administrators' number, jobs, invoices) is enough for most
   help. The rest needs the club's own yes: `support_access_grants`, given by a
   club manager for a chosen time, ended at any time, visible in the club's log.
   Protected persons stay hidden also then (ADR 0022). There is no exception
   for emergencies.
4. **Several kinds of operator.** Capabilities (`support`, `clubs`,
   `billing`, `messages`, `maintenance`, `operators`) instead of one role
   that may do everything. A volunteer in support gets `support` and nothing
   else. The last holder of `operators` cannot be removed.
5. **The web never controls the server.** No container gets Docker's socket
   or the host's keys. The console writes a request ("deploy v1.8.0"); a small
   service on the host (systemd, outside Docker) fetches it, checks it against
   its own rules and runs the scripts that exist (`deploy.sh`, `refresh.sh`,
   `auto-updates.sh`). It knows a fixed list of actions, takes only signed
   releases of this repository that are newer than the running one, and can
   be switched off on the host. Someone who takes over the console can at worst
   install a genuine release. Production gets it after a week on the test
   server.
6. **App updates are signed elsewhere.** The key stays on the maintainer's
   computer (P3.17). The console shows published updates, and releases to
   production, pauses and withdraws what is already signed.
7. **Messages to the clubs** go to club managers, or also boards, treasurers
   or everyone, as inbox, push and email. Critical ones (security, personal
   data) cannot be opted out of and ask for a confirmation that they were
   read. The sender sees numbers and which clubs have not confirmed, never
   names or addresses. News
   goes to club managers, who may turn it off, and to all members only when the
   operator chooses it.
8. **The console is not the only way.** When the system is down, so is the
   console. Every action has its script in the documentation, and an encrypted
   list of the club managers' contact details follows the backup vault, to be
   opened only with the operator's own key.
9. **PostgreSQL is watched by numbers, not by its log.** A nightly job stores
   each statement's calls, time and pages from `pg_stat_statements`, which
   holds the text without values. Plans come from `EXPLAIN (GENERIC_PLAN)`,
   which neither runs the statement nor contains values. `auto_explain` and
   `EXPLAIN ANALYZE` stay development tools: their plans contain values, which
   can be personal data. The report proposes; an index is only ever changed by a
   migration.

**Consequences.** More surface to protect: the `ops.*` permissions get a
matrix test of their own, per capability. The host's service is new code with
high privileges and is kept small enough to read in one sitting. Self-hosted
installations get the console as well, without billing.

**Running cost.** None worth counting: some megabytes of statistics a month
and one email per club manager and message.

**Alternatives.** Portainer, pgAdmin or a ready-made admin panel: quick, but
they give full access without the club's yes, reasons or audit. Docker's socket
in a container: the same as root on the server. Letting operators act as a
club's manager: the usual way elsewhere, and exactly what the clubs should
not have to trust us with.
