# Zitadel configuration as code

`pnpm auth:configure` (run by `pnpm dev:services`) applies this directory to
Zitadel through its API, idempotently. Implementation:
`packages/devtools/src/zitadel.ts`.

| File | Contents |
|---|---|
| `laganda.json` | Project `laganda`; OIDC apps `web` (confidential, code + PKCE), `mobile` (native, PKCE) and the `api` app; the `laganda-api` machine user (ends Zitadel sessions when a session is revoked; deletes the Zitadel user when an account is deleted, P1.8b, with the instance role `IAM_USER_MANAGER`); login, password, lockout and domain policies; token lifetimes; branding; languages; which login UI the apps use; the breached-password check's target and the API methods that call it (`passwordCheck`, ADR 0005). `${PUBLIC_WEB_URL}` and other `${VAR}`s come from the environment; `PRODUCT_NAME` and `APP_SCHEME` have defaults (ADR 0071). |
| `login-image/` | Our build of Zitadel's login UI v2 with Swedish and Norwegian (`locales/`, `patch.mjs`, `Dockerfile`; built by `.github/workflows/login-image.yml`, ADR 0005). |
| `login-v2-texts/<lang>.json` | Hosted texts merged over the login UI v2's built-in ones, for languages Zitadel has texts for (English: Laganda wording). |
| `login-texts/<lang>.json` | The same for the old login UI v1 (`"loginVersion": "v1"`). |

**Development:** the token of the `laganda-config` machine user is read from
Zitadel's bootstrap volume; results (client IDs, the web client's secret, the
API's and the login UI's machine-user tokens) are written to `.env.local`.
A kept token that Zitadel no longer accepts is replaced.

**Operators:** run against your Zitadel with an IAM-owner token and print the
results instead of writing a file:

```
ZITADEL_URL=https://auth.example.org ZITADEL_PAT=... PUBLIC_WEB_URL=https://club.example.org \
  pnpm auth:configure --print
```

Set the printed `AUTH_*` values and `ZITADEL_API_TOKEN` in the API's and web
app's environment, `ZITADEL_PASSWORD_CHECK_KEY` and
`ZITADEL_LOGIN_EVENTS_KEY` in the API's, and
`ZITADEL_LOGIN_TOKEN` in the `zitadel-login` container's.
Rerunning keeps existing client secrets and tokens when they are passed in
(`AUTH_WEB_CLIENT_SECRET`, `ZITADEL_API_TOKEN`, `ZITADEL_LOGIN_TOKEN`) and
still valid; otherwise new ones are generated. (`scripts/install.sh` and
`scripts/deploy.sh` do this for you.)

Login UI: Zitadel's login UI v2 (the `zitadel-login` container under
`https://<auth domain>/ui/v2/login`, `"loginVersion": "v2"`), from our own
image because upstream's has no Swedish (ADR 0005). Norwegian waits for
Zitadel ([#3](https://github.com/SweRavn/ClubAdmin/issues/3)).
`ZITADEL_LOGIN_IMAGE` replaces the image, e.g. with a local build:

```
docker build -t laganda-login:local infra/zitadel/login-image
ZITADEL_LOGIN_IMAGE=laganda-login:local pnpm dev:services
```

An installation with its own `PRODUCT_NAME` (ADR 0071) gets it in the English
texts from `auth:configure`; the Swedish and Norwegian ones are part of the
image, so build it with the name:

```
docker build --build-arg PRODUCT_NAME="Our name" -t our-login infra/zitadel/login-image
```

To update Zitadel: change `ZITADEL_VERSION` and `ZITADEL_COMMIT` in the
Dockerfile together with Zitadel's image in `compose.yml`; `patch.mjs`
fails if upstream's message tree, language list or password actions changed (add the new
messages to `locales/`). Once merged, the workflow's summary gives the new
tag and digest for `compose.yml`. Release the new server and the new login
image together: security fixes are often in the login pages only.
