#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The security fixes of the week for the version that runs (docs/operations/
# production.md, "Automatic security updates"). Never another version, no
# migration, no change of the checkout: the same images with newer packages of
# their distributions. One service at a time, with a check after each; one
# that fails goes back to the image it had, and the run stops.
#   scripts/auto-updates.sh runs it every week (systemd).
# Exit status:
#   0   up to date, or updated and healthy
#   1   healthy, but not everything could be updated (see the message)
#   10  a service failed with its new image and runs its old one again; healthy
#   20  the installation is not healthy: look at it now
#   75  another install, deploy or refresh is running, or updates are on hold
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/refresh.sh [options]

  --min-age DAYS  take the apps' rebuilt images only when they are this old
                  (default 0; production waits for the test server)
  --wait SECONDS  wait for another run or a backup to end (default 900)
  -h, --help      this text

Does nothing while the file .local/hold-updates exists.
EOF
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"

min_age=0 patience=900
while [ "$#" -gt 0 ]; do
  case "$1" in
    --min-age) min_age="$2" && shift ;;
    --wait) patience="$2" && shift ;;
    -h | --help) usage && exit 0 ;;
    *) usage >&2 && die "unknown option $1" ;;
  esac
  shift
done
[[ "$min_age" =~ ^[0-9]+$ && "$patience" =~ ^[0-9]+$ ]] || die "--min-age and --wait take a number"
[ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist: install first (scripts/install.sh)"
cd "$ROOT"
version="$(env_get LAGANDA_VERSION)"
[ -n "$version" ] || die "LAGANDA_VERSION is not set in .env: install first"

finish() {
  local code="$1" result="$2" detail="$3"
  record refresh "$version" "$version" "$(git rev-parse HEAD)" "$result" "$detail"
  say "$detail"
  exit "$code"
}
# Everything the smoke test looks at, for up to a minute.
healthy() {
  local deadline=$((SECONDS + 60))
  until bash "$here/smoke.sh" "$version" >"$ROOT/.local/smoke.log" 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || {
      cat "$ROOT/.local/smoke.log" >&2
      return 1
    }
    sleep 5
  done
}

# --- 1. May it run? ---------------------------------------------------------------------
if [ -e "$ROOT/.local/hold-updates" ]; then
  warn "updates are on hold (.local/hold-updates)"
  exit 75
fi
take_lock "$patience" || {
  warn "another install, deploy or refresh is running (.local/deploy.lock)"
  exit 75
}
[ -z "$(git status --porcelain --untracked-files=no)" ] ||
  finish 1 failed "nothing changed: the checkout has local changes"
[ "$(commit_of_version "$version" || true)" = "$(git rev-parse HEAD)" ] ||
  finish 1 failed "nothing changed: the checkout is not $version (an interrupted deploy?)"
free_kb="$(df --output=avail -k "$(docker info --format '{{.DockerRootDir}}')" | tail -n 1)"
[ "$free_kb" -gt $((8 * 1024 * 1024)) ] || finish 1 failed "nothing changed: less than 8 GB free disk"
settle_images
healthy || finish 20 failed "nothing changed: the installation was not healthy before the update"

# --- 2. The new images (nothing starts again yet) ------------------------------------------
mapfile -t built < <(built_services)
kept=()
for service in "${built[@]}" "${APPS[@]}"; do kept+=("$(service_image "$service")"); done
kept+=("$(image_ref tools "$version")")
keep_images "${kept[@]}"

replacing=false # True from the first service that may start again.
stale=false # The apps' images are old, and CI has made no newer ones.
current="" # The service that is being replaced.
declare -A waiting=()
for service in "${built[@]}" "${APPS[@]}"; do waiting[$service]=1; done
# The names of what has not been replaced lead back to what runs.
give_back() {
  local service image
  for service in "${!waiting[@]}"; do
    image="$(service_image "$service")"
    docker tag "$image-previous" "$image" 2>/dev/null || true
  done
}
# postgres and the backup sidecar share an image.
start() {
  local services=("$1")
  if [ "$1" = postgres ] && [ -n "$(running_image backup)" ]; then services+=(backup); fi
  compose up --detach --no-deps --wait --wait-timeout 300 "${services[@]}"
}
on_exit() {
  local code=$?
  trap '' INT TERM HUP
  if [ "$replacing" = false ]; then
    restore_images
  elif [ "${#waiting[@]}" -gt 0 ]; then
    give_back
    [ -z "$current" ] || start "$current" || true
  fi
  exit "$code"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

say "Building the services' images with today's security fixes"
LAGANDA_OS_UPDATES="$(date -u +%F)" build_service_images ||
  finish 1 failed "nothing changed: the services' images did not build"

# CI builds a release's images again every week, as vX.Y.Z-YYYYMMDD
# (images.yml). Other versions (main on a test machine) have none.
if [[ "$version" =~ ^v[0-9] ]]; then
  found=""
  for ((age = min_age; age < min_age + 21; age++)); do
    tag="$version-$(date -u --date "$age days ago" +%Y%m%d)"
    if remote_digest "$(image_ref tools "$tag")" >/dev/null; then
      found="$tag"
      break
    fi
  done
  if [ -n "$found" ]; then
    say "The apps' images: $found"
    # In a subshell: a signature that does not verify ends it.
    (pull_images "$found" "$version") ||
      finish 1 failed "nothing changed: the images $found could not be pulled or verified"
    for target in "${TARGETS[@]}"; do
      [ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
        "$(image_ref "$target" "$version")")" = "$(git rev-parse HEAD)" ] ||
        finish 1 failed "nothing changed: the image $target of $found is not built from $version"
    done
  elif [ "$(date --date "$(docker image inspect --format '{{.Created}}' "$(image_ref api "$version")")" +%s)" -lt \
    "$(date --date '28 days ago' +%s)" ]; then
    # GitHub turns off a repository's schedules after 60 quiet days.
    stale=true
  fi
fi

# --- 3. One service at a time ---------------------------------------------------------------
# The database last, when the rest is known to work.
replacing=true
updated=()
for service in grafana clamav caddy updates web worker api valkey postgres; do
  [ -n "${waiting[$service]:-}" ] || continue
  image="$(service_image "$service")"
  running="$(running_image "$service")"
  if [ -z "$running" ]; then
    warn "$service does not run: left alone"
    unset "waiting[$service]"
    continue
  fi
  if [ "$running" = "$(image_id "$image")" ]; then
    unset "waiting[$service]"
    continue
  fi
  if [ "$service" = postgres ] && ! wait_for_backup "$patience"; then
    finish 1 failed "PostgreSQL waits for next time: a backup is running (updated: ${updated[*]:-nothing})"
  fi
  say "$service: starting the new image"
  current="$service"
  if start "$service" && healthy; then
    updated+=("$service")
    unset "waiting[$service]"
    current=""
    continue
  fi
  warn "$service failed with its new image: going back"
  compose logs --no-color --tail 50 "$service" >&2 || true
  give_back
  if start "$service" && healthy; then
    current=""
    waiting=()
    finish 10 rolled_back "$service failed with its new image and runs its old one again (updated: ${updated[*]:-nothing})"
  fi
  current=""
  waiting=()
  finish 20 failed "$service failed with its new image, and the installation is not healthy with the old one either"
done
waiting=()

# --- 4. Clean up: only what has no name, and the build cache nobody used for two weeks ---------
docker image prune --force >/dev/null || true
docker builder prune --force --filter until=336h >/dev/null 2>&1 || true
[ "$stale" = false ] ||
  finish 1 failed "the apps have had no security fixes for four weeks: does the Images workflow run on GitHub? (updated: ${updated[*]:-nothing})"
finish 0 ok "up to date (updated: ${updated[*]:-nothing new})"
