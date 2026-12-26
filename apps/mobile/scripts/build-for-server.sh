#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The Android app for one server (P3.16): a preview build (no persona
# picker, no development code) that talks to the server's API and logs in
# through its Zitadel, for testers to install on their phones.
#
#   apps/mobile/scripts/build-for-server.sh --env /path/to/server/.env
#   apps/mobile/scripts/build-for-server.sh --domain klubb.example.se \
#     --client-id 2951…@laganda --project-id 2951…
#
# --env reads the server's settings from its .env (scripts/install.sh writes
# them: APP_DOMAIN, API_DOMAIN, AUTH_DOMAIN, AUTH_MOBILE_CLIENT_ID,
# AUTH_PROJECT_ID, and PRODUCT_NAME, APP_ID and APP_SCHEME for an app of its
# own, ADR 0071); only those keys are read, never its secrets. The server
# needs a certificate phones trust (a public domain, not --tls internal).
# Needs Java 17+ and the Android SDK (docs/development.md, "Mobile app").
# --bundle makes the signed bundle (AAB) Google Play takes instead; the upload
# key comes from ANDROID_UPLOAD_KEYSTORE, ANDROID_UPLOAD_KEYSTORE_PASSWORD and
# ANDROID_UPLOAD_KEY_ALIAS (docs/operations/google-play.md).
# With --updates-certificate the app takes updates over the air (P3.17,
# docs/operations/production.md, "Updating the mobile app"), and what it was
# built with is kept in .local/app-updates for scripts/publish-app-update.sh.
# With --test-env or --test-domain the production app also knows the test
# server, for those who are given the right to change to it (S.4, ADR 0086).
# Prints the APK's path; install it with `adb install` or send it to the phone.
set -euo pipefail

MOBILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

env_file="" domain="" app="" api="" auth="" client_id="" project_id=""
variant=preview arch="arm64-v8a" out="" dry_run=false bundle=false check=true
test_env="" test_domain="" test_client_id="" test_project_id=""
updates_url="" updates_certificate="${EXPO_UPDATES_CERTIFICATE:-}" settings_only=false

usage() {
  cat <<'EOF'
Usage: build-for-server.sh (--env FILE | --domain DOMAIN --client-id ID --project-id ID) [options]
  --env FILE         the server's .env (its domains, the mobile client and project IDs)
  --domain DOMAIN    the domain install.sh was given: the web on DOMAIN, the API on
                     api.DOMAIN, Zitadel on auth.DOMAIN
  --app/--api/--auth HOST   override one host
  --client-id ID     Zitadel's mobile client ID (AUTH_MOBILE_CLIENT_ID)
  --project-id ID    Zitadel's project ID (AUTH_PROJECT_ID)
  --variant V        preview (default) or production
  --arch A           CPU architectures, comma-separated (default arm64-v8a; emulators: x86_64)
  --bundle           the signed bundle for Google Play (.aab, all phone architectures)
  --version-code N   its number, higher than the last uploaded (default: minutes since 2026)
  --updates-certificate FILE   the app takes updates signed for this certificate
                     (or EXPO_UPDATES_CERTIFICATE); without it, no updates
  --updates-url URL  the update server (default: https://UPDATES_DOMAIN/manifest from
                     --env, or updates.DOMAIN)
  --test-env FILE    the test server's .env: the production app can change to it
                     (testers only, docs/operations/production.md, "Testers in the app")
  --test-domain DOMAIN --test-client-id ID --test-project-id ID   the same without its .env
  --settings-only    write .local/app-updates/<variant>.env and stop
  --no-server-check  build although the server does not answer yet
  --out FILE         where the APK goes (default apps/mobile/build/laganda-<api host>.apk)
  --dry-run          print the settings and stop
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env) env_file="${2:?}"; shift 2 ;;
    --domain) domain="${2:?}"; shift 2 ;;
    --app) app="${2:?}"; shift 2 ;;
    --api) api="${2:?}"; shift 2 ;;
    --auth) auth="${2:?}"; shift 2 ;;
    --client-id) client_id="${2:?}"; shift 2 ;;
    --project-id) project_id="${2:?}"; shift 2 ;;
    --variant) variant="${2:?}"; shift 2 ;;
    --arch) arch="${2:?}"; shift 2 ;;
    --bundle) bundle=true; shift ;;
    --version-code) export APP_VERSION_CODE="${2:?}"; shift 2 ;;
    --updates-certificate) updates_certificate="${2:?}"; shift 2 ;;
    --updates-url) updates_url="${2:?}"; shift 2 ;;
    --test-env) test_env="${2:?}"; shift 2 ;;
    --test-domain) test_domain="${2:?}"; shift 2 ;;
    --test-client-id) test_client_id="${2:?}"; shift 2 ;;
    --test-project-id) test_project_id="${2:?}"; shift 2 ;;
    --settings-only) settings_only=true; shift ;;
    --no-server-check) check=false; shift ;;
    --out) out="${2:?}"; shift 2 ;;
    --dry-run) dry_run=true; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# One key of the server's .env, without quotes (never sourced: it holds secrets).
