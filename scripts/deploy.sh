#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Updates this installation to another version (P3.16, docs/operations/
# production.md, "Updating"): fetch, images, backup, migrate once, switch
# when ready, fall back to the previous images when anything fails. Every
# run is recorded in deployments.log.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/deploy.sh <tag> | main [options]

  <tag>          a release tag (vX.Y.Z): what production deploys
  main           the newest commit of main: test machines only
  --commit SHA   with main: this commit instead of the newest (CI, bisecting)
  --no-backup    skip the backup before the migration (BACKUP_ENABLED=false
                 installations must say so explicitly)
  --build        build the images on this machine instead of pulling them
  --pull         only pull (fail if the registry does not have them)
  --remote NAME  the git remote to fetch from (default origin)
  -h, --help     this text

Refuses with local changes in the checkout, and refuses to skip a version
that docs/releases/required-stops.txt marks as a required stop.
EOF
}

# The script runs from a copy: checking out another version rewrites this
# file, and bash reads scripts while it runs them.
# LAGANDA_ROOT may name another checkout (CI installs the previous version
# there and deploys with the current scripts).
if [ -z "${LAGANDA_DEPLOY_COPY:-}" ]; then
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  copy="$(mktemp -d)"
  mkdir -p "$copy/lib"
  cp "$here/deploy.sh" "$copy/deploy.sh"
  cp "$here/lib/common.sh" "$copy/lib/common.sh"
  LAGANDA_DEPLOY_COPY="$copy" LAGANDA_ROOT="${LAGANDA_ROOT:-$(dirname "$here")}" \
    exec bash "$copy/deploy.sh" "$@"
fi
trap 'rm -rf "$LAGANDA_DEPLOY_COPY"' EXIT

# shellcheck source=lib/common.sh
. "$LAGANDA_DEPLOY_COPY/lib/common.sh"

target="" commit_arg="" backup=true mode=auto remote=origin
while [ "$#" -gt 0 ]; do
  case "$1" in
    --commit) commit_arg="$2" && shift ;;
    --no-backup) backup=false ;;
    --build) mode=build ;;
    --pull) mode=pull ;;
    --remote) remote="$2" && shift ;;
    -h | --help) usage && exit 0 ;;
    -*) usage >&2 && die "unknown option $1" ;;
    *)
      [ -z "$target" ] || die "one version at a time"
      target="$1"
      ;;
  esac
  shift
done
[ -n "$target" ] || {
  usage >&2
  exit 1
}
[ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist: install first (scripts/install.sh)"
[ -z "$commit_arg" ] || [ "$target" = main ] || die "--commit goes with main"
cd "$ROOT"

previous_version="$(env_get LAGANDA_VERSION)"
previous_commit="$(git rev-parse HEAD)"
[ -n "$previous_version" ] || die "LAGANDA_VERSION is not set in .env: install first"

fail() {
  record deploy "$previous_version" "${version:-$target}" "${commit:--}" failed "$1"
  die "$1"
}

# --- 1. The version ---------------------------------------------------------------------
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  fail "the checkout has local changes (git status): commit, stash or discard them first"
fi
say "Fetching $target from $remote"
if [ "$target" = main ]; then
  git fetch --quiet --tags "$remote" main || fail "git fetch failed"
  commit="$(git rev-parse --verify "${commit_arg:-$remote/main}^{commit}" 2>/dev/null)" ||
    fail "unknown commit ${commit_arg:-$remote/main}"
else
  [[ "$target" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]] ||
    fail "production deploys release tags (vX.Y.Z) only; a test machine may deploy main"
  git fetch --quiet --tags "$remote" || fail "git fetch failed"
  commit="$(git rev-parse --verify "refs/tags/$target^{commit}" 2>/dev/null)" ||
    fail "no tag $target"
fi
version="$(version_of_commit "$commit")"
[ "$target" = main ] || version="$target"

# Required stops (docs/releases/required-stops.txt in the new version): a
# release that must be deployed on its own, because a later one removes what
# it migrates away from (expand/contract).
if [ "$target" != main ] && [[ "$previous_version" =~ ^v[0-9] ]]; then
  stops="$(git show "$commit:docs/releases/required-stops.txt" 2>/dev/null |
    sed -e 's/#.*//' -e 's/[[:space:]]//g' | grep -E '^v[0-9]' || true)"
  for stop in $stops; do
    if [ "$stop" != "$previous_version" ] && [ "$stop" != "$version" ] &&
      [ "$(printf '%s\n%s\n' "$previous_version" "$stop" | sort -V | head -n 1)" = "$previous_version" ] &&
      [ "$(printf '%s\n%s\n' "$stop" "$version" | sort -V | head -n 1)" = "$stop" ]; then
      fail "$stop is a required stop between $previous_version and $version: deploy $stop first"
    fi
  done
fi

say "Deploying $version (${commit:0:12}) over $previous_version (${previous_commit:0:12})"
git checkout --quiet --detach "$commit" || fail "git checkout $commit failed"
back_to_previous() { git checkout --quiet --detach "$previous_commit" || true; }

# --- 2. Images (the old version keeps serving) --------------------------------------------
if ! (ensure_images "$version" "$mode"); then
  back_to_previous
  fail "the images of $version are not available"
fi

# The services' images too: a new version of PostgreSQL, Valkey, Garage, ClamAV
# or Caddy (security fixes) comes with the checkout's compose files, and
# PostgreSQL's and Caddy's images are built here with the distributions' fixes
# of the week. The ones in use are kept as <image>-previous.
mapfile -t services < <(compose ps --services --status running |
  grep -Ev '^(api|worker|web|tools|zitadel)$')
