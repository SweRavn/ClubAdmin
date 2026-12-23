# S.2 — Before the first production server

**Phase:** Security  **Depends on:** S.1, P3.16  **ADRs:** 0074 (vault), 0075 (test server)

## Goal
Two servers can be installed within days: one for real members and one for
testing under the same conditions. The backups survive a taken-over server
without being readable from it, logins with a second factor are tried with
the apps people have, and the app can be installed from Google Play.

## Parts
**A. The vault.** A daily copy, encrypted with public keys, in a bucket where
the server may only write (ADR 0074). Restore tested without the server.

**B. The test server.** The same stack, images and settings as production on
names of its own under the same domain. The demo's clubs with real logins for
the testers; nobody logs in with a shared password; no email leaves for
others than the testers; search engines stay out; it is plain to see that it
is the test server.

**C. The second factor.** The login page's QR code read as an app reads it,
Google Authenticator's limits first (SHA-1, six digits, 30 seconds), clock
drift, a used code, a lost phone. A checklist for the real apps.

**D. Google Play.** A signed bundle with a rising version code, built in CI;
a person uploads it to the internal test track (no Google key in GitHub). What the store asks for: privacy
policy, deletion of the account, data safety form.

## Acceptance criteria
- [ ] With the server's vault key nothing can be read, listed or deleted;
      CI tries it. A run that is written over is noticed and still readable.
- [ ] `install.sh --test-server` gives a filled database where every login is
      a real address with its own password.
- [ ] A code from the QR code on the login page logs in; a wrong or used one
      does not; a tester who has lost the phone can be let in again.
- [ ] CI builds a signed bundle, and refuses to without the keys.

## Out of scope
iOS and the App Store; app updates without the store (P3.17).
