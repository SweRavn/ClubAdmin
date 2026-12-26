#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Updates of the mobile app over the air (P3.17, docs/operations/production.md,
# "Updating the mobile app"): makes, signs and publishes one, serves it to
# everyone, takes it back. Signing happens here, on the publisher's machine or
# in CI; the installation gets signed files and never the key.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/publish-app-update.sh <command> [options]

  preview [message]        build this checkout's app code, sign it and serve it to
                           the preview apps; it waits for "promote production"
  production [message]     the same straight to everyone (an emergency)
  promote <channel>        serve the newest update that waits for the channel: the
                           files that were tested, not a new build
  rollback <channel>       take back what the channel serves now: the update before
                           it is served again, or the bundle the app was built with
  list                     the latest updates and what is served
  released <channel> <android|ios>
                           note that this checkout's app was given out as a build

Options:
  --critical               apps use it the next time they come to the foreground,
                           when nothing is unsaved (also with rollback)
  --embedded               with rollback: straight back to the app's own bundle
  --needs-server vX.Y.Z    it is not served until the server runs this version
  --server USER@HOST:DIR   the installation, over SSH (or APP_UPDATES_SERVER)
  --settings DIR           what the apps were built with, <channel>.env (default
                           .local/app-updates, written by build-for-server.sh)
  -h, --help               this text

Environment:
  APP_UPDATES_KEY_FILE       the private signing key (publishing and rollback)
  APP_UPDATES_KEY_PASSPHRASE its passphrase, if it has one
  APP_UPDATES_SSH_OPTIONS    more options for ssh
Without a server the commands go to the installation in this directory (.env),
or with APP_UPDATES_DIRECT=true to the database and storage in the environment
(DATABASE_OWNER_URL, S3_*).
EOF
}

# shellcheck source=lib/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
CHECKOUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# --- On the installation: one command from another machine ---------------------------
# As a forced command (production.md) an SSH key can do this and nothing else:
#   command="/opt/laganda/scripts/publish-app-update.sh --from-ssh",restrict ssh-ed25519 …
installation() {
  local version
  version="$(env_get LAGANDA_VERSION)"
  [ -n "$version" ] || die "no installation in $ROOT"
  [ -n "$(env_get UPDATES_DOMAIN)" ] || die "app updates are not turned on here (scripts/install.sh --updates)"
  tools "$version" -- app-updates "$@"
}
if [ "${1:-}" = --from-ssh ]; then
  shift
  request="$*"
  [ -z "${SSH_ORIGINAL_COMMAND:-}" ] || request="${SSH_ORIGINAL_COMMAND##*--from-ssh }"
  channels='(preview|production)'
  uuid='[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}'
  allowed="^(state|publish|rollback|list|waiting|rollback-plan $channels|promote $channels( $uuid)?|released $channels (android|ios) [A-Za-z0-9._+-]{1,128} [0-9a-f]{40})\$"
  [[ "$request" =~ $allowed ]] || die "not an app update command"
  read -ra words <<<"$request"
  installation "${words[@]}"
  exit
fi

# --- Options ---------------------------------------------------------------------------
command="" critical=false embedded=false needs_server="" server="${APP_UPDATES_SERVER:-}"
settings="${APP_UPDATES_SETTINGS:-$CHECKOUT/.local/app-updates}"
arguments=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --critical) critical=true ;;
    --embedded) embedded=true ;;
    --needs-server) needs_server="${2:?}" && shift ;;
    --server) server="${2:?}" && shift ;;
    --settings) settings="${2:?}" && shift ;;
    -h | --help) usage && exit 0 ;;
    -*) usage >&2 && die "unknown option $1" ;;
    *) if [ -z "$command" ]; then command="$1"; else arguments+=("$1"); fi ;;
  esac
  shift
done

is_channel() { [ "$1" = preview ] || [ "$1" = production ]; }
channel_argument() {
  is_channel "${arguments[0]:-}" || die "$command which channel: preview or production?"
}

