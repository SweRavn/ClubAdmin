# 0005 — Authentication via Zitadel (OIDC)

**Status:** Accepted

**Context.** Authentication is security-critical and includes passkeys, MFA,
social login, and later national eID (BankID, Freja). Building it ourselves is
risky.

**Decision.** Zitadel (AGPL-3.0, Go, PostgreSQL-backed) as OIDC provider,
sharing the Postgres cluster in a separate database. The app only speaks
standard OIDC, so Keycloak or another provider can replace it. Web uses a BFF
pattern (tokens server-side); mobile uses PKCE with secure storage. A
development-only `DEV_AUTH` provider supports persona login with seed data.

**Consequences.** One more service to run (included in compose). The app has no
password handling. eID comes via an OIDC broker configured in Zitadel.

**Amendment (P0.6).** Zitadel's configuration is code: `pnpm auth:configure`
applies `infra/zitadel/` (project, apps, policies, branding, texts)
idempotently. The apps use Zitadel's **built-in login UI (v1)**, because the
separate login UI v2 has no Swedish translation (its languages are fixed in
the build); v1 has complete Swedish texts and supports passkeys, TOTP,
security keys, self-registration with email verification and lockout. The
`loginVersion` setting in `infra/zitadel/clubadmin.json` switches back to v2
once it supports Swedish (and the `zitadel-login` container returns;
[#3](https://github.com/SweRavn/ClubAdmin/issues/3)).
Zitadel has no breached-password check of its own; ours is described in the
amendments below ([#1](https://github.com/SweRavn/ClubAdmin/issues/1)). The lockout policy is set on the
organisation, because Zitadel v4 cannot change it instance-wide over REST
([#2](https://github.com/SweRavn/ClubAdmin/issues/2)). How the API reads MFA and the login time from
Zitadel's tokens is ADR 0024.

**Amendment (S.1 part A, 2026-12-19): login UI v2 and the breached-password
check.** Where can our code see a new password before Zitadel stores it?
Found against Zitadel v4.19.5:
- The login UI v1 calls Zitadel's internal commands directly
  (`AddUserHuman`, `ChangePassword`, `SetPasswordWithVerifyCode` in
  `internal/api/ui/login`), not the API. So Actions v2, which run on API
  requests, events and a few token functions, never see its passwords.
- The older JavaScript Actions run in v1 only at registration (flow
  "Internal Authentication", trigger "Pre Creation", where the submitted
  form is readable). Password change and reset have no hook at all.
- The login UI v2 is a separate application that calls the API:
  - registration through `zitadel.user.v2.UserService/AddHumanUser` or
    `CreateUser`;
  - password change and reset through `UserService/SetPassword` (with the
    current password or the emailed code).

  An Actions v2 execution on these requests, and on the management API's
  methods that set a password, reaches every path, administrators'
  included.

Decision (the maintainer, 2026-12-19): move to the **login UI v2** now
rather than leaving password change and reset unchecked.
- The `zitadel-login` container joins the stack behind Caddy.
- `loginVersion` becomes v2 and the instance requires it.
- Login v2 has no Swedish or Norwegian in its build (v4.19.5 and upstream
  main as of 2026-12-21), and it filters the browser's language against
  its own list. Hosted login translations do not help: Zitadel refuses to
  read one for a language it has no built-in texts for when that language
  is also the instance's default (`HostedLoginTranslationNotFound`), and
  the login UI then falls back to English.
  Decision (the maintainer, 2026-12-21): **our own login image**
  (`infra/zitadel/login-image`). It builds upstream's `apps/login` from the
  pinned tag and commit, adds our Swedish and Norwegian message files
  (`locales/`, complete, in ClubAdmin's wording) and adds sv and nb to its
  language list (`patch.mjs`, which fails if upstream's files change
  shape). `.github/workflows/login-image.yml` builds, signs and pushes it
  to GHCR; `compose.yml` pins it. Everything else is upstream's build. We
  offer the message files upstream and go back to upstream's image once
  it ships Swedish.
  - English keeps upstream's built-in texts with our changes as a hosted
    translation (`infra/zitadel/login-v2-texts/en.json`, set by
    `auth:configure`): for a language Zitadel has texts for, it returns
    them merged, which would otherwise replace ours.
  - Norwegian is in the image but cannot be chosen yet: Zitadel's server
    has no Norwegian (its allowed languages come from its own list), so
    [#3](https://github.com/SweRavn/ClubAdmin/issues/3) stays open.
  - Swedish is the instance's default language. For it the login UI's
    request for hosted texts fails (logged as a warning, once per page)
    and it uses the image's file.
  - `EMAIL_VERIFICATION=true` on the login container: login v2 otherwise
    completes a registration or login with an unverified address (v1
    asked for the code). The API refuses such accounts anyway
    (`verified_email_required`).
  - Registering with an address that exists gives a general "could not
    create the account" (v1 said it existed): it no longer tells whether
    an address has an account.
- The check itself is our code, not a script in Zitadel: an Actions v2
  target on an internal API route (`modules/password-check`).
  - It sees the request, takes the new password, and sends five hex
    characters of its SHA-1 to the Have I Been Pwned range API.
  - It refuses with a message the login UI translates, or lets the
    request through.
  - It fails open, as the maintainer decided on 2026-12-13
    (`docs/security.md`).

**Amendment (S.1 part A2, 2026-12-22): how the check is built.**
- **Target.** `pnpm auth:configure` creates a `restWebhook` target with
  `interruptOnError` (not `restCall`, as first planned: a webhook can stop
  a request but never change it) and one execution per API method that
  takes a new password (`passwordCheck.methods` in
  `infra/zitadel/clubadmin.json`): the user service v2 and v2beta,
  organisation creation with an administrator, and the auth, management
  and admin v1 methods, so administrators' changes in Zitadel's console are
  covered too. Not covered: the instance administrator's bulk import
  (`ImportData`) and the system API. Requests with a **hashed** password
  have nothing to check (imports, `pnpm dev:idp-sync`).
- **Signature.** Zitadel signs the raw body (HMAC-SHA256, header
  `ZITADEL-Signature`, five minutes' tolerance). The key is Zitadel's;
  `auth:configure` writes it to `ZITADEL_PASSWORD_CHECK_KEY`.
- **Route and address.** Zitadel calls
  `http://caddy:8090/internal/zitadel/password-check`: a port of Caddy that
  is only open on the Docker network. The public hosts answer 404 for
  `/internal`. Zitadel resolves the name when the target is created, before
  the API runs for the first time; Caddy is up by then, and it also spreads
  the calls over the API containers.
- **Failing open also when our API is down.** If a target cannot be reached,
  Zitadel stops the request, or, with `interruptOnError` off, ignores
  refusals too. So Caddy answers `200 {}` when the API is down, does not
  have the route yet (a deployment, a rollback) or answers with an error.
  Only an explicit refusal stops a password.
- **Zitadel's deny list.** Zitadel refuses targets on private addresses by
  default, which is every Docker address. `compose.yml` sets
  `ZITADEL_HTTPCLIENT_DENYLIST` to the default list without 172.16.0.0/12
  and 192.168.0.0/16. Loopback, link-local (cloud metadata), 10.0.0.0/8 and
  the IPv6 ranges stay denied. Only an instance administrator can add
  targets. An installation whose Docker networks use other private ranges
  sets the variable itself.
- **The refusal in the login UI.** Login v2 replaces the server's message
  with a general error, so our image (`patch.mjs`) recognises the message's
  start (`password_breached`) and shows its own text (sv, nb, en) at
  registration, reset and change.

**Amendment (2026-12-24): Zitadel v4.23.2.** The server and our login image
move from v4.19.5 together. Actions v2 (targets, signature, deny list) and
the token settings are unchanged. What people notice in the login pages:
- **Links in emails.** A link for a new password or a confirmed address
  returns to the waiting login only in the browser that asked for it, within
  an hour. Elsewhere the step is completed, but the person ends up on our
  start page and logs in there. (Upstream's fix for GHSA-96c5-qgp8-vc5r.)
- **Reset with the code typed in.** Every refusal now has the same text, so
  that it does not tell whether an address has an account. Our image words
  it so that it also names the breached-password check. The emailed link,
  registration and change still show the check's own text.
- **The change page** (`/password/change`) works only for someone who must
  change the password, and after the second factor. We do not link to it:
  people change their password with "Glömt lösenordet?".
