# S.4 — The app against the test server

**Phase:** Security **Depends on:** S.2, P3.17

> Designed 2026-12-25 and decided the same day (ADR 0086). Small: two
> parts. Built 2026-12-26; what was decided then is at the end of ADR 0086.

## Context
Read first: `CLAUDE.md`, **ADR 0086**, ADR 0028, ADR 0075, ADR 0084,
`docs/operations/production.md` (the test server, app updates),
`docs/operations/google-play.md`.

What exists already:
- `apps/mobile/app.config.ts` puts one server's addresses in `extra`;
  `src/config.ts` reads them once as `appConfig`, which the client, login, push
  and web links use. `fingerprint.config.js` leaves `extra` out.
- `src/state/session.tsx`: login, cache and outbox per **person**, not per
  server: `laganda.login`, `laganda.cache-key.<person>` in the secure store,
  `query-cache-<person>` (MMKV), and `settings` for what is not secret.
- Files outside the account's cache: `sheet-music/<person>`,
  `training-pictures/<person>`, `cash-desk-receipts` and the match recordings
  (`src/api/match-notes-outbox.ts`), the last two without a person.
- `infra/zitadel/laganda.json` registers `laganda://auth/callback` on every
  server, so the store app can already log in on the test server.
- `GET /me` (`MeResponseSchema`); `platform_operators`, given by
  `packages/devtools/src/operator.ts`.
- The web's line "Testserver: påhittade klubbar och personer …"
  (`common.testServer`). The app has none.

## Goal
Karin tests for us. In the app's settings she chooses "Testservern", logs in as
the made-up Erik under an orange band, and tries the next version of the
server. One tap takes her back to her own Laganda, still logged in.

## Users and roles involved
Operators (give and take the right), named testers. No club role.

## Scope
**A. The right, on the server**
1. `test_server_users` (`person_id`, validity, `given_by_person_id`, `reason`),
   as `platform_operators`: RLS, history, merge references, one open row per
   person.
2. `GET /me` gets `testServer?: boolean`, true only with an open right, an
   adult and `TEST_SERVER_SWITCH=true` (default false), and never with
   `TEST_SERVER=true`. No statement more if it can be joined to one that
   exists; otherwise the budget is changed and says why.
3. `/ops/test-users`: give by the exact login email, list, take back. An
   address without an account gets the same answer as one without a match for
   other reasons; every try is audited, and limited to 20 an hour. Permission
   `ops.test_users.manage` (capability `operators` once P3.26 part B exists),
   MFA.
4. The same from the command line, beside `operator`.

**B. The app**
1. `AppExtra.testServer` from `MOBILE_TEST_API_URL`, `MOBILE_TEST_AUTH_ISSUER`,
   `MOBILE_TEST_CLIENT_ID`, `MOBILE_TEST_PROJECT_ID`; all or none, `https`
   only, another host than production, only in the `production` variant. Set in
   `build-for-server.sh`, the store workflow and `publish-app-update.sh`.
2. `src/server.ts`: which server, read once at start from `settings`;
   `appConfig` becomes the chosen server's. Changing writes the choice and
   calls `reloadAppAsync()`.
3. One function names every key and directory by server; production's names
   stay as they are. A lint rule or test finds `Paths.*`, `createMMKV` and
   secure store keys made without it.
4. The settings row, the question before the change (with the number of things
   not sent, and "use another password here than in production"), the band
   above the root `Stack`, sv, en, nb.
5. The check against production (ADR 0086, decision 5) with a token manager of
   its own. Its refresh must be written back to production's key, or the login
   is lost.
6. No `registerForPush` in test mode; a tapped notice or an invitation link
   keeps its path, goes back and opens there.
7. `UpdateGate` with the way back.

## Privacy and security
- The testers' right is personal data about a few people: shown to operators
  only, deleted 12 months after it ended, part of "Download my data".
- `/security-review` on B before it is published. _Still to do._
- `docs/security.md`: a row for "the test server is taken over". The reviewers'
  text in `google-play.md`. "Testers in the app" in `production.md`: give the
  right, make the login on the test server, take both back.

## Acceptance criteria
- [x] Without the right there is no row, and the app cannot be brought to the
      test server by a link, a notice or a setting
- [x] A build without the addresses, or with half of them: no switch, or the
      build stops; nothing in the app accepts a typed address
- [x] A test records every request in test mode: to the test server's hosts
      nothing that holds a production token, person ID, club ID, push address
      or invitation secret; to production only `/me` and the refresh of its own
      login
- [x] There and back with two unsent answers and a receipt photo: still there,
      sent to production only, once
- [x] The same person ID on both servers shares nothing (the demo's IDs are
      fixed)
- [x] Taking the right back: at the next start the row and all test data are
      gone, files too, and production is still logged in; the same after seven
      days without an answer
- [x] The band is on every screen, also login and "update required", with large
      text and a screen reader
- [x] Production's login survives 24 hours in test mode with refreshes in both
- [x] An existing user who updates the app is still logged in
- [x] Allow and deny tests, matrix, `/me` budget, sv/en/nb, a help topic
- [ ] Maestro: there and back between two local servers, or by hand with a
      protocol in `docs/operations/production.md` if CI cannot run two. _The
      protocol is written ("Testers in the app"): CI has one server. It is not
      yet done on a phone_

## Out of scope
Any other server, typed addresses, push in test mode, copying data between the
servers, a switch on the web (it has two addresses), choosing the app's
version.

## Decided by the maintainer (2026-12-25)
1. The switch is built, small, as soon as the current packages are done. Until
   then testers use "Laganda Preview", which stays for testing new versions of
   the app.
2. No push notices from the test server in the ordinary app; they are tested in
   Preview.
