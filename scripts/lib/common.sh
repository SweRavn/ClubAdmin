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
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# Sets KEY only if .env has no non-empty value for it (never changes a secret).
env_default() {
  [ -n "$(env_get "$1")" ] || env_set "$1" "$2"
}

env_unset() {
  local tmp
  tmp="$(mktemp "$ENV_FILE.XXXXXX")"
  K="$1" awk 'index($0, ENVIRON["K"] "=") != 1' "$ENV_FILE" >"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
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

image_prefix() {
  local prefix
  prefix="$(env_get LAGANDA_IMAGE_PREFIX)"
  printf '%s' "${prefix:-$DEFAULT_IMAGE_PREFIX}"
}

image_ref() { printf '%s-%s:%s' "$(image_prefix)" "$1" "$2"; }

# The week: a new one makes the image builds fetch the distributions' security
# fixes again (Dockerfile, infra/backup, infra/docker/caddy-image).
os_updates() { date -u +%G-W%V; }

# PostgreSQL with pgBackRest (infra/backup) and Caddy (infra/docker/caddy-image)
# are built on the machine: again when their files or the week have changed.
# An operator's own Caddy image (CADDY_IMAGE) is pulled, or used as it is when
# it only exists here.
build_service_images() {
  local caddy
  caddy="$(env_get CADDY_IMAGE)"
  OS_UPDATES="$(os_updates)" compose build --quiet postgres || return 1
  if [ -z "$caddy" ]; then
    OS_UPDATES="$(os_updates)" compose build --quiet caddy
  else
    docker pull --quiet "$caddy" || docker image inspect "$caddy" >/dev/null 2>&1
  fi
}

images_present() {
  local target
  for target in "${TARGETS[@]}"; do
    docker image inspect "$(image_ref "$target" "$1")" >/dev/null 2>&1 || return 1
  done
}

# Verifies a pulled image's signature (keyless, made by CI's images workflow)
# when cosign is installed. LAGANDA_VERIFY=false skips it; =true requires it.
verify_signature() {
  local ref="$1" identity
  if ! command -v cosign >/dev/null 2>&1; then
    [ "${LAGANDA_VERIFY:-auto}" = true ] && die "cosign is not installed (LAGANDA_VERIFY=true)"
    return 0
  fi
  [ "${LAGANDA_VERIFY:-auto}" = false ] && return 0
  identity="${LAGANDA_SIGNER_IDENTITY:-^https://github\.com/SweRavn/ClubAdmin/\.github/workflows/images\.yml@}"
  cosign verify --certificate-identity-regexp "$identity" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com "$ref" >/dev/null
}

pull_images() {
  local version="$1" target ref
  for target in "${TARGETS[@]}"; do
    ref="$(image_ref "$target" "$version")"
    docker pull --quiet "$ref" >/dev/null 2>&1 || return 1
    verify_signature "$ref" || die "the signature of $ref does not verify"
  done
}

# Builds the four images from the checkout at ROOT (which must be VERSION's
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