# Runs a command of `laganda-tools app-updates` on the installation.
remote() {
  local host dir
  if [ -n "$server" ]; then
    [[ "$server" =~ ^([A-Za-z0-9._@-]+):(/[A-Za-z0-9._/-]+)$ ]] || die "--server: user@host:/directory"
    host="${BASH_REMATCH[1]}" dir="${BASH_REMATCH[2]}"
    # shellcheck disable=SC2086 # APP_UPDATES_SSH_OPTIONS is a list of options
    ssh -o BatchMode=yes ${APP_UPDATES_SSH_OPTIONS:-} "$host" \
      "bash $dir/scripts/publish-app-update.sh --from-ssh $*"
  elif [ "${APP_UPDATES_DIRECT:-}" = true ]; then
    ops "$@"
  else
    [ -f "$ENV_FILE" ] || die "which installation? --server user@host:/directory"
    installation "$@"
  fi
}
ops() { node "$CHECKOUT/packages/ops/src/cli.ts" app-updates "$@"; }

# --- What a channel's app was built with --------------------------------------------------
# Only these are read (app.config.ts); the file is never run.
BUILD_SETTINGS=(MOBILE_API_URL MOBILE_WEB_URL AUTH_ISSUER AUTH_MOBILE_CLIENT_ID AUTH_PROJECT_ID
  AUTH_AUDIENCE PRODUCT_NAME APP_ID APP_SCHEME EXPO_PROJECT_ID EXPO_OWNER GOOGLE_SERVICES_FILE
  MOBILE_IOS_APP_ID SOURCE_URL EXPO_UPDATES_URL EXPO_UPDATES_CERTIFICATE E2E_LOCAL_CA
  MOBILE_TEST_API_URL MOBILE_TEST_AUTH_ISSUER MOBILE_TEST_CLIENT_ID MOBILE_TEST_PROJECT_ID)
load_settings() {
  local channel="$1" key value
  unset "${BUILD_SETTINGS[@]}" APP_VERSION_CODE ANDROID_STORE_BUNDLE DEV_AUTH
  while IFS='=' read -r key value; do
    [[ " ${BUILD_SETTINGS[*]} " = *" $key "* ]] || continue
    [ -z "$value" ] || export "$key=$value"
  done <"$settings/$channel.env"
  export APP_VARIANT="$channel"
  [ -n "${EXPO_UPDATES_URL:-}" ] || die "$settings/$channel.env has no EXPO_UPDATES_URL: the app is built without updates"
  [ -f "${EXPO_UPDATES_CERTIFICATE:-}" ] || die "no file ${EXPO_UPDATES_CERTIFICATE:-} (EXPO_UPDATES_CERTIFICATE in $settings/$channel.env)"
}
expo_tool() {
  (cd "$CHECKOUT/apps/mobile" && EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 CI=1 pnpm exec "$@")
}
runtime_version() { expo_tool expo-updates runtimeversion:resolve --platform "$1"; }

need_node() {
  command -v node >/dev/null && command -v pnpm >/dev/null || die "Node.js and pnpm are needed (docs/development.md)"
  [ -d "$CHECKOUT/apps/mobile/node_modules" ] || die "run pnpm install first"
}
need_key() {
  [ -f "${APP_UPDATES_KEY_FILE:-}" ] || die "APP_UPDATES_KEY_FILE is not the signing key's file"
}
need_clean() {
  local changes
  changes="$(git -C "$CHECKOUT" status --porcelain)"
  [ -z "$changes" ] || {
    printf '%s\n' "$changes" >&2
    die "the checkout has local changes: an update is always a commit"
  }
}

work=""
# shellcheck disable=SC2329 # called by the trap
clean_up() { [ -z "$work" ] || rm -rf "$work"; }
trap clean_up EXIT
work_directory() { work="$(mktemp -d)"; }