from_env() {
  [ -n "$env_file" ] || return 0
  grep -E "^$1=" "$env_file" | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

if [ -n "$env_file" ]; then
  [ -f "$env_file" ] || die "no file $env_file"
  app="${app:-$(from_env APP_DOMAIN)}"
  api="${api:-$(from_env API_DOMAIN)}"
  auth="${auth:-$(from_env AUTH_DOMAIN)}"
  client_id="${client_id:-$(from_env AUTH_MOBILE_CLIENT_ID)}"
  project_id="${project_id:-$(from_env AUTH_PROJECT_ID)}"
  port="$(from_env CADDY_HTTPS_PORT)"
  updates="$(from_env UPDATES_DOMAIN)"
  for key in PRODUCT_NAME APP_ID APP_SCHEME; do
    value="$(from_env "$key")"
    [ -z "$value" ] || export "$key=$value"
  done
  [ "$(from_env CADDY_TLS)" != internal ] ||
    die "the server uses Caddy's internal CA (--tls internal): phones do not trust it"
fi
if [ -n "$domain" ]; then
  app="${app:-$domain}"
  api="${api:-api.$domain}"
  auth="${auth:-auth.$domain}"
  updates="${updates:-updates.$domain}"
fi
[ -n "$api" ] && [ -n "$auth" ] && [ -n "$app" ] || die "the server's domains are missing (--env or --domain)"
[ -n "$client_id" ] || die "the mobile client ID is missing (--client-id or AUTH_MOBILE_CLIENT_ID in --env)"
[ -n "$project_id" ] || die "the project ID is missing (--project-id or AUTH_PROJECT_ID in --env)"
case "$variant" in preview | production) ;; *) die "--variant is preview or production" ;; esac
suffix=""
[ -z "${port:-}" ] || [ "$port" = 443 ] || suffix=":$port"

export APP_VARIANT="$variant"
export MOBILE_API_URL="https://$api$suffix"
export MOBILE_WEB_URL="https://$app$suffix"
export AUTH_ISSUER="https://$auth$suffix"
export AUTH_MOBILE_CLIENT_ID="$client_id"
export AUTH_PROJECT_ID="$project_id"

# The test server, all or nothing; app.config.ts checks it again.
unset MOBILE_TEST_API_URL MOBILE_TEST_AUTH_ISSUER MOBILE_TEST_CLIENT_ID MOBILE_TEST_PROJECT_ID
if [ -n "$test_env$test_domain$test_client_id$test_project_id" ]; then
  [ "$variant" = production ] || die "only the production app can change to the test server (--variant production)"
  test_api="" test_auth="" test_suffix=""
  if [ -n "$test_env" ]; then
    [ -f "$test_env" ] || die "no file $test_env"
    test_api="$(env_file="$test_env" from_env API_DOMAIN)"
    test_auth="$(env_file="$test_env" from_env AUTH_DOMAIN)"
    test_client_id="${test_client_id:-$(env_file="$test_env" from_env AUTH_MOBILE_CLIENT_ID)}"
    test_project_id="${test_project_id:-$(env_file="$test_env" from_env AUTH_PROJECT_ID)}"
    port="$(env_file="$test_env" from_env CADDY_HTTPS_PORT)"
    [ -z "$port" ] || [ "$port" = 443 ] || test_suffix=":$port"
  fi
  if [ -n "$test_domain" ]; then
    test_api="api.$test_domain" test_auth="auth.$test_domain"
  fi
  [ -n "$test_api" ] && [ -n "$test_auth" ] && [ -n "$test_client_id" ] && [ -n "$test_project_id" ] ||
    die "the test server needs its domain, client ID and project ID (--test-env, or all three)"
  [ "$test_api" != "$api" ] && [ "$test_auth" != "$auth" ] || die "the test server is the same server"
  export MOBILE_TEST_API_URL="https://$test_api$test_suffix"
  export MOBILE_TEST_AUTH_ISSUER="https://$test_auth$test_suffix"
  export MOBILE_TEST_CLIENT_ID="$test_client_id"
  export MOBILE_TEST_PROJECT_ID="$test_project_id"
fi

unset EXPO_UPDATES_URL EXPO_UPDATES_CERTIFICATE
if [ -n "$updates_certificate" ]; then
  [ -f "$updates_certificate" ] || die "no file $updates_certificate (--updates-certificate)"
  [ -n "$updates_url" ] || [ -n "${updates:-}" ] ||
    die "which update server? --updates-url (this server has none: scripts/install.sh --updates)"
  export EXPO_UPDATES_URL="${updates_url:-https://$updates$suffix/manifest}"
  EXPO_UPDATES_CERTIFICATE="$(cd "$(dirname "$updates_certificate")" && pwd)/$(basename "$updates_certificate")"
  export EXPO_UPDATES_CERTIFICATE
