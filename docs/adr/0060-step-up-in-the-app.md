# 0060 — Step-up sign-in in the app

**Status:** Accepted (2026-12-03, P3.2).

**Context.** Some actions need a second factor (`@RequireMfa`, policies with
`mfa`: managing roles, club settings, member exports and imports, some
reads of protected data) or a recent login (`@RecentAuth`: changing the
login email, exports, imports). The API answers `403 mfa-required` or
`reauthentication-required`; the web app sends the person through the
login again. The app had no such path and said "use the web app", which
blocks administration on the phone (P3.2).

**Decision.**
1. **Sign in again on the spot.** On either answer the app shows
   "Bekräfta med inloggning" (`StepUpPrompt`, and `ActionError` around a
   failed action). It runs the same authorization code + PKCE flow as the
   login with `prompt=login` and `max_age=0`: Zitadel asks for every factor
   the person has set up, so the new tokens carry a fresh `auth_time` and,
   for someone with a second factor, `mfa` in `amr`.
2. **Same person only.** The new login must be the same person (`GET /me`);
   another account's login is dropped (its refresh token revoked) and the
   session stays as it was. The new tokens and refresh token replace the
   session's in secure storage; nothing about the factor is stored.
3. **Retry once.** After a successful step-up the action (or the screen's
   load) runs again once. If the person has no second factor (`GET /me`
   says `mfa: false` after signing in), the app says so and links to
   Zitadel's account page to add one; the action stays refused.
4. **Development builds** step up through the persona's development tokens
   with a second factor (DEV_AUTH), so Maestro flows exercise the path.

**Consequences.** Administration that needs a second factor works in the
app (P3.2). A person without a second factor still cannot manage roles,
on any client. Zitadel's own policy decides which factors it asks for;
the API keeps deciding what each endpoint needs.

**Amendment (2026-12-25): the web too.** A refused download on the web (the
member register, "download my data") leads to "Logga in igen"
(`/auth/login/start?reauthenticate=1`, also `prompt=login` and `max_age=0`)
and back to its page, which then starts the download. The app has no download
of the register.