# --- Commands --------------------------------------------------------------------------
publish() {
  local channel="$1" message="${2:-}" commit c platform channels=() options=()
  need_node && need_key && need_clean
  [ -f "$settings/$channel.env" ] ||
    die "no $settings/$channel.env: build the app with build-for-server.sh first, or --settings"
  commit="$(git -C "$CHECKOUT" rev-parse HEAD)"
  message="${message:-$(git -C "$CHECKOUT" log -1 --format=%s)}"
  work_directory

  say "What is published now"
  remote state </dev/null >"$work/state.json"

  # A preview is signed for production too, to be promoted as it is.
  channels=("$channel")
  if [ "$channel" = preview ]; then
    if [ -f "$settings/production.env" ]; then
      channels+=(production)
    else
      warn "no $settings/production.env: this update cannot be promoted to production"
    fi
  fi
  for c in "${channels[@]}"; do
    say "The $c app's native code"
    mkdir -p "$work/$c"
    (
      load_settings "$c"
      cp "$EXPO_UPDATES_CERTIFICATE" "$work/$c/certificate.pem"
      expo_tool expo config --type public --json >"$work/$c/config.json"
      for platform in android ios; do
        runtime_version "$platform" >"$work/$c/runtime-$platform.json"
      done
    )
  done

  say "Building the bundles (${commit:0:12})"
  (
    load_settings "$channel"
    # One bundle for both channels: what differs is in the manifests.
    APP_VARIANT=production EXPO_PUBLIC_APP_VARIANT=production \
      expo_tool expo export --platform android --platform ios --output-dir "$work/export"
  ) >"$work/export.log" 2>&1 || {
    cat "$work/export.log" >&2
    die "expo export failed"
  }
  # Not what was in the working tree meanwhile.
  need_clean

  say "Signing"
  [ "$critical" = false ] || options+=(--critical)
  [ -z "$needs_server" ] || options+=(--needs-server "$needs_server")
  ops pack --work "$work" --channel "$channel" --commit "$commit" \
    --message "${message:0:500}" --out "$work/update.gz" "${options[@]}"

  say "Publishing to $channel"
  remote publish <"$work/update.gz"
}

rollback() {
  local channel="$1" options=()
  need_node && need_key
  [ -f "$settings/$channel.env" ] || die "no $settings/$channel.env (--settings)"
  work_directory
  remote rollback-plan "$channel" </dev/null >"$work/plan.json"
  [ "$critical" = false ] || options+=(--critical)
  [ "$embedded" = false ] || options+=(--embedded)
  (
    load_settings "$channel"
    ops sign-rollback --plan "$work/plan.json" --certificate "$EXPO_UPDATES_CERTIFICATE" \
      --out "$work/rollback.json" "${options[@]}"
  )
  remote rollback <"$work/rollback.json"
}

released() {
  local channel="$1" platform="$2" version
  need_node
  [ -f "$settings/$channel.env" ] || die "no $settings/$channel.env (--settings)"
  version="$(load_settings "$channel" && runtime_version "$platform" |
    node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(0, "utf8")).runtimeVersion)')"
  say "The $channel app for $platform: runtime version $version"
  remote released "$channel" "$platform" "$version" "$(git -C "$CHECKOUT" rev-parse HEAD)" </dev/null
}

[ -z "$needs_server" ] || [[ "$needs_server" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "--needs-server: a release tag, vX.Y.Z"
case "$command" in
  preview | production) publish "$command" "${arguments[*]}" ;;
  promote)
    channel_argument
    remote promote "${arguments[0]}" ${arguments[1]:+"${arguments[1]}"} </dev/null
    ;;
  rollback) channel_argument && rollback "${arguments[0]}" ;;
  list) remote list </dev/null ;;
  released)
    channel_argument
    case "${arguments[1]:-}" in android | ios) ;; *) die "released for android or ios?" ;; esac
    released "${arguments[0]}" "${arguments[1]}"
    ;;
  *) usage >&2 && exit 2 ;;
esac
