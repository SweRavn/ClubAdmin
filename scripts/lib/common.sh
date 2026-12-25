# SPDX-License-Identifier: AGPL-3.0-only
# shellcheck shell=bash
# Shared by scripts/install.sh and scripts/deploy.sh (sourced, bash).
# docs/operations/production.md describes the processes.

# The installation's checkout and settings. LAGANDA_ROOT and
# LAGANDA_ENV_FILE override them (CI installs into another directory).
ROOT="${LAGANDA_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ENV_FILE="${LAGANDA_ENV_FILE:-$ROOT/.env}"
DEPLOY_LOG="${LAGANDA_DEPLOY_LOG:-$ROOT/deployments.log}"
DEFAULT_IMAGE_PREFIX="ghcr.io/sweravn/laganda"
TARGETS=(api worker web tools)
# shellcheck disable=SC2034 # used by the scripts that source this file
APPS=(api worker web)

say() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# --- .env ----------------------------------------------------------------------

# The value of KEY in .env (the last one wins), without surrounding quotes.
env_get() {
  [ -f "$ENV_FILE" ] || return 0
  local line
  line="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 || true)"
  line="${line#*=}"
  case "$line" in
    \"*\") line="${line#\"}" line="${line%\"}" ;;
    \'*\') line="${line#\'}" line="${line%\'}" ;;
  esac
  printf '%s' "$line"
}

# Puts a new .env in place: private (mode 600), and still its owner's when root
# runs the script.
replace_env() {
  chmod 600 "$1"
  chown --reference="$ENV_FILE" "$1" 2>/dev/null || true
  mv "$1" "$ENV_FILE"
}

# Sets KEY=VALUE in .env: replaces the first line of KEY (and drops later
# ones) or appends it. The file stays private (mode 600).
env_set() {
  local tmp
  tmp="$(mktemp "$ENV_FILE.XXXXXX")"
  K="$1" V="$2" awk '
    BEGIN { k = ENVIRON["K"]; v = ENVIRON["V"]; done = 0 }
    index($0, k "=") == 1 { if (!done) { print k "=" v; done = 1 }; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$ENV_FILE" >"$tmp"
  replace_env "$tmp"
}

# Sets KEY only if .env has no non-empty value for it (never changes a secret).
env_default() {
  [ -n "$(env_get "$1")" ] || env_set "$1" "$2"
}

env_unset() {
  local tmp
  tmp="$(mktemp "$ENV_FILE.XXXXXX")"
  K="$1" awk 'index($0, ENVIRON["K"] "=") != 1' "$ENV_FILE" >"$tmp"
  replace_env "$tmp"
}

# The app's update server (P3.17) is one of the apps where install.sh
# --updates has turned it on.
include_updates() {
  [ -n "$(env_get UPDATES_DOMAIN)" ] && [[ " ${APPS[*]} " != *" updates "* ]] || return 0
  TARGETS+=(updates)
  APPS+=(updates)
}
include_updates

# --- One at a time -----------------------------------------------------------------

# Waits up to SECONDS (default 0) for the lock that install.sh, deploy.sh and
# refresh.sh share, and keeps it until the script ends. Fails if another has it.
take_lock() {
  mkdir -p "$ROOT/.local"
  exec {LAGANDA_LOCK}>>"$ROOT/.local/deploy.lock" || return 1
  flock --wait "${1:-0}" "$LAGANDA_LOCK"
}

# Is a backup, a file replication or the vault running? (Not what
# backup_runs says: a backup that was killed is "running" there for ever.)
backup_running() {
  [ "$(env_get BACKUP_ENABLED)" = true ] || return 1
  compose exec -T backup sh -c \
    'ps -o args | grep -Ev "grep|crond|laganda-backup serve" | grep -Eq "pgbackrest|rclone|laganda-(backup|vault)"' \
    2>/dev/null
}

wait_for_backup() {
  local deadline=$((SECONDS + ${1:-900}))
  while backup_running; do
    [ "$SECONDS" -lt "$deadline" ] || return 1
    sleep 10
  done
}

# --- Docker compose ------------------------------------------------------------------

project_name() {
  local name
  name="$(env_get COMPOSE_PROJECT_NAME)"
  printf '%s' "${name:-laganda}"
}

# docker compose for this installation. LAGANDA_VERSION in the
# environment (deploy.sh) wins over the one in .env.
compose() {
  LAGANDA_ENV_FILE="$ENV_FILE" COMPOSE_PROFILES="$(env_get COMPOSE_PROFILES)" \
    docker compose --project-name "$(project_name)" --env-file "$ENV_FILE" \
    -f "$ROOT/infra/docker/compose.yml" -f "$ROOT/infra/docker/compose.prod.yml" "$@"
}

# Runs a command of the tools image of VERSION (infra/docker/tools.sh):
#   tools VERSION [docker compose run options] -- command [args]
tools() {
  local version="$1" options=()
  shift
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    options+=("$1")
    shift
  done
  [ "$#" -gt 0 ] && shift
  LAGANDA_VERSION="$version" compose run --rm --no-deps -T "${options[@]}" tools "$@"
}

# --- Versions and images -----------------------------------------------------------

# The image tag of a commit: its release tag (vX.Y.Z) if it has one, else sha-<12 hex>.
version_of_commit() {
  local commit="$1" tag
  tag="$(git -C "$ROOT" tag --points-at "$commit" --list 'v[0-9]*' | sort -V | tail -n 1)"
  if [ -n "$tag" ]; then printf '%s' "$tag"; else printf 'sha-%s' "$(git -C "$ROOT" rev-parse --short=12 "$commit")"; fi
}

# The commit of an image tag (the reverse), if the checkout has it.
commit_of_version() {
  local ref="refs/tags/$1"
  [[ "$1" != sha-* ]] || ref="${1#sha-}"
  git -C "$ROOT" rev-parse --verify --quiet "$ref^{commit}"
}

image_prefix() {
  local prefix
  prefix="$(env_get LAGANDA_IMAGE_PREFIX)"
  printf '%s' "${prefix:-$DEFAULT_IMAGE_PREFIX}"
}

image_ref() { printf '%s-%s:%s' "$(image_prefix)" "$1" "$2"; }

# A new value makes the image builds fetch the distributions' security fixes
# again (Dockerfile, infra/backup, infra/docker/caddy-image,
# infra/docker/services-image): the week, or what LAGANDA_OS_UPDATES says
# (refresh.sh: the day).
os_updates() { printf '%s' "${LAGANDA_OS_UPDATES:-$(date -u +%G-W%V)}"; }

# The services whose images are built on the machine, of those this
# installation runs: PostgreSQL with pgBackRest (infra/backup), Caddy
# (infra/docker/caddy-image), and Valkey, ClamAV and Grafana
# (infra/docker/services-image). An operator's own Caddy image (CADDY_IMAGE)
# is not built.
built_services() {
  local profiles
  profiles=",$(env_get COMPOSE_PROFILES),"
  printf '%s\n' postgres valkey
  [ -n "$(env_get CADDY_IMAGE)" ] || echo caddy
  [[ "$profiles" != *,full,* ]] || echo clamav
  [[ "$profiles" != *,observability,* ]] || echo grafana
}

# The image name of a service. Not `config --images SERVICE`, which also lists
# the services it depends on, in any order. (No `head` after compose here or
# below: compose fails when nobody reads all it writes.)
service_image() {
  local config
  config="$(compose config "$1")" || return 1
  SERVICE="$1" awk '
    /^[^ ]/ { services = ($0 == "services:") }
    services && /^  [^ ]/ { wanted = ($0 == "  " ENVIRON["SERVICE"] ":") }
    services && wanted && /^    image: / { print $2; found = 1 }
    END { exit !found }' <<<"$config"
}
image_id() { docker image inspect --format '{{.Id}}' "$1" 2>/dev/null; }

# The image a service's container runs ("" when it does not run).
running_image() {
  local container
  container="$(compose ps --quiet "$1" 2>/dev/null)" || true
  container="${container%%$'\n'*}"
  [ -z "$container" ] || docker inspect --format '{{.Image}}' "$container"
}

# The files a service's image is built from, as one hash (a label of the image).
build_inputs() {
  local dir
  case "$1" in
    postgres) dir=infra/backup ;;
    caddy) dir=infra/docker/caddy-image ;;
    *) dir=infra/docker/services-image ;;
  esac
  git -C "$ROOT" rev-parse --verify --quiet "HEAD:$dir" || echo unknown
}

