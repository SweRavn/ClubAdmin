#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Runs inside the emulator step of .github/workflows/app-updates-e2e.yml: an
# update published to the preview app reaches it over the air, and a rollback
# takes it back (P3.17). Expects a booted emulator, the services, the API and
# the update server running, the preview build at $APK, its settings in
# $APP_UPDATES_SETTINGS, the signing key in $APP_UPDATES_KEY_FILE, and
# ZITADEL_PAT. Commits a changed text in the checkout: for CI only.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$(cd ../.. && pwd)"

[ "${CI:-}" = true ] || { echo "only in CI: it commits to the checkout" >&2; exit 1; }
app_id="eu.laganda.app.preview"
out="${MAESTRO_OUT:-/tmp/maestro}"
mkdir -p "$out"
export NODE_EXTRA_CA_CERTS="$root/.local/caddy-root.crt" APP_UPDATES_DIRECT=true
text="Update-$(date +%s)"

pnpm --dir "$root" dev:trust-ca --android
adb install -r "$APK"
adb logcat -c || true

flow() {
  local name="$1"
  shift
  if ! maestro test --format junit --output "$out/$name.xml" --debug-output "$out/$name" \
    -e APP_ID="$app_id" -e APP_SCHEME=laganda-preview "$@"; then
    adb logcat -d -v time >"$out/logcat-$name.txt" || true
    grep -E "ReactNativeJS|dev.expo.updates|expo-updates|AndroidRuntime|FATAL" "$out/logcat-$name.txt" | tail -100 || true
    return 1
  fi
}
restart() {
  adb shell am force-stop "$app_id"
  adb shell monkey -p "$app_id" -c android.intent.category.LAUNCHER 1 >/dev/null
}
# The app finds the change at one start and uses it at the next. The emulator is
# slow: a few more starts if the download was not done.
expect_after_restarts() {
  local name="$1" updated="$2" attempt
  for attempt in 1 2 3 4; do
    restart
    sleep 45
    restart
    if flow "$name-$attempt" -e TEXT="$text" -e UPDATE="${update: -8}" -e UPDATED="$updated" \
      maestro/41-app-update.yaml; then
      return 0
    fi
  done
  return 1
}
publisher() { bash "$root/scripts/publish-app-update.sh" "$@"; }

adb shell 'echo "_ --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line' || true
adb shell am set-debug-app --persistent com.android.chrome || true
password="Maestro-$(date +%s)aA1"
email="$(node scripts/create-e2e-user.mts "$password")"
flow login -e EMAIL="$email" -e PASSWORD="$password" maestro/06-zitadel-login.yaml

publisher released preview android
echo "Publishing an update with the text $text"
sed -i -E "/\"mobile\": \{/,/\"clubs\"/ s/(\"licences\": \").*\"/\1$text\"/" \
  "$root"/packages/i18n/messages/{sv,en,nb}.json
git -C "$root" -c user.name=CI -c user.email=ci@example.invalid commit --quiet --no-verify -am "test: a text for the update test"
publisher preview "$text" 2>&1 | tee "$out/published.txt"
# The build and the update must have come to the same runtime version.
if grep -q "no preview build for android" "$out/published.txt"; then
  echo "::error::the update is for other native code than the app that was built"
  exit 1
fi
update="$(sed -nE 's/^([0-9a-f-]{36})  preview  android .*/\1/p' "$out/published.txt")"
[ -n "$update" ]
expect_after_restarts updated true

publisher rollback preview
expect_after_restarts rolled-back false
echo "The update reached the app and was taken back."