say "The services' images: ${services[*]}"
built_images=("$(compose config --images postgres | head -n 1)")
[ -n "$(env_get CADDY_IMAGE)" ] || built_images+=("$(compose config --images caddy | head -n 1)")
for image in "${built_images[@]}"; do
  docker tag "$image" "$image-previous" 2>/dev/null || true
done
previous_images() {
  local image
  for image in "${built_images[@]}"; do
    docker tag "$image-previous" "$image" 2>/dev/null || true
  done
}
if ! compose pull --quiet --ignore-buildable "${services[@]}" || ! build_service_images; then
  back_to_previous
  fail "the services' images are not available"
fi

# --- 3. Backup ---------------------------------------------------------------------------
if [ "$backup" = true ]; then
  [ "$(env_get BACKUP_ENABLED)" = true ] || {
    back_to_previous
    fail "backups are not configured (BACKUP_ENABLED): configure them, or deploy with --no-backup"
  }
  say "Backup before the migration (pnpm ops:backup diff)"
  if ! compose exec -T backup laganda-backup backup diff; then
    back_to_previous
    fail "the backup failed"
  fi
else
  warn "no backup before the migration (--no-backup)"
fi

# --- 3b. The services: only those whose image or settings changed start again ----------------
# A few seconds for PostgreSQL; Valkey holds the sessions in memory, so a new
# version of it logs people out of the web. Never a new major version of
# PostgreSQL this way: that needs a migration of its data directory.
say "Updating the services"
if ! compose up --detach --no-deps --wait --wait-timeout 300 "${services[@]}"; then
  back_to_previous
  previous_images
  compose up --detach --no-deps --wait --wait-timeout 300 "${services[@]}" || true
  fail "a service did not start with the image of $version; $previous_version keeps running (docker compose ps)"
fi
# From here on, going back also takes the services back (nothing happens when
# they did not change).
back_to_previous() {
  git checkout --quiet --detach "$previous_commit" || true
  previous_images
  compose up --detach --no-deps --wait --wait-timeout 300 "${services[@]}" ||
    warn "a service did not start again with the settings of $previous_version (docker compose ps)"
}

# --- 4. Migrate once, with the new version's migrations ----------------------------------
say "Migrating the database ($version)"
if ! tools "$version" -- db:migrate; then
  # Migrations are forward only and each file runs in its own transaction:
  # the old version keeps running on whatever was applied.
  back_to_previous
  fail "the migration failed; $previous_version keeps running (restore only for a damaging migration: pnpm ops:restore --time <before>)"
fi
tools "$version" -- db:status >/dev/null || {
  back_to_previous
  fail "migrations are still pending or changed after db:migrate"
}

# --- 4b. Caddy and Zitadel's configuration (infra/zitadel, idempotent) --------------------
# A version may change them (the login UI v2, the breached-password check
# through Caddy's internal port, S.1); the apps of both versions work with
# the result. Caddy reads its files when it starts, and the checkout has
# replaced them: it starts again when they differ (a few seconds).
if ! git diff --quiet "$previous_commit" "$commit" -- infra/docker/caddy; then
  say "Restarting Caddy with its new configuration"
  compose up --detach --no-deps --force-recreate --wait --wait-timeout 120 caddy || {
    back_to_previous
    compose up --detach --no-deps --force-recreate --wait --wait-timeout 120 caddy || true
    fail "Caddy did not start with the configuration of $version; $previous_version keeps running"
  }
fi
# Zitadel starts again only if its settings in compose.yml changed.
if ! compose up --detach --no-deps --wait --wait-timeout 300 zitadel; then
  back_to_previous
  compose up --detach --no-deps --wait --wait-timeout 300 zitadel || true
  fail "Zitadel did not start with the settings of $version; $previous_version keeps running"
fi
say "Applying Zitadel's configuration (infra/zitadel)"
if ! zitadel_token "$(env_get AUTH_ISSUER)" || ! configure_zitadel "$version"; then
  back_to_previous
  fail "Zitadel could not be configured; $previous_version keeps running (docker compose logs zitadel zitadel-login)"
fi

# --- 5. Switch ---------------------------------------------------------------------------
say "Starting $version"
switched=true
LAGANDA_VERSION="$version" compose up --detach --no-deps "${APPS[@]}" || switched=false
if [ "$switched" = true ]; then
  LAGANDA_VERSION="$version" compose up --detach --no-deps --wait --wait-timeout \
    "${LAGANDA_READY_TIMEOUT:-180}" "${APPS[@]}" || switched=false
fi
[ "$switched" = false ] || wait_public_ready 60 || switched=false

if [ "$switched" = false ]; then
  # --- 6. Fall back: the previous images run on the new schema (expand/contract).
  warn "$version did not become ready; starting $previous_version again"
  LAGANDA_VERSION="$version" compose logs --no-color --tail 50 "${APPS[@]}" >&2 || true
  back_to_previous
  if LAGANDA_VERSION="$previous_version" compose up --detach --no-deps --wait --wait-timeout 180 \
    "${APPS[@]}" && wait_public_ready 60; then
    record deploy "$previous_version" "$version" "$commit" rolled_back "not ready; $previous_version runs again"
    die "$version was not ready: $previous_version runs again (the database keeps the new migrations)"
  fi
  record deploy "$previous_version" "$version" "$commit" failed "not ready, and $previous_version did not start again"
  die "neither $version nor $previous_version became ready: see docker compose logs"
fi

# --- 7. Record -----------------------------------------------------------------------------
env_set LAGANDA_VERSION "$version"
record deploy "$previous_version" "$version" "$commit" ok
say "$version is running (previous: $previous_version; its images are kept for a fallback)"