# What an image built here consists of: its settings (with the label of
# build_inputs, which pins the official image) and the packages.
image_contents() {
  docker image inspect --format '{{json .Config}}' "$1" || return 1
  docker run --rm --network none --user 0 --entrypoint cat "$1" /lib/apk/db/installed
}

# --- The way back: <image>-previous ---
# A name always leads to the image that runs, or to one that is about to:
# scripts keep the images in use as <image>-previous before they build or pull
# under the same names, and give the names back when something fails.
KEPT_IMAGES=()
keep_images() {
  local image
  KEPT_IMAGES=()
  for image in "$@"; do
    # The tag keeps the image: Docker drops one without a name.
    if docker tag "$image" "$image-previous" 2>/dev/null; then KEPT_IMAGES+=("$image"); fi
  done
}
restore_images() {
  local image
  for image in "${KEPT_IMAGES[@]}"; do
    docker tag "$image-previous" "$image" || warn "could not bring back $image"
  done
}

# A run that was cut off (a power failure) may have left a new image under a
# name whose container still runs the one before: give the name back.
settle_images() {
  local service image running
  for service in $(built_services) "${APPS[@]}"; do
    image="$(service_image "$service")"
    running="$(running_image "$service")"
    if [ -n "$running" ] && [ "$(image_id "$image")" != "$running" ] &&
      [ "$(image_id "$image-previous")" = "$running" ]; then
      warn "$service runs $image-previous: an earlier run was interrupted; using that image"
      docker tag "$image-previous" "$image"
    fi
  done
}

