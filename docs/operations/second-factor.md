# Two-step verification: checks and lost phones

People add a second factor under "Mitt konto" → "Tvåstegsverifiering"
(`/me/second-factor`): an authenticator app (one-time codes, TOTP) or a
security key. The page opens Zitadel's own page and then logs in again. In the
mobile app, the step-up dialog leads to the account page at Zitadel. What
needs a second factor: `docs/roles-and-permissions.md`.

## What the tests cover

`apps/web/e2e/zitadel.spec.ts` runs on every push, against the real login:

- the QR code is read from a picture of the page, as a phone does it;
- the values are SHA-1, 6 digits and 30 seconds. Some apps ignore other
  values and would show codes that never work;
- the name in the app is the product's (`SECOND_FACTOR_NAME`, default
  `PRODUCT_NAME`) and the account is the email address;
- a wrong code is refused with a readable message, both when the app is added
  and when logging in; a phone whose clock is 30 seconds slow works;
- a security key with a PIN or fingerprint is added and used (Chromium's
  virtual key; Zitadel does not accept a key without either);
- after an administrator has removed a lost app, the password is enough.

Tried by hand against Zitadel v4.19.5: a code that has been used is refused
the second time, and the code before and after the current one is accepted
(30 seconds either way), older ones not. After ten wrong codes in a row the
account is locked (`lockout` in `infra/zitadel/laganda.json`); an
administrator unlocks it in the console.

## Checking with real apps

The standard is the same for all apps, so what differs is the camera, the
name shown and how the app handles backup. Do this once on the test server
(`production.md`, "The test server"), Google Authenticator first, and again
after an upgrade of Zitadel. Use one tester for each app: an account has one
authenticator app at a time.

For each app: (1) add it with the QR code; (2) check the name; (3) log out and
in with a code; (4) turn flight mode on, wait for a new code and log in with
it from the computer; (5) enter a wrong code and read the message.

| App                                            | Android       | iPhone        | Date and version |
| ---------------------------------------------- | ------------- | ------------- | ---------------- |
| Google Authenticator                           |               |               |                  |
| Microsoft Authenticator                        |               |               |                  |
| Apple Passwords                                | not available |               |                  |
| Bitwarden                                      |               |               |                  |
| 1Password                                      |               |               |                  |
| Proton Authenticator                           |               |               |                  |
| Aegis                                          |               | not available |                  |
| Security key (YubiKey or similar, USB and NFC) |               |               |                  |

On the phone itself the QR code cannot be scanned: there, press the address
below the code, which opens the authenticator app, or copy it. Check that
too, on both systems.

## A lost phone

There are no recovery codes: the login page of this Zitadel version does not
offer them. So:

1. Advise administrators of clubs to add both an app and a security key, and
   to turn on the backup in their authenticator app.
2. When someone has lost the only one, make sure who it is: **not** by an
   email or message alone, since someone who has taken over the mailbox
   writes the same. Meet, or call the number the club already has.
3. Open Zitadel's console (`https://auth.<domain>/ui/console`) as the
   administrator → Users → the person → second factors, and remove the lost
   one. Zitadel keeps the event with who did it.
4. If the phone was stolen, also have the person change the password and end
   the other logins under `/me/sessions`.
5. The person logs in with the password and adds a new factor.

The administrator of Zitadel needs a second factor too, and a second
administrator should exist: nobody else can help the first one.
