# 0086 — The app against the test server: a right given in production, an address built in

**Status:** Accepted (2026-12-25, S.4), built 2026-12-26; what was decided then is
at the end. The maintainer accepted the proposals, points marked _chosen here_
among them. Builds on ADR 0028 (the
app), 0029 (compatibility), 0075 (the test server) and 0084 (operators).

**Context.** The maintainer wants to use the same app against production and
the test server, and to give certain users the right to change. The app is
built for one server: its addresses are compiled in, and the app in the stores
connects to laganda.eu only
([#12](https://github.com/SweRavn/Laganda/issues/12)); those with a server of
their own build their own app. That holds. An app where one can type a server's
address is a gift to whoever wants to phish our members.

There is already a way: `Laganda Preview` (`APP_VARIANT=preview`), a second app
for the test server that is installed beside the first.

**What each is good for.**

| | A switch in the store app | The Preview app |
|---|---|---|
| Tries | the **server's** next version with the app members have | the **app's** next version |
| New app code | no: the same JavaScript as in production | yes, through its own update channel |
| Install | nothing; also on iPhone | an extra app: APK, Play's test track or TestFlight |
| Notices (push) | no (6) | yes |
| Confusion | same icon, so a band is needed | own name and icon |
| Exists | no | yes |

The switch answers "does the app everyone has still work when the server is
updated?", which Preview does not, and lets testers in without an install. It
does not test a new app.

**Decision.** Build the switch, small, and keep Preview for the app's own
versions.

1. **The address is built in.** The app's `extra` gets `testServer` (API
   address, issuer, client and project ID), set when the hosted service's app
   is built. A build without it, as a self-hosted one is unless its builder
   sets it, has no switch. `extra` is not part of the native fingerprint, so an
   update over the air (P3.17) can carry it, signed as all updates. The server
   only says **yes or no**, never where: whoever takes over production's API
   still cannot send the testers to an address of their choice.
2. **The right is given in production.** `test_server_users` (person, from, to,
   given by), written by an operator with a second factor and a reason, in
   `/ops` or with a command, audited both ways. It is not a club permission,
   and no club sees it. Adults only (_chosen here_). `GET /me` answers
   `testServer: true` for those who have it; the test server itself never does.
   It opens nothing on the test server: a login there is made as today (ADR
   0075).
3. **One row in the app's settings,** "Server: Laganda / Testservern", only for
   those with the right and a build that has the address. Before the change it
   says what happens, and if something is not sent yet. Then the app **starts
   again** (`reloadAppAsync`) and reads the chosen server at start. No code
   runs with two servers at once, except the check in 5.
4. **Everything is kept apart by server.** The keys of the secure store, the
   encrypted cache with outbox and unsent recordings, files on disk and
   settings per person get the server in their name (production keeps today's
   names, so nobody is logged out). The test server has its own login in the
   browser, with its own account. Coming back, production is as one left it:
   logged in, with what was waiting to be sent.
5. **The right is asked for again.** At each start on the test server, and at
   most every 24 hours while it is open, the app asks **production** `/me` with
   production's login. "No", or a login that has ended, clears everything of
   the test server and goes back. Without an answer for seven days it goes back
   too. Logging out from production clears the test data as well.
6. **Nothing from production goes to the test server:** no token, person ID,
   club, link or push address.
   - _Push:_ the app does not register for push on the test server. The phone's
     push address belongs to the store app, and a taken-over test server could
     otherwise send notices that look like production's. Notices from
     production still arrive; tapping one goes back to production first.
   - _Invitation links_ (`https://laganda.eu/join/…`, `laganda://join/…`)
     always belong to production. In test mode the app does not look them up;
     it offers to go back. Otherwise the secret in the link would be sent to
     the test server.
7. **It is seen.** A band at the top of every screen, also login, update and
   error screens: a colour used for nothing else, a sign and the word
   "Testserver", read by screen readers, with "Tillbaka" one tap away. If the
   test server requires a newer app, that screen has the way back as well.
8. **For the stores** it is not a hidden feature: the notes for the reviewers
   describe it, with an account that has the right if they want to see it.

**If the test server is taken over,** it can show false content to testers
under a band that says test, and take the passwords typed on its login page.
Therefore: testers use another password there than in production, which the
first change says; production's cookies and passkeys do not work there (ADR
0075); the right is for named people and can be taken back; and turning it off
for all is one command (`TEST_SERVER_SWITCH=false` in production, answered as
"no" to everyone).

**The manifesto's four questions.** The clubs and members notice nothing. The
individual is as protected as before, if 4 and 6 hold. It is small.

**Running cost.** None: a column in an answer that is already fetched, and one
such question a day per tester. The test server exists.

**Consequences.** An app with old JavaScript meets a newer server, which is the
point, and what ADR 0029 promises to carry. If the test server is installed
again and gets new client IDs, the app needs an update over the air.

**Alternatives.**
- *Only Preview:* costs nothing and is enough for a few testers with Android.
  Use it until the switch is built.
- *The address from production's answer:* no update when it changes, but see 1.
- *Letting the store app take Preview's updates* (Expo can change the channel's
  name while running, [docs](https://docs.expo.dev/eas-update/override/)): the
  two have different runtime versions and would not match, and one app would
  carry untested code into production's data.
- *A field for any address:* no. Issue 12.

**Built, and decided there (2026-12-26).**

- *An unknown birth date is not an adult.* The right can then not be given, with
  the same answer as for an address without an account.
- *A right that ends while the app is open:* the app notices within 24 hours,
  not only at the next start. An answer that cannot be read, and a server that
  is down, count as no answer.
- *"Back" keeps the test server's login and data,* so that a tester can go there
  and back. Taking the right back, logging out from production, another login
  in production, seven days without an answer and an app built without the test
  server delete them: keys first, then the caches, files and the picture cache.
  What could not be deleted is tried again at each start.
- *Before the change* the app asks production once more, stores a refresh that
  is on its way, and gives nobody a token after that. If the refresh takes more
  than 20 seconds the app stays in production; on the way back it goes anyway.
- *A notice* takes the app back by itself. *A link* asks first: the phone gives
  the app the link that opened it again after each start, and going back by
  itself would then never let the tester in. The path waits in production's
  part of the secure store, at most ten minutes, and is deleted when it is read.
- *A code typed by hand* on the test server is taken as the test server's: there
  are such codes. The page says where a real one belongs.
- *If the test server's answers stop the app's screens,* the band, "Back" and
  the question to production are left on a screen of their own.
- *Updates over the air* are fetched as usual, from the update server; they
  carry nothing about the person.
- *The band* takes the room under the phone's status
  bar, above "update required", the biometric lock and the login too.
