#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Turns the weekly security updates (scripts/refresh.sh) on and off
# (docs/operations/production.md, "Automatic security updates").
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/auto-updates.sh <command>

  sudo scripts/auto-updates.sh on [--ping-url URL]
                 every Wednesday 04:50 UTC, with app images at least two days
                 old; a test server (TEST_SERVER=true) every Monday 08:20 UTC,
                 with the newest.
                 URL: an outside service that expects a call every week and
                 warns when it gets none or a failure (healthchecks.io's
                 protocol: URL/start, URL/<exit status>).
  sudo scripts/auto-updates.sh off
  scripts/auto-updates.sh status
  scripts/auto-updates.sh hold | release
                 skip the updates until released (a problem on the test server)
  scripts/auto-updates.sh run [refresh.sh options]
                 what the timer runs: refresh.sh, reported to URL
EOF
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
units=/etc/systemd/system
ping_file="$ROOT/.local/updates-ping-url"
hold_file="$ROOT/.local/hold-updates"

# Only the outcome leaves the machine: no log, no names.
ping() {
  local url
  [ -s "$ping_file" ] || return 0
  url="$(cat "$ping_file")"
  curl -fsS --max-time 15 --retry 3 --output /dev/null "${url%/}/$1" ||
    warn "could not report to the outside service"
}

command="${1:-}"
[ "$#" -eq 0 ] || shift
case "$command" in
  on)
    ping_url=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --ping-url) ping_url="$2" && shift ;;
        *) usage >&2 && die "unknown option $1" ;;
      esac
      shift
    done
    [ "$(id -u)" = 0 ] || die "run it with sudo"
    [ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist: install first (scripts/install.sh)"
    [ -z "$ping_url" ] || [[ "$ping_url" =~ ^https://[^[:space:]]+$ ]] || die "--ping-url takes an https address"
    command -v cosign >/dev/null ||
      die "cosign is not installed: docs/operations/production.md, \"Securing the server\""
    owner="$(stat --format %U "$ENV_FILE")"
    [ "$owner" = root ] || grep -qw docker <<<"$(id -nG "$owner")" || die "$owner may not use Docker (group docker)"
    when="Wed *-*-* 04:50:00 UTC" min_age=2
    if [ "$(env_get TEST_SERVER)" = true ]; then when="Mon *-*-* 08:20:00 UTC" min_age=0; fi
    install -d -o "$owner" "$ROOT/.local"
    if [ -n "$ping_url" ]; then
      (umask 077 && printf '%s\n' "$ping_url" >"$ping_file")
      chown "$owner" "$ping_file"
    fi
    for unit in laganda-refresh.service laganda-refresh.timer; do
      sed -e "s|@USER@|$owner|g" -e "s|@ROOT@|$ROOT|g" -e "s|@MIN_AGE@|$min_age|g" -e "s|@WHEN@|$when|g" \
        "$ROOT/infra/systemd/$unit" >"$units/$unit"
    done
    systemctl daemon-reload
    systemctl enable --now laganda-refresh.timer
    say "On: $when"
    [ -s "$ping_file" ] ||
      warn "nobody is told when an update fails or the updates stop: give a --ping-url"
    ;;
  off)
    [ "$(id -u)" = 0 ] || die "run it with sudo"
    systemctl disable --now laganda-refresh.timer
    say "Off. Update by hand: scripts/refresh.sh"
    ;;
  status)
    [ ! -e "$hold_file" ] || say "On hold (scripts/auto-updates.sh release)"
    systemctl list-timers --all laganda-refresh.timer --no-pager || true
    grep -P '\trefresh\t' "$DEPLOY_LOG" 2>/dev/null | tail -n 5 || true
    ;;
  hold)
    mkdir -p "$ROOT/.local"
    touch "$hold_file"
    say "On hold"
    ;;
  release)
    rm -f "$hold_file"
    say "Released: the next update runs as planned"
    ;;
  run)
    ping start
    code=0
    bash "$here/refresh.sh" "$@" || code=$?
    ping "$code"
    exit "$code"
    ;;
  -h | --help) usage ;;
  *)
    usage >&2
    exit 1
    ;;
esac