elif [ -n "$updates_url" ] || [ "$settings_only" = true ]; then
  die "updates need the signing certificate (--updates-certificate)"
fi

# What scripts/publish-app-update.sh must know to make updates for this app. No
# secrets; the version of the native code is worked out from it.
write_settings() {
  local file="$MOBILE/../../.local/app-updates/$variant.env" key
  mkdir -p "$(dirname "$file")"
  for key in MOBILE_API_URL MOBILE_WEB_URL AUTH_ISSUER AUTH_AUDIENCE AUTH_MOBILE_CLIENT_ID AUTH_PROJECT_ID \
    PRODUCT_NAME APP_ID APP_SCHEME EXPO_PROJECT_ID EXPO_OWNER GOOGLE_SERVICES_FILE \
    MOBILE_IOS_APP_ID SOURCE_URL EXPO_UPDATES_URL EXPO_UPDATES_CERTIFICATE \
    MOBILE_TEST_API_URL MOBILE_TEST_AUTH_ISSUER MOBILE_TEST_CLIENT_ID MOBILE_TEST_PROJECT_ID; do
    [ -z "${!key:-}" ] || printf '%s=%s\n' "$key" "${!key}"
  done >"$file"
  printf 'Settings  %s\n' "$file"
}
if [ "$settings_only" = true ]; then
  write_settings
  exit 0
fi

kind=APK extension=apk
if [ "$bundle" = true ]; then
  kind=Bundle extension=aab arch="armeabi-v7a,arm64-v8a,x86,x86_64"
  export ANDROID_STORE_BUNDLE=true
  export APP_VERSION_CODE="${APP_VERSION_CODE:-$((($(date +%s) - 1767225600) / 60))}"
  for key in ANDROID_UPLOAD_KEYSTORE ANDROID_UPLOAD_KEYSTORE_PASSWORD ANDROID_UPLOAD_KEY_ALIAS; do
    [ -n "${!key:-}" ] || die "$key is not set: the bundle for Google Play needs the upload key"
  done
  [ -f "$ANDROID_UPLOAD_KEYSTORE" ] || die "no file $ANDROID_UPLOAD_KEYSTORE (ANDROID_UPLOAD_KEYSTORE)"
fi
out="${out:-$MOBILE/build/laganda-$api.$extension}"

printf 'Variant   %s (%s)\nAPI       %s\nWeb       %s\nLogin     %s\nClient    %s\nProject   %s\nVersion   %s\n%-9s %s\n' \
  "$variant" "$arch" "$MOBILE_API_URL" "$MOBILE_WEB_URL" "$AUTH_ISSUER" "$client_id" "$project_id" \
  "${APP_VERSION_CODE:-1}" "$kind" "$out"
printf 'Test      %s\n' "${MOBILE_TEST_API_URL:-none}"
printf 'Updates   %s\n' "${EXPO_UPDATES_URL:-off}"
[ "$dry_run" = false ] || exit 0

# The server answers: a build for a server that is not there wastes ten minutes.
if [ "$check" = true ]; then
  curl -sS --fail --max-time 10 -o /dev/null "$MOBILE_API_URL/health/ready" ||
    die "$MOBILE_API_URL/health/ready does not answer"
  curl -sS --fail --max-time 10 -o /dev/null "$AUTH_ISSUER/.well-known/openid-configuration" ||
    die "$AUTH_ISSUER does not answer as an OpenID provider"
fi
command -v java >/dev/null || die "java is missing (Java 17 or later)"
[ -n "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ] || die "ANDROID_HOME is not set (the Android SDK)"

cd "$MOBILE"
pnpm exec expo prebuild --platform android --no-install --clean
cd android
if [ "$bundle" = true ]; then
  # Android lint of the libraries runs out of Metaspace with Expo's default.
  perl -pi -e 's/^org\.gradle\.jvmargs=.*/org.gradle.jvmargs=-Xmx5g -XX:MaxMetaspaceSize=2g/' gradle.properties
  ./gradlew bundleRelease -PreactNativeArchitectures="$arch" --no-daemon --console=plain
  built=app/build/outputs/bundle/release/app-release.aab
  "$MOBILE/scripts/check-store-bundle.sh" "$built" app/build/intermediates
else
  ./gradlew assembleRelease -PreactNativeArchitectures="$arch" --no-daemon --console=plain
  built=app/build/outputs/apk/release/app-release.apk
fi
mkdir -p "$(dirname "$out")"
cp "$built" "$out"
printf '\n%s\n' "$out"
if [ -n "${EXPO_UPDATES_URL:-}" ]; then
  write_settings
  printf 'When you give out this build: scripts/publish-app-update.sh released %s android\n' "$variant"
fi
