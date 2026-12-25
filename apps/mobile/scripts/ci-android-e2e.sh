#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Runs inside the CI emulator step (.github/workflows/ci.yml, job "mobile"):
# prepares the emulator for the local services, installs the development
# build and runs the Maestro flows and the cold-start measurement.
# Expects: a booted emulator, the services and the API running, the APK at
# $APK, Maestro on PATH, ZITADEL_PAT for the Zitadel login flow.
set -euo pipefail
cd "$(dirname "$0")/.."

app_id="eu.laganda.app.dev"
scheme="laganda-dev"
out="${MAESTRO_OUT:-/tmp/maestro}"
mkdir -p "$out"
# Node's fetch (the e2e user script) trusts Caddy's CA.
export NODE_EXTRA_CA_CERTS="$PWD/../../.local/caddy-root.crt"

# Caddy's CA in the emulator's user store, port 443 forwarded to Caddy.
pnpm --dir ../.. dev:trust-ca --android
adb install -r "$APK"
adb logcat -c || true

# On failure: what the screen shows and the app's log, in the job log (the
# Maestro screenshots are in the uploaded report).
diagnose() {
  echo "::group::Screen texts after the failed flow"
  # Texts and IDs first: the on-screen keyboard's one-letter labels would
  # otherwise push them out of the list.
  maestro hierarchy 2>/dev/null >"$out/hierarchy.json" || true
  grep -oE '"(text|hintText)" *: *"[^"]{2,}"' "$out/hierarchy.json" | sort -u | head -80 || true
  grep -oE '"accessibilityText" *: *"[^"]{2,}"' "$out/hierarchy.json" | sort -u | head -40 || true
  grep -oE '"resource-id" *: *"[^"]+"' "$out/hierarchy.json" |
    grep -vE 'inputmethod|systemui|android:id/' | sort -u | head -40 || true
  echo "::endgroup::"
  echo "::group::Steps of the failed flow"
  # Each command with its status, from Maestro's debug output (typed text
  # left out: it can be the e2e user's password).
  find "$out/$1" -type f -name '*.json' | head -20 || true
  find "$out/$1" -type f -name 'commands*.json' -print0 2>/dev/null |
    xargs -0 -r jq -r '.[] | "\(.metadata.status // "?") \(.command | if has("inputTextCommand") then "inputText" else (tostring | .[0:160]) end)"' |
    tail -60 || true
  echo "::endgroup::"
  echo "::group::logcat (React Native, crashes)"
  adb logcat -d -v time >"$out/logcat.txt" || true
  grep -E "ReactNativeJS|ReactNative|AndroidRuntime|FATAL|Laganda|Nitro|MMKV|SecureStore" "$out/logcat.txt" | tail -200 || true
  # Crashes in native code, and what the system did with the app's windows and processes.
  grep -E "[FE]/(libc|DEBUG) |ANR in|(ActivityManager|ActivityTaskManager|WindowManager).*eu\.laganda" "$out/logcat.txt" | tail -80 || true
  echo "::endgroup::"
}

flows() {
  mkdir -p "$out/$1"
  if ! maestro test --format junit --output "$out/$1.xml" --debug-output "$out/$1" \
    -e APP_ID="$app_id" -e APP_SCHEME="$scheme" "${@:2}"; then
    diagnose "$1"
    return 1
  fi
}

flows personas maestro/01-login-and-switch-club.yaml maestro/02-protected-identity.yaml \
  maestro/03-language.yaml maestro/07-my-schedule.yaml maestro/04-viewing-as.yaml

# The app is logged in (Anna) with a filled cache: measure cold starts.
scripts/measure-cold-start.sh "$app_id" 5 2000 | tee "$out/cold-start.txt"

flows offline maestro/05-offline-and-logout.yaml

# Answers and attendance through the offline outbox (P1.5).
flows responses maestro/08-answer.yaml maestro/09-offline-attendance.yaml

# Seats in a car from My schedule (P2.7c).
flows carpools maestro/15-carpool-rides.yaml

# A call-up taken back, with its reason (P2.10).
flows callups maestro/20-revoked-callup.yaml

# Clothing sizes: confirming a child's in one tap (P2.11).
flows sizes maestro/21-sizes.yaml

# Changing one's own name.
flows own-name maestro/46-own-name.yaml

# Dietary needs: one's own saved with the consent (P3.4).
flows dietary maestro/27-dietary.yaml

# Leaders' and members' everyday actions (P2.7g): a new match, an
# announcement, a car in one tap, the chats tab.
flows everyday maestro/16-new-activity.yaml maestro/17-announcement.yaml \
  maestro/18-carpool-quick.yaml maestro/19-chats-tab.yaml

# The inbox and notification settings (P1.7).
flows notifications maestro/10-notifications.yaml

# A compact app (P3.1): a swipe answers, a section folds, both densities
# (screenshots in the report).
flows compact --test-output-dir "$out/compact-screens" maestro/22-compact.yaml

# Administration in the app (P3.2): roles with step-up.
flows admin maestro/23-admin-roles.yaml maestro/24-joining.yaml maestro/25-group-admin.yaml

# Profile pictures (P3.3): one's picture from the photos, shown in the roster.
flows pictures maestro/26-profile-picture.yaml

# Consents (P1.8a) and account deletion (P1.8b).
flows privacy maestro/11-consents.yaml maestro/12-account-deletion.yaml

# Payments (P3.6): Erik pays Maja's cup fee with the fake provider; member
# fees (P3.7): Anna pays Elsa's training fee from its invoice.
flows payments maestro/28-payments.yaml maestro/29-fees.yaml

# Automations (P3.18): Sara turns the welcome letter off and on, its run log.
flows automations maestro/30-automations.yaml

# Watches (P3.19): Mats reads the federations' news and marks an item read.
flows watches maestro/31-watches.yaml

# Team cash desks (P3.8): Sara records a cost with a receipt from the
# photos; Erik pays Maja's share of a contribution.
# One flow per run: with several files Maestro looks for a flow's addMedia
# file outside its folder ("receipt.jpg not found in workspace").
flows cash-desk maestro/32-cash-desk.yaml
flows cash-desk-contribution maestro/33-cash-desk-contribution.yaml

# The team's budget (P3.10): Sara follows it and fills in next year's.
flows budget maestro/42-budget.yaml
# Claims and buy-outs (P3.9): Erik claims a purchase with a receipt from the
# photos, buys out one of Maja's shifts and pays; Sara cancels one share of
# a new contribution. The first alone, for its addMedia file.
flows expense-claim maestro/43-expense-claim.yaml
flows buy-outs maestro/44-duty-buyout.yaml maestro/45-cancel-contribution-share.yaml

# Sections and collections (P3.20): Erik opens SVK's section from the group
# list, its groups and channel; its roster stays hidden from him.
flows sections maestro/34-section.yaml

# Match documentation (P3.22): Ahmed documents a match without coverage,
# also over a restart; everything is sent afterwards.
flows match maestro/35-match.yaml

# Match notes (P3.22 part B): one written without coverage is sent later; the
# timeline and the season's playing time.
flows match-notes maestro/36-match-notes.yaml

# The Custom Tab is Chrome, which shows its first-run screens on a fresh
# emulator. Skip them (Chrome reads this file on emulator images); the flow
# also dismisses them in case it does not.
adb shell 'echo "_ --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line' || true
adb shell am set-debug-app --persistent com.android.chrome || true

password="Maestro-$(date +%s)aA1"
email="$(node scripts/create-e2e-user.mts "$password")"
flows zitadel -e EMAIL="$email" -e PASSWORD="$password" maestro/06-zitadel-login.yaml