# Builds the services' images: again when their files or os_updates have
# changed. After keep_images: one whose files and packages are all the same
# as before is put back, so that its service does not start again for nothing
# (Valkey holds the web's sessions). Changes no container.
build_service_images() {
  local service image old new caddy
  caddy="$(env_get CADDY_IMAGE)"
  if [ -n "$caddy" ]; then
    docker pull --quiet "$caddy" || docker image inspect "$caddy" >/dev/null 2>&1 || return 1
  fi
  for service in $(built_services); do
    image="$(service_image "$service")"
    OS_UPDATES="$(os_updates)" BUILD_INPUTS="$(build_inputs "$service")" \
      compose build --quiet "$service" || return 1
    [[ " ${KEPT_IMAGES[*]} " = *" $image "* ]] || continue
    if old="$(image_contents "$image-previous")" && new="$(image_contents "$image")" &&
      [ "$old" = "$new" ]; then
      docker tag "$image-previous" "$image" || return 1
    fi
  done
}

images_present() {
  local target
  for target in "${TARGETS[@]}"; do
    docker image inspect "$(image_ref "$target" "$1")" >/dev/null 2>&1 || return 1
  done
}

# Verifies the signature of IMAGE@DIGEST (keyless, made by CI's images workflow
# on main or a release tag) when cosign is installed. LAGANDA_VERIFY=false
# skips it; =true requires it.
verify_signature() {
  local ref="$1" identity
  [ "${LAGANDA_VERIFY:-auto}" != false ] || return 0
  if ! command -v cosign >/dev/null 2>&1; then
    [ "${LAGANDA_VERIFY:-auto}" != true ] || die "cosign is not installed (LAGANDA_VERIFY=true)"
    warn "cosign is not installed: the signature of $ref is not checked"
    return 0
  fi
  identity="${LAGANDA_SIGNER_IDENTITY:-^https://github\.com/SweRavn/Laganda/\.github/workflows/images\.yml@refs/(heads/main|tags/v[0-9].*)$}"
  cosign verify --certificate-identity-regexp "$identity" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com "$ref" >/dev/null
}

# The digest a tag has in the registry; fails when there is no such tag.
remote_digest() { docker buildx imagetools inspect --format '{{.Manifest.Digest}}' "$1" 2>/dev/null; }

# Pulls the images with TAG and names them VERSION (default the same).
# What gets a name here is exactly what was verified: the digest is.
pull_images() {
  local tag="$1" version="${2:-$1}" target name digest digests=()
  for target in "${TARGETS[@]}"; do
    name="$(image_ref "$target" "$tag")"
    digest="$(remote_digest "$name")" && [[ "$digest" = sha256:* ]] || return 1
    verify_signature "${name%:*}@$digest" || die "the signature of $name ($digest) does not verify"
    docker pull --quiet "${name%:*}@$digest" >/dev/null 2>&1 || return 1
    digests+=("${name%:*}@$digest")
  done
  for target in "${!TARGETS[@]}"; do
    docker tag "${digests[$target]}" "$(image_ref "${TARGETS[$target]}" "$version")" || return 1
  done
}

# Builds the images from the checkout at ROOT (which must be VERSION's
# commit). LAGANDA_BUILD_ARGS adds docker build options (a proxy's CA:
# --secret id=build_ca,src=/path/ca.pem).
build_images() {
  local version="$1" commit target
  commit="$(git -C "$ROOT" rev-parse HEAD)"
  for target in "${TARGETS[@]}"; do
    say "Building $(image_ref "$target" "$version")"
    # shellcheck disable=SC2086 # LAGANDA_BUILD_ARGS is a list of options
    docker build ${LAGANDA_BUILD_ARGS:-} --target "$target" \
      --build-arg "APP_VERSION=$version" --build-arg "GIT_COMMIT=$commit" \
      --build-arg "CREATED=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      --build-arg "OS_UPDATES=$(os_updates)" \
      --tag "$(image_ref "$target" "$version")" "$ROOT" || return 1
  done
}

