#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The Android app for one server (P3.16): a preview build (no persona
# picker, no development code) that talks to the server's API and logs in
# through its Zitadel, for testers to install on their phones.
#
#   apps/mobile/scripts/build-for-server.sh --env /path/to/server/.env
#   apps/mobile/scripts/build-for-server.sh --domain klubb.example.se \
#     --client-id 2951…@clubadmin --project-id 2951…
#
# --env reads the server's settings from its .env (scripts/install.sh writes
# them: APP_DOMAIN, API_DOMAIN, AUTH_DOMAIN, AUTH_MOBILE_CLIENT_ID,
# AUTH_PROJECT_ID, and PRODUCT_NAME, APP_ID and APP_SCHEME for an app of its
# own, ADR 0071); only those keys are read, never its secrets. The server
# needs a certificate phones trust (a public domain, not --tls internal).
# Needs Java 17+ and the Android SDK (docs/development.md, "Mobile app").
# Prints the APK's path; install it with `adb install` or send it to the phone.
set -euo pipefail

MOBILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

env_file="" domain="" app="" api="" auth="" client_id="" project_id=""
variant=preview arch="arm64-v8a" out="" dry_run=false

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
  --out FILE         where the APK goes (default apps/mobile/build/clubadmin-<api host>.apk)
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
out="${out:-$MOBILE/build/clubadmin-$api.apk}"

printf 'Variant   %s (%s)\nAPI       %s\nWeb       %s\nLogin     %s\nClient    %s\nProject   %s\nAPK       %s\n' \
  "$variant" "$arch" "$MOBILE_API_URL" "$MOBILE_WEB_URL" "$AUTH_ISSUER" "$client_id" "$project_id" "$out"
[ "$dry_run" = false ] || exit 0

# The server answers: a build for a server that is not there wastes ten minutes.
curl -sS --fail --max-time 10 -o /dev/null "$MOBILE_API_URL/health/ready" ||
  die "$MOBILE_API_URL/health/ready does not answer"
curl -sS --fail --max-time 10 -o /dev/null "$AUTH_ISSUER/.well-known/openid-configuration" ||
  die "$AUTH_ISSUER does not answer as an OpenID provider"
command -v java >/dev/null || die "java is missing (Java 17 or later)"
[ -n "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ] || die "ANDROID_HOME is not set (the Android SDK)"

cd "$MOBILE"
pnpm exec expo prebuild --platform android --no-install --clean
cd android
./gradlew assembleRelease -PreactNativeArchitectures="$arch" --no-daemon --console=plain
mkdir -p "$(dirname "$out")"
cp app/build/outputs/apk/release/app-release.apk "$out"
printf '\n%s\n' "$out"
