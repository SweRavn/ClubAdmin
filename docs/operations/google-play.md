# The Android app on Google Play

Laganda's app is built for one server: its addresses are compiled in. Two apps
can be published from the same code:

| App | ID | Server |
|---|---|---|
| Laganda | `eu.laganda.app` | production |
| Laganda Preview | `eu.laganda.app.preview` | the test server (`production.md`, section 4) |

Start with **Laganda** on the internal test track. The test server's app can
also be sent to testers as an APK (`build-for-server.sh`, `production.md`), which
needs nothing from Google; publish it too if the testers find that awkward.

GitHub builds and signs the bundle; a person uploads it in the Play Console.
Uploading from GitHub would need a Google key there that can publish the app,
which is not worth it while releases are few.

## 1. Before you start

- **The server is up** with its real domain: the build asks it.
- `OPERATOR_CONTACT_EMAIL` is set in its `.env`: it is shown on the public
  privacy page `https://<domain>/privacy`, which Google wants a link to. Read
  the page and change what is not true for you before you publish.
- **A Google Play developer account**
  ([Play Console](https://play.google.com/console/signup), a one-time fee).
  Choose *organisation* if there is a company or association to use. A
  personal account created after 13 November 2023 must run a closed test with
  at least 12 testers for 14 days in a row before it may publish to everyone
  ([Google](https://support.google.com/googleplay/android-developer/answer/14151465)).
  The internal test track does not wait for that. Turn on two-step
  verification for the Google account.

## 2. The upload key

Google signs what phones install (Play App Signing). The upload key only proves
that a new version comes from you, and Google can replace it if it is lost. On
your own computer:

```sh
keytool -genkeypair -keystore laganda-upload.p12 -storetype PKCS12 \
  -alias upload -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Laganda"
base64 -w0 laganda-upload.p12        # macOS: base64 -i laganda-upload.p12
```

Keep the file and its password in the password manager. If the app is to take
[updates over the air](production.md#updating-the-mobile-app), set that up before
the first build: the certificate is compiled in. Then in GitHub:
Settings → Environments → New environment `google-play`:

- *Deployment branches*: only `main`. *Required reviewers*: you.
- Secrets: `ANDROID_UPLOAD_KEYSTORE_BASE64` (the output above) and
  `ANDROID_UPLOAD_KEYSTORE_PASSWORD`.
- Variables, from the server's `.env`: `PRODUCTION_DOMAIN` (`APP_DOMAIN`),
  `PRODUCTION_MOBILE_CLIENT_ID` (`AUTH_MOBILE_CLIENT_ID`) and
  `PRODUCTION_PROJECT_ID` (`AUTH_PROJECT_ID`). For the test server's app the
  same with `TEST_`; they are also built into the members' app, for its testers
  ([Testers in the app](production.md#testers-in-the-app)). None of them is secret.

## 3. Build

Actions → **Android store bundle** → Run workflow → `production`. It takes
about an hour, checks the bundle (`check-store-bundle.sh`: signed with your
key, not the debug key; the Android version Google asks for; no permission that
is not used) and leaves `laganda-production-aab` in the run for 14 days. The
version code counts minutes, so each build is newer than the last.

On a computer with the Android SDK, the same without GitHub:

```sh
export ANDROID_UPLOAD_KEYSTORE=~/laganda-upload.p12 ANDROID_UPLOAD_KEY_ALIAS=upload
read -rs ANDROID_UPLOAD_KEYSTORE_PASSWORD && export ANDROID_UPLOAD_KEYSTORE_PASSWORD
apps/mobile/scripts/build-for-server.sh --env /path/to/.env --variant production --bundle
```

## 4. The internal test

In the Play Console:

1. Create app: name Laganda, default language Swedish, app, free.
2. Testing → Internal testing → Create new release. Accept Play App Signing,
   upload the `.aab`, save and roll out.
3. Testers: make an email list with the testers' Google accounts (at most 100)
   and send them the link from the same page.
4. Setup → App signing: copy the SHA-256 fingerprint of the **app signing key
   certificate** (not the upload key) into the server's `.env`, so that
   invitation links open the app, and deploy again:

   ```sh
   MOBILE_ANDROID_PACKAGE=eu.laganda.app
   MOBILE_ANDROID_CERT_SHA256=AA:BB:…
   MOBILE_STORE_URL_ANDROID=https://play.google.com/store/apps/details?id=eu.laganda.app
   ```

## 5. Push notifications

The app works without them. To turn them on:

1. [Firebase](https://console.firebase.google.com): a project, add an Android
   app with the ID above, download `google-services.json`. Its content goes
   into the GitHub variable `GOOGLE_SERVICES_JSON` (it is not secret).
2. [Expo](https://expo.dev): a project; its ID goes into the variable
   `EXPO_PROJECT_ID`. Under Credentials → Android, for the app's ID, upload a
   service account key for FCM V1 made in Firebase
   ([Expo's guide](https://docs.expo.dev/push-notifications/fcm-credentials/)).
   That key is secret: only Expo gets it.
3. In the server's `.env`: `PUSH_PROVIDER=expo`, and `EXPO_ACCESS_TOKEN` if the
   Expo project asks for one (turn that on: otherwise anyone with a phone's
   token can send to it).
4. Build a new bundle: both values are compiled in.

## 6. Before it is open to everyone

Policy → App content. Proposed answers; you sign for them:

| Question | Answer |
|---|---|
| Privacy policy | `https://<domain>/privacy` |
| Account deletion | in the app, and `https://<domain>/privacy#deletion` |
| Ads | no |
| App access | needs a login: give the reviewers one of their own on the server the app talks to, in a club made for it, without a second factor. Never a real member's |
| App access: the test server | the text below, if the app is built with one ([Testers in the app](production.md#testers-in-the-app)) |
| Target audience | 13 and older. Younger ages bring in Google's rules for apps made for children; children under 13 are handled by their guardians |
| Data safety: collected | name, email, phone, address, user ID, date of birth, messages, photos, voice notes, files, payments to the club, and health data if the club uses the notes on allergies |
| Data safety: purpose | how the app works, and managing the account. Not advertising, not analytics |
| Data safety: shared | no (providers that work for you do not count as sharing) |
| Data safety: security | encrypted in transit; people can ask for deletion |

The change to the test server is no hidden feature: say it to the reviewers, in
the same field as the login (App Store: the review notes).

> A few adult testers whom we have chosen by name see "Server" in the app's
> settings. They can switch between our normal service and our own test server,
> which has made-up clubs and people only. An orange line at the top shows when
> the test server is used, with a button to go back. Its address is part of the
> app and cannot be changed or typed in. No other user sees this. It gives
> access to no content, payment or feature that the normal service lacks. If
> you want to see it, write to us and we give your test account the right.

The store page needs a 512 × 512 icon (`apps/mobile/assets/icon.png` made
smaller), a 1024 × 500 picture and at least two screenshots. Take these on the
test server: its people are made up.