# Makes the images of VERSION available: present, pulled (signed) or built.
# MODE: auto (pull, else build), pull or build.
ensure_images() {
  local version="$1" mode="${2:-auto}"
  if [ "$mode" != build ] && images_present "$version"; then
    say "Images $(image_prefix)-*:$version are present"
    return 0
  fi
  if [ "$mode" != build ]; then
    say "Pulling $(image_prefix)-*:$version"
    if pull_images "$version"; then return 0; fi
    [ "$mode" = pull ] && die "could not pull $(image_prefix)-*:$version (use --build to build on this machine)"
    warn "could not pull the images; building them on this machine"
  fi
  build_images "$version" || die "the images did not build"
}

# --- Health ---------------------------------------------------------------------

# Port of the public URLs ("" for 443).
public_port_suffix() {
  local port
  port="$(env_get CADDY_HTTPS_PORT)"
  [ -z "$port" ] || [ "$port" = 443 ] || printf ':%s' "$port"
}

# curl https://HOST[:port]PATH [curl options] through this machine's Caddy,
# whatever DNS says (and with Caddy's CA for CADDY_TLS=internal).
public_curl() {
  local host="$1" path="$2" port bind ca=()
  shift 2
  port="$(env_get CADDY_HTTPS_PORT)"
  port="${port:-443}"
  bind="$(env_get CADDY_BIND_ADDRESS)"
  case "$bind" in "" | 0.0.0.0) bind=127.0.0.1 ;; esac
  if [ "$(env_get CADDY_TLS)" = internal ] && [ -s "$ROOT/.local/caddy-root.crt" ]; then
    ca=(--cacert "$ROOT/.local/caddy-root.crt")
  fi
  curl -sS --max-time 10 "${ca[@]}" --resolve "$host:$port:$bind" "$@" "https://$host:$port$path"
}

# GET through Caddy; prints the body and fails unless the status is 2xx.
public_get() { public_curl "$1" "$2" --fail; }

# Waits until the API answers /health/ready through Caddy (SECONDS max).
wait_public_ready() {
  local deadline=$((SECONDS + ${1:-120}))
  until public_get "$(env_get API_DOMAIN)" /health/ready >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || return 1
    sleep 3
  done
}

# --- Zitadel ------------------------------------------------------------------------

# Reads Zitadel's configuration token (created at its first start) into
# ZITADEL_PAT and exports it with ZITADEL_URL (the public issuer, $1).
zitadel_token() {
  local file
  file="$(mktemp)"
  if ! compose cp zitadel:/zitadel/bootstrap/admin.pat "$file" >/dev/null; then
    rm -f "$file"
    return 1
  fi
  ZITADEL_PAT="$(cat "$file")"
  rm -f "$file"
  ZITADEL_URL="$1"
  export ZITADEL_PAT ZITADEL_URL
}

# Waits until Zitadel answers through Caddy (SECONDS max). The first time Caddy
# has no certificate yet and ends the connection ("tlsv1 alert internal error").
wait_public_issuer() {
  local deadline=$((SECONDS + ${1:-120}))
  until public_get "$(env_get AUTH_DOMAIN)" /.well-known/openid-configuration >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || return 1
    sleep 3
  done
}

# Applies infra/zitadel with version $1's tools (idempotent; needs
# zitadel_token first), keeps the generated values in .env and starts the
# login UI v2 with its token.
configure_zitadel() {
  local output="" key value
  for _ in $(seq 1 20); do
    if output="$(tools "$1" -e ZITADEL_PAT -e ZITADEL_URL -- auth:configure)"; then break; fi
    output=""
    sleep 5
  done
  [ -n "$output" ] || return 1
  while IFS='=' read -r key value; do
    case "$key" in
      AUTH_PROJECT_ID) env_set AUTH_PROJECT_ID "$value" && env_set AUTH_AUDIENCE "$value" ;;
      AUTH_WEB_CLIENT_ID | AUTH_WEB_CLIENT_SECRET | AUTH_MOBILE_CLIENT_ID | ZITADEL_API_TOKEN | ZITADEL_LOGIN_TOKEN | ZITADEL_PASSWORD_CHECK_KEY | ZITADEL_LOGIN_EVENTS_KEY)
        [ -z "$value" ] || env_set "$key" "$value"
        ;;
    esac
  done <<<"$output"
  compose up --detach --wait --wait-timeout 180 zitadel-login
}

# --- deployments.log ------------------------------------------------------------------

# One line per install or deployment, tab-separated:
#   time  action  from  to  commit  result  detail
record() {
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "${2:--}" "${3:--}" \
    "${4:--}" "$5" "${6:-}" >>"$DEPLOY_LOG"
}
