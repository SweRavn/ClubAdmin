# 0075 — The test server: production's twin, with logins for named testers

**Status:** Accepted (2026-12-23, S.2 part B). Builds on ADR 0026 and ADR 0005.

**Context.** Beside the production server there will be one for trying things
under the same conditions: certificates, email, Zitadel, the app on a phone,
updates. It is on the internet under the same domain. The demo installation
(`install.sh --demo`) does not fit there: 30 logins, club managers among them,
share a password that is printed in this repository. An empty database does
not fit either: there is nothing to look at.

**Decision.**

1. **The demo's people stay as data, without logins.** A register with 160
   people, groups, guardians, protected identities and invoices is what makes
   a test worth something, and all of them are made up. No copy of
   production's data, not even a scrambled one: it would put members' details
   on the machine with the lower guard.
2. **Named testers log in as chosen personas** (`--test-login anna=address`).
   The persona's account gets the tester's real address, and Zitadel a user
   with a one-time password to change. So password reset, email verification,
   the second factor and passkeys work as for a member. The shared password is
   refused there, and neither kind of installation can be turned into the
   other or be made of one with real members.
3. **Email goes to the testers alone** (`MAIL_ALLOWED_RECIPIENTS`, required
   in effect: with `TEST_SERVER=true` and an empty list nobody gets any). The
   log has the message's ID, not the address. The API knows the same list
   (2026-12-25): whoever invites an address outside it is told so on the page
   and gets the invitation's link to pass on, which still works only for a
   login with that address.
4. **It says what it is:** a line on every page, and `X-Robots-Tag: noindex`.
5. **Names of its own under the same domain**: `test.laganda.eu` with `api.`,
   `auth.` and `s3.` below it, and its own secrets, database and buckets. The
   two are the same *site* to a browser, so the cookies must not be shared:
   they have the `__Host-` prefix, which one host cannot set for another, and
   Zitadel's belong to its own host.

**Consequences.**

- A tester needs one address per persona; `you+erik@…` works with most
  providers.
- A passkey made on the test server does not work in production, and the
  other way round: they belong to `auth.test.…`.
- Codes and calendar links of the demo are public. They open made-up data.

**Alternatives considered.**
- *Only new accounts, no personas:* a tester would begin in an empty club and
  build all of it by hand before anything can be tried.
- *Another domain for test:* the strongest separation for the browser; the
  owner wants one domain, and nothing depends on the difference.
- *Login by password in Caddy in front of everything:* the app and the
  calendar feeds could not get through.
