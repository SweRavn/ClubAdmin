#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Smoke test of an installation through its public hosts (P3.16): the web
# app, the API's readiness and version, Zitadel's issuer, the object
# storage's host, and the apps' container health. Run after install.sh or
# deploy.sh; CI's compatibility job runs it on the production stack
# (`pnpm dev:smoke` is the same check for the development services).
#   scripts/smoke.sh [expected version]
set -euo pipefail

# shellcheck source=lib/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
[ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist"

expected="${1:-$(env_get LAGANDA_VERSION)}"
failures=0
check() {
  local name="$1"
  shift
  if detail="$("$@" 2>&1)"; then
    printf '  ok    %s%s\n' "$name" "${detail:+: $detail}"
  else
    printf '  FAIL  %s: %s\n' "$name" "$detail"
    failures=$((failures + 1))
  fi
}

web_login() { grep -q '<html' <<<"$(public_get "$(env_get APP_DOMAIN)" /login)" && echo "HTTP 200"; }
api_ready() { public_get "$(env_get API_DOMAIN)" /health/ready >/dev/null && echo "HTTP 200"; }
api_version() {
  local body
  body="$(public_get "$(env_get API_DOMAIN)" /api/v1/meta/version)"
  grep -q "\"version\":\"$expected\"" <<<"$body" || {
    echo "expected $expected, got $body"
    return 1
  }
  echo "$body"
}
issuer() {
  local body
  body="$(public_get "$(env_get AUTH_DOMAIN)" /.well-known/openid-configuration)"
  grep -q "\"issuer\":\"$(env_get AUTH_ISSUER)\"" <<<"$body" || {
    echo "the issuer is not $(env_get AUTH_ISSUER)"
    return 1
  }
  env_get AUTH_ISSUER
}
# What must not be open to the public (Caddyfile.prod, infra/zitadel).
zitadel_closed() {
  local host path status
  host="$(env_get AUTH_DOMAIN)"
  for path in /saml/v2/metadata /scim/v2/x/Users /idps/callback /debug/healthz; do
    status="$(public_curl "$host" "$path" -o /dev/null -w '%{http_code}' || true)"
    [ "$status" = 404 ] || {
      echo "$path answers HTTP ${status:-none}"
      return 1
    }
  done
  if grep -q 'name="orgname"' <<<"$(public_curl "$host" /ui/login/register/org)"; then
    echo "anyone can register an organisation"
    return 1
  fi
  echo "unused parts and registration of organisations"
}
# Garage answers anonymous requests with an S3 error (403), which shows
# that Caddy reaches it.
object_storage() {
  local status
  status="$(public_curl "$(env_get S3_DOMAIN)" / -o /dev/null -w '%{http_code}' || true)"
  [ "${status:0:1}" = 4 ] || {
    echo "HTTP ${status:-none}"
    return 1
  }
  echo "HTTP $status from Garage"
}
# The update check of an app that no update is made for (P3.17).
update_server() {
  local status
  status="$(public_curl "$(env_get UPDATES_DOMAIN)" /manifest -o /dev/null -w '%{http_code}' \
    -H 'expo-protocol-version: 1' -H 'expo-platform: android' -H 'expo-channel-name: production' \
    -H 'expo-runtime-version: smoke-test' || true)"
  [ "$status" = 204 ] || {
    echo "HTTP ${status:-none}"
    return 1
  }
  echo "HTTP 204 (no update)"
}
containers() {
  local service state bad=""
  for service in "${APPS[@]}"; do
    state="$(docker inspect --format '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{end}}' \
      "$(compose ps --quiet "$service")" 2>/dev/null || echo missing)"
    case "$state" in running/healthy | running/) ;; *) bad+=" $service=$state" ;; esac
  done
  [ -z "$bad" ] || {
    echo "$bad"
    return 1
  }
  echo "${APPS[*]} healthy"
}

echo "Smoke test of $(env_get PUBLIC_WEB_URL) ($expected)"
check "web app: /login" web_login
check "API: /health/ready" api_ready
check "API: running version" api_version
check "Zitadel: OpenID configuration" issuer
check "Zitadel: closed to the public" zitadel_closed
check "object storage host" object_storage
[ -z "$(env_get UPDATES_DOMAIN)" ] || check "app updates" update_server
check "containers" containers
[ "$failures" -eq 0 ] || die "$failures check(s) failed"
