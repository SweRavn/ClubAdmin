#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Test of app updates on a test installation (P3.17; CI, .github/workflows/
# production.yml): publishes one with a throwaway key, reads it through Caddy
# as the app does, promotes it, and takes it back. Needs Node.js and
# `pnpm install` in this checkout, and scripts/install.sh --updates.
#   scripts/test-app-updates.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
[ "$(env_get DEMO_INSTALL)" = true ] || die "only on a --demo installation"
host="$(env_get UPDATES_DOMAIN)"
[ -n "$host" ] || die "app updates are not turned on (scripts/install.sh --updates)"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/settings"
(cd "$here/../apps/mobile" && EXPO_NO_TELEMETRY=1 pnpm exec expo-updates codesigning:generate \
  --key-output-directory "$work/private" --certificate-output-directory "$work/public" \
  --certificate-validity-duration-years 1 --certificate-common-name "CI")
for channel in preview production; do
  cat >"$work/settings/$channel.env" <<EOF
MOBILE_API_URL=https://$(env_get API_DOMAIN)
AUTH_ISSUER=$(env_get AUTH_ISSUER)
EXPO_UPDATES_URL=https://$host$(public_port_suffix)/manifest
EXPO_UPDATES_CERTIFICATE=$work/public/certificate.pem
EOF
done
publisher() {
  APP_UPDATES_KEY_FILE="$work/private/private-key.pem" \
    bash "$here/publish-app-update.sh" "$@" --settings "$work/settings"
}

# What an installed app gets: none, embedded, or update <id> <files>.
check() {
  local channel="$1" version="$2"
  public_curl "$host" /manifest --dump-header "$work/headers" --output "$work/body" \
    -H 'expo-protocol-version: 1' -H 'expo-platform: android' \
    -H "expo-channel-name: $channel" -H "expo-runtime-version: $version"
  touch "$work/body"
  node "$here/../apps/updates/src/testing/check.ts" "$work/public/certificate.pem" android \
    "$channel" "$version" "$work/headers" "$work/body"
}
expect() {
  local wanted="$1" got
  got="$(check "$2" "$3")"
  [[ "$got" = "$wanted"* ]] || die "$2: expected $wanted, got $got"
  say "$2: ${got:0:60}"
}

say "Publishing to preview"
publisher preview "CI" | tee "$work/published"
runtime() { sed -nE "s/^[0-9a-f-]{36}  $1  android  runtime (.*)$/\1/p" "$work/published"; }
preview="$(runtime preview)" production="$(runtime production)"
[ -n "$preview" ] && [ -n "$production" ] || die "nothing was published for Android"
expect update preview "$preview"
expect none preview another-build
expect none production "$production"

say "Its files"
read -ra update <<<"$(check preview "$preview")"
[ "${#update[@]}" -gt 3 ] || die "the update has no files"
for file in "${update[@]:2}"; do
  [ "$(public_get "$host" "/assets/$file" | sha256sum | cut -d' ' -f1)" = "$file" ] ||
    die "/assets/$file is not what it says"
done

say "A changed manifest is refused by the app"
check preview "$preview" >/dev/null
sed -i 's/"runtimeVersion"/"runtimeversion"/' "$work/body"
if node "$here/../apps/updates/src/testing/check.ts" "$work/public/certificate.pem" android \
  preview "$preview" "$work/headers" "$work/body" >/dev/null 2>&1; then
  die "a changed manifest was accepted"
fi

say "Promoting it, and taking it back"
publisher promote production
expect update production "$production"
publisher rollback production
expect embedded production "$production"
expect update preview "$preview"
publisher list

say "The way in for a publisher's SSH key takes app update commands only"
for request in "db:migrate" "state; id" "promote production x" "list
id"; do
  if SSH_ORIGINAL_COMMAND="$request" bash "$here/publish-app-update.sh" --from-ssh >/dev/null 2>&1; then
    die "it ran: $request"
  fi
done
SSH_ORIGINAL_COMMAND="bash $ROOT/scripts/publish-app-update.sh --from-ssh list" \
  bash "$here/publish-app-update.sh" --from-ssh | grep "served" >/dev/null || die "it does not run list"
say "App updates work"
