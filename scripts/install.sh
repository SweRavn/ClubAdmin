#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Installs Laganda on this machine (P3.16, docs/operations/production.md,
# "Installing on one machine"). Idempotent: run it again to finish or repair
# an installation; existing settings and secrets in .env are never changed.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/install.sh --domain <domain> --email <operator email> [options]

  --domain D          hosts app.D, api.D, auth.D and s3.D (or set each one:
                      --app-domain, --api-domain, --auth-domain, --s3-domain)
  --email E           the first operator's login (a Zitadel user is created)
  --acme-email E      Let's Encrypt account email (default: the operator's)
  --tls MODE          acme (default: Let's Encrypt), dns (DNS-01, needs
                      CADDY_IMAGE, ACME_DNS_PROVIDER and ACME_DNS_API_TOKEN in
                      .env) or internal (Caddy's own CA: test installations
                      whose names are not public)
  --http-port N, --https-port N
                      Caddy's ports (default 80 and 443; others only with
                      --tls internal, e.g. a test installation next to another)
  --bind ADDRESS      the address Caddy listens on (default all)
  --project NAME      Docker compose project name (default laganda)
  --version V         the images' version (default: this checkout: its tag,
                      else sha-<commit>)
  --build             build the images on this machine instead of pulling them
  --smtp-url URL      outgoing email for the apps (smtp[s]://user:pass@host:port)
  --mail-from A       the sender of all email (default noreply@<app domain>); its
                      domain is the one verified at the email provider
  --no-clamav         do not start ClamAV (test installations without internet;
                      uploads cannot be scanned)
  --observability     metrics, alerts and a dashboard on this machine
                      (infra/docker/observability/README.md)
  --updates           serve updates of the mobile app from this machine, on
                      updates.D or --updates-domain D (docs/operations/
                      production.md, "Updating the mobile app")
  --demo              load the demo scenario and create Zitadel users for its
                      personas (password demo-password-123). Test installations
                      only: never on a machine with real members.
  --test-server       a test server on the internet: the demo's clubs and people,
                      but no shared password. Only the testers named with
                      --test-login can log in as somebody in the demo, email
                      goes to them alone, search engines stay out and every
                      page says that it is a test server (ADR 0075)
  --test-login P=E    with --test-server: E (an address that receives email)
                      logs in as the persona P (docs/seed-data.md), e.g.
                      anna=you@example.se. Repeat for more; each needs an
                      address of its own (you+erik@example.se)
  --skip-checks       skip the DNS, port and disk checks
  -h, --help          this text
EOF
}

# shellcheck source=lib/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

base="" app="" api="" auth="" s3="" email="" acme_email="" tls="" http_port="" https_port=""
bind="" project="" version="" mode=auto smtp_url="" mail_from="" clamav=true demo=false checks=true observability=false
test_server=false test_logins="" updates=false updates_domain=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --domain) base="$2" && shift ;;
    --app-domain) app="$2" && shift ;;
    --api-domain) api="$2" && shift ;;
    --auth-domain) auth="$2" && shift ;;
    --s3-domain) s3="$2" && shift ;;
    --email) email="$2" && shift ;;
    --acme-email) acme_email="$2" && shift ;;
    --tls) tls="$2" && shift ;;
    --http-port) http_port="$2" && shift ;;
    --https-port) https_port="$2" && shift ;;
    --bind) bind="$2" && shift ;;
    --project) project="$2" && shift ;;
    --version) version="$2" && shift ;;
    --build) mode=build ;;
    --smtp-url) smtp_url="$2" && shift ;;
    --mail-from) mail_from="$2" && shift ;;
    --no-clamav) clamav=false ;;
    --observability) observability=true ;;
    --updates) updates=true ;;
    --updates-domain) updates=true updates_domain="$2" && shift ;;
    --demo) demo=true ;;
    --test-server) test_server=true ;;
    --test-login) test_logins="${test_logins:+$test_logins,}$2" && shift ;;
    --skip-checks) checks=false ;;
    -h | --help) usage && exit 0 ;;
    *) usage >&2 && die "unknown option $1" ;;
  esac
  shift
done

cd "$ROOT"

rand_hex() { od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'; }
rand_b64() { head -c "$1" /dev/urandom | base64 | tr -d '\n'; }
rand_alnum() {
  local s=""
  while [ "${#s}" -lt "$1" ]; do s+="$(head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"; done
  printf '%s' "${s:0:$1}"
}

# --- 1. The machine ------------------------------------------------------------------
say "Checking the machine"
command -v docker >/dev/null || die "Docker is not installed (docs/operations/production.md)"
docker info >/dev/null 2>&1 || die "Docker is not running, or this user may not use it"
compose_version="$(docker compose version --short 2>/dev/null || true)"
[ -n "$compose_version" ] || die "the Docker compose plugin is not installed"
printf '%s\n%s\n' 2.24.4 "${compose_version#v}" | sort -V -C ||
  die "Docker compose $compose_version is too old (2.24.4 or later)"
command -v git >/dev/null || die "git is not installed"
command -v curl >/dev/null || die "curl is not installed"

take_lock || die "another install, deploy or refresh is running (.local/deploy.lock)"

# --- Test server (ADR 0075) ------------------------------------------------------------
[ "$demo" = false ] || [ "$test_server" = false ] ||
  die "--demo has a password everybody knows: use --test-server alone on the internet"
# Never test logins on an installation made for real members, nor a public one
# made of a --demo installation, whose logins share a password.
if [ -n "$(env_get LAGANDA_VERSION)" ]; then
  [ "$demo" = false ] || [ "$(env_get DEMO_INSTALL)" = true ] ||
    die "this installation was not made with --demo: the demo needs a new installation"
  [ "$test_server" = false ] || [ "$(env_get TEST_SERVER)" = true ] ||
    die "this installation was not made with --test-server: a test server is a new installation"
fi
[ -z "$test_logins" ] || [ "$test_server" = true ] || [ "$(env_get TEST_SERVER)" = true ] ||
  die "--test-login needs --test-server"

# --- 2. Configuration (.env) ----------------------------------------------------------
if [ ! -f "$ENV_FILE" ]; then
  say "Writing $ENV_FILE from .env.example"
  [ -n "$base$app" ] || die "--domain (or --app-domain and the others) is required for a new installation"
  [ -n "$email" ] || die "--email (the first operator) is required for a new installation"
  (umask 077 && cp "$ROOT/.env.example" "$ENV_FILE")
  chmod 600 "$ENV_FILE"
  # Settings the images and compose.prod.yml provide, and development-only ones.
  for key in APP_VERSION GIT_COMMIT NODE_EXTRA_CA_CERTS WEB_PORT API_PORT POSTGRES_PORT VALKEY_PORT \
    S3_PORT GARAGE_ADMIN_PORT SMTP_PORT MAILPIT_UI_PORT CLAMAV_PORT; do
    env_unset "$key"
  done
  # Dummies of .env.example that auth:configure must not take for real values.
  for key in AUTH_AUDIENCE AUTH_PROJECT_ID AUTH_WEB_CLIENT_ID AUTH_WEB_CLIENT_SECRET \
    AUTH_MOBILE_CLIENT_ID ZITADEL_API_TOKEN ZITADEL_LOGIN_TOKEN \
    ZITADEL_PASSWORD_CHECK_KEY ZITADEL_LOGIN_EVENTS_KEY ZITADEL_ADMIN_EMAIL SMTP_URL BACKUP_S3_ACCESS_KEY_ID \
    BACKUP_S3_SECRET_ACCESS_KEY FILES_SOURCE_S3_ACCESS_KEY_ID FILES_SOURCE_S3_SECRET_ACCESS_KEY \
    FILES_REPLICA_S3_ACCESS_KEY_ID FILES_REPLICA_S3_SECRET_ACCESS_KEY \
    OPS_FILES_REPLICA_S3_ENDPOINT AUDIT_STREAM_S3_ENDPOINT AUDIT_STREAM_S3_ACCESS_KEY_ID \
    AUDIT_STREAM_S3_SECRET_ACCESS_KEY; do
    env_set "$key" ""
  done
  # Secrets: generated once for this installation.
  env_set POSTGRES_PASSWORD "$(rand_alnum 32)"
  for key in DB_OWNER_PASSWORD DB_APP_PASSWORD DB_OPERATOR_PASSWORD DB_RETENTION_PASSWORD \
    DB_UPDATES_PASSWORD ZITADEL_DB_PASSWORD; do
    env_set "$key" "$(rand_alnum 32)"
  done
  env_set ENCRYPTION_MASTER_KEYS "k1:$(rand_b64 32)"
  env_set BLIND_INDEX_KEY "$(rand_b64 32)"
  env_set SESSION_ENCRYPTION_KEY "$(rand_b64 32)"
  for key in INVITATION_TOKEN_KEY NOTIFICATION_TOKEN_KEY CALENDAR_TOKEN_KEY DEV_AUTH_KEY \
    GARAGE_RPC_SECRET GARAGE_ADMIN_TOKEN S3_SECRET_ACCESS_KEY; do
    env_set "$key" "$(rand_hex 32)"
  done
  env_set S3_ACCESS_KEY_ID "GK$(rand_hex 12)"
  env_set ZITADEL_MASTERKEY "$(rand_alnum 32)"
  env_set ZITADEL_ADMIN_PASSWORD "Za-$(rand_alnum 24)-1!"
  env_set ZITADEL_LOGIN_COOKIE_SECRET "$(rand_b64 32)"
  env_set BACKUP_CIPHER_PASS "$(rand_b64 32)"
  # Production settings.
  env_set NODE_ENV production
  env_set DEV_AUTH false
  env_set LOG_LEVEL info
  env_set CLUB_CREATION operators_only
  # Until the operator has done the points in docs/dpia-public-pages.md, section 7.
  env_set FEATURE_PUBLIC_PAGES false
  env_set WATCH_FETCH_PRIVATE_HOSTS ""
  env_set OPENAPI_ENABLED false
  env_set PUSH_PROVIDER expo
  env_set BACKUP_ENABLED false
  env_set BACKUP_S3_VERIFY_TLS true
  env_set BACKUP_S3_URI_STYLE host
fi

# Settings given on the command line (a rerun may add or change them).
[ -z "$project" ] || env_set COMPOSE_PROJECT_NAME "$project"
env_default COMPOSE_PROJECT_NAME laganda
[ -z "$base" ] || {
  env_set APP_DOMAIN "${app:-app.$base}"
  env_set API_DOMAIN "${api:-api.$base}"
  env_set AUTH_DOMAIN "${auth:-auth.$base}"
  env_set S3_DOMAIN "${s3:-s3.$base}"
}
[ -z "$app" ] || env_set APP_DOMAIN "$app"
[ -z "$api" ] || env_set API_DOMAIN "$api"
[ -z "$auth" ] || env_set AUTH_DOMAIN "$auth"
[ -z "$s3" ] || env_set S3_DOMAIN "$s3"
for key in APP_DOMAIN API_DOMAIN AUTH_DOMAIN S3_DOMAIN; do
  [ -n "$(env_get "$key")" ] || die "$key is not set (--domain or --${key%_DOMAIN}-domain)"
done
[ -z "$email" ] || env_set OPERATOR_EMAIL "$email"
[ -n "$(env_get OPERATOR_EMAIL)" ] || die "OPERATOR_EMAIL is not set (--email)"
[ -z "$acme_email" ] || env_set ACME_EMAIL "$acme_email"
env_default ACME_EMAIL "$(env_get OPERATOR_EMAIL)"
[ -z "$tls" ] || env_set CADDY_TLS "$tls"
env_default CADDY_TLS acme
case "$(env_get CADDY_TLS)" in acme | dns | internal) ;; *) die "--tls: acme, dns or internal" ;; esac
[ -z "$http_port" ] || env_set CADDY_HTTP_PORT "$http_port"
[ -z "$https_port" ] || env_set CADDY_HTTPS_PORT "$https_port"
env_default CADDY_HTTP_PORT 80
env_default CADDY_HTTPS_PORT 443
[ -z "$bind" ] || env_set CADDY_BIND_ADDRESS "$bind"
if [ "$(env_get CADDY_TLS)" != internal ] &&
  { [ "$(env_get CADDY_HTTPS_PORT)" != 443 ] || [ "$(env_get CADDY_HTTP_PORT)" != 80 ]; }; then
  die "public certificates need ports 80 and 443 (other ports only with --tls internal)"
fi
# In single quotes: Docker compose would replace a $ in a password.
[ -z "$smtp_url" ] || env_set SMTP_URL "'$smtp_url'"
# Zitadel sends through the same server (verification, password reset):
# auth:configure below gives it these settings, on reruns too.
if [[ "$smtp_url" =~ ^smtps?://(([^:@/]*)(:([^@/]*))?@)?([^:@/?]+)(:([0-9]+))? ]]; then
  smtp_match=("${BASH_REMATCH[@]}")
  url_decode() { printf '%b' "${1//%/\\x}"; }
  env_set SMTP_HOST_INTERNAL "${smtp_match[5]}"
  case "$smtp_url" in smtps://*) smtp_port=465 ;; *) smtp_port=587 ;; esac
  env_set SMTP_PORT_INTERNAL "${smtp_match[7]:-$smtp_port}"
  env_set SMTP_USER "$(url_decode "${smtp_match[2]}")"
  env_set SMTP_PASSWORD "'$(url_decode "${smtp_match[4]}")'"
  env_default SMTP_TLS true
elif [ -n "$smtp_url" ]; then
  die "--smtp-url: smtp://user:password@host:port (special characters percent-encoded)"
fi
if [ "$clamav" = true ]; then
  env_default COMPOSE_PROFILES full
  env_default CLAMAV_HOST clamav
else
  env_set COMPOSE_PROFILES ""
  env_default CLAMAV_HOST clamav
fi
if [ "$observability" = true ]; then
  profiles="$(env_get COMPOSE_PROFILES)"
  [[ ",$profiles," == *,observability,* ]] || env_set COMPOSE_PROFILES "${profiles:+$profiles,}observability"
  env_default OTEL_EXPORTER_OTLP_ENDPOINT http://otel-collector:4318
  env_default GRAFANA_ADMIN_PASSWORD "$(rand_alnum 24)"
  mkdir -p "$ROOT/.local/alertmanager"
fi
if [ -n "$(env_get LOG_STREAM_S3_ENDPOINT)" ]; then
  for key in REGION BUCKET ACCESS_KEY_ID SECRET_ACCESS_KEY; do
    [ -n "$(env_get "LOG_STREAM_S3_$key")" ] || die "LOG_STREAM_S3_ENDPOINT is set in .env, but not LOG_STREAM_S3_$key"
  done
  profiles="$(env_get COMPOSE_PROFILES)"
  [[ ",$profiles," == *,log-shipping,* ]] || env_set COMPOSE_PROFILES "${profiles:+$profiles,}log-shipping"
fi
# The app's update server (P3.17): its own database role and storage key, which
# can only read. A rerun keeps it on.
if [ "$updates" = true ]; then
  api_domain="$(env_get API_DOMAIN)"
  [ -n "$updates_domain" ] || updates_domain="$(env_get UPDATES_DOMAIN)"
  env_set UPDATES_DOMAIN "${updates_domain:-updates.${base:-${api_domain#api.}}}"
fi
if [ -n "$(env_get UPDATES_DOMAIN)" ]; then
  profiles="$(env_get COMPOSE_PROFILES)"
  [[ ",$profiles," == *,updates,* ]] || env_set COMPOSE_PROFILES "${profiles:+$profiles,}updates"
  env_default DB_UPDATES_PASSWORD "$(rand_alnum 32)"
  env_default S3_BUCKET_UPDATES app-updates
  env_default UPDATES_S3_ACCESS_KEY_ID "GK$(rand_hex 12)"
  env_default UPDATES_S3_SECRET_ACCESS_KEY "$(rand_hex 32)"
  include_updates
fi
[ "$demo" = false ] || env_set DEMO_INSTALL true
[ "$test_server" = false ] || env_set TEST_SERVER true
# Testers often have both servers in the same authenticator app.
if [ "$(env_get TEST_SERVER)" = true ]; then
  product="$(env_get PRODUCT_NAME)"
  env_default SECOND_FACTOR_NAME "${product:-Laganda} test"
fi
if [ "$(env_get TEST_SERVER)" = true ]; then
  [ -z "$test_logins" ] || env_set TEST_LOGINS "$test_logins"
  [ -n "$(env_get TEST_LOGINS)" ] || die "--test-server needs at least one --test-login persona=email"
  # The testers and the operator; add others in .env by hand.
  recipients="$(env_get OPERATOR_EMAIL)"
  IFS=, read -ra entries <<<"$(env_get TEST_LOGINS)"
  for entry in "${entries[@]}"; do recipients+=",${entry#*=}"; done
  if [ -n "$test_logins" ]; then env_set MAIL_ALLOWED_RECIPIENTS "$recipients"; fi
  env_default MAIL_ALLOWED_RECIPIENTS "$recipients"
fi
env_default LAGANDA_IMAGE_PREFIX "$DEFAULT_IMAGE_PREFIX"
if [ -n "$mail_from" ]; then
  [[ "$mail_from" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "--mail-from: an address, e.g. noreply@mail.example.se"
  env_set MAIL_FROM_ADDRESS "$mail_from"
fi
# The sender of .env.example is a dummy no mail server accepts; earlier versions
# of this script kept it.
[ "$(env_get MAIL_FROM_ADDRESS)" != noreply@laganda.test ] || env_set MAIL_FROM_ADDRESS ""
env_default MAIL_FROM_ADDRESS "noreply@$(env_get APP_DOMAIN)"
env_default ZITADEL_ADMIN_EMAIL "zitadel-admin@$(env_get APP_DOMAIN)"

# URLs and connections derived from the settings above (kept in step on reruns).
suffix="$(public_port_suffix)"
web_url="https://$(env_get APP_DOMAIN)$suffix"
api_url="https://$(env_get API_DOMAIN)$suffix"
auth_url="https://$(env_get AUTH_DOMAIN)$suffix"
env_set PUBLIC_WEB_URL "$web_url"
env_set PUBLIC_API_URL "$api_url"
env_set AUTH_ISSUER "$auth_url"
env_set CORS_ORIGINS "$web_url"
env_set S3_PUBLIC_ENDPOINT "https://$(env_get S3_DOMAIN)$suffix"
env_set MOBILE_API_URL "$api_url"
env_set MOBILE_WEB_URL "$web_url"
env_set API_INTERNAL_URL http://api:4000
env_set VALKEY_URL redis://valkey:6379
env_set S3_ENDPOINT http://garage:3900
pg_db="$(env_get POSTGRES_DB)"
pg_db="${pg_db:-laganda}"
env_set DATABASE_ADMIN_URL "postgresql://$(env_get POSTGRES_USER):$(env_get POSTGRES_PASSWORD)@postgres:5432/$pg_db"
env_set DATABASE_URL "postgresql://laganda_app:$(env_get DB_APP_PASSWORD)@postgres:5432/$pg_db"
env_set DATABASE_OWNER_URL "postgresql://laganda_owner:$(env_get DB_OWNER_PASSWORD)@postgres:5432/$pg_db"
env_set DATABASE_RETENTION_URL "postgresql://laganda_retention:$(env_get DB_RETENTION_PASSWORD)@postgres:5432/$pg_db"
[ -z "$(env_get UPDATES_DOMAIN)" ] ||
  env_set DATABASE_UPDATES_URL "postgresql://laganda_updates:$(env_get DB_UPDATES_PASSWORD)@postgres:5432/$pg_db"
[ -n "$(env_get SMTP_URL)" ] || warn "SMTP_URL is not set: the apps send no email (--smtp-url; Zitadel: SMTP_HOST_INTERNAL)"

if [ -z "$version" ]; then version="$(env_get LAGANDA_VERSION)"; fi
if [ -z "$version" ]; then version="$(version_of_commit HEAD)"; fi

# --- Checks that need the settings ---------------------------------------------------
if [ "$checks" = true ]; then
  avail_kb="$(df -Pk "$ROOT" | awk 'NR == 2 { print $4 }')"
  [ "$avail_kb" -ge $((5 * 1024 * 1024)) ] || die "less than 5 GB free on the disk of $ROOT"
  [ "$avail_kb" -ge $((40 * 1024 * 1024)) ] || warn "less than 40 GB free: images, the database and files need room"
  caddy_running="$(compose ps --status running --quiet caddy 2>/dev/null || true)"
  if [ -z "$caddy_running" ]; then
    for port in "$(env_get CADDY_HTTP_PORT)" "$(env_get CADDY_HTTPS_PORT)"; do
      if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
        die "port $port is in use by another program (--http-port/--https-port for a test installation)"
      fi
    done
  fi
  for key in APP_DOMAIN API_DOMAIN AUTH_DOMAIN S3_DOMAIN UPDATES_DOMAIN; do
    host="$(env_get "$key")"
    [ -n "$host" ] || continue
    if ! getent hosts "$host" >/dev/null 2>&1; then
      if [ "$(env_get CADDY_TLS)" = internal ]; then
        warn "$host does not resolve here: browsers and phones need it in DNS or their hosts file"
      else
        die "$host does not resolve: add a DNS record pointing at this machine (--skip-checks to ignore)"
      fi
    fi
  done
fi

# --- 3. Images ------------------------------------------------------------------------
ensure_images "$version" "$mode"
env_set LAGANDA_VERSION "$version"

# --- 4. Backing services, database, object storage, Zitadel ---------------------------
say "Building the services' images and starting PostgreSQL, Valkey and Garage"
settle_images
kept=()
for service in $(built_services); do kept+=("$(service_image "$service")"); done
keep_images "${kept[@]}"
build_service_images || {
  restore_images
  false
} || die "the services' images (infra/backup, infra/docker/caddy-image, infra/docker/services-image) could not be built"
compose up --detach --wait --wait-timeout 300 postgres valkey garage
say "Database: roles, grants and migrations"
tools "$version" -- db:bootstrap
tools "$version" -- db:migrate
tools "$version" -- garage:setup

say "Starting Zitadel and Caddy"
compose up --detach --wait --wait-timeout 300 zitadel caddy
if [ "$(env_get CADDY_TLS)" = internal ]; then
  # Caddy creates its CA when it first issues a certificate.
  mkdir -p "$ROOT/.local"
  for _ in $(seq 1 30); do
    compose cp caddy:/data/caddy/pki/authorities/local/root.crt "$ROOT/.local/caddy-root.crt" \
      >/dev/null 2>&1 && break
    sleep 2
  done
  [ -s "$ROOT/.local/caddy-root.crt" ] || die "Caddy's local CA did not appear"
  # A public certificate: the apps' containers (user node) must read it.
  chmod 755 "$ROOT/.local"
  chmod 644 "$ROOT/.local/caddy-root.crt"
  env_set LAGANDA_CA_FILE "$ROOT/.local/caddy-root.crt"
  env_set LAGANDA_NODE_EXTRA_CA_CERTS /etc/laganda/ca.crt
fi

say "Waiting for the login server's certificate"
wait_public_issuer 180 ||
  warn "https://$(env_get AUTH_DOMAIN)$suffix does not answer yet: trying anyway (docker compose logs caddy zitadel)"
zitadel_token "$auth_url" || die "could not read Zitadel's configuration token"
zitadel_env=(-e ZITADEL_PAT -e ZITADEL_URL)

say "Zitadel: project, apps, policies and the login UI (infra/zitadel)"
configure_zitadel "$version" ||
  die "Zitadel could not be configured (docker compose logs zitadel zitadel-login caddy)"

say "The first operator"
operator_output="$(tools "$version" "${zitadel_env[@]}" -- operator)"
operator_password="$(sed -n 's/^OPERATOR_PASSWORD=//p' <<<"$operator_output")"
operator_role="$(sed -n 's/^OPERATOR_ROLE=//p' <<<"$operator_output")"

if [ "$demo" = true ] || [ "$(env_get DEMO_INSTALL)" = true ]; then
  say "Demo scenario (test installation)"
  tools "$version" -e NODE_ENV=development -- seed --if-empty
  tools "$version" "${zitadel_env[@]}" -e DEMO_INSTALL=true -- idp-sync
fi

test_login_output=""
if [ "$(env_get TEST_SERVER)" = true ]; then
  say "Demo scenario and the testers' logins (test server)"
  tools "$version" -e NODE_ENV=development -- seed --if-empty
  test_login_output="$(tools "$version" "${zitadel_env[@]}" -- test-logins)" ||
    die "the testers' logins could not be created"
fi

# --- 5. The apps ---------------------------------------------------------------------
say "Starting the apps"
services=("${APPS[@]}" caddy)
[ "$(env_get BACKUP_ENABLED)" != true ] || services+=(backup)
[ "$clamav" = false ] || [[ ",$(env_get COMPOSE_PROFILES)," != *,full,* ]] || services+=(clamav)
[[ ",$(env_get COMPOSE_PROFILES)," != *,observability,* ]] || services+=(otel-collector prometheus alertmanager grafana)
[[ ",$(env_get COMPOSE_PROFILES)," != *,log-shipping,* ]] || services+=(log-shipper)
compose up --detach --remove-orphans "${APPS[@]}"
ready=(api web)
[ -z "$(env_get UPDATES_DOMAIN)" ] || ready+=(updates)
compose up --detach --wait --wait-timeout 300 "${ready[@]}"
compose up --detach "${services[@]}"
wait_public_ready 180 || die "https://$(env_get API_DOMAIN)$suffix/health/ready did not answer (docker compose logs api caddy)"
record install - "$version" "$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo -)" ok

cat <<EOF

Laganda $version is running.
  Web app   $web_url
  API       $api_url   (the mobile app's server)
  Login     $auth_url

First operator: $(env_get OPERATOR_EMAIL)
EOF
[ -z "$(env_get UPDATES_DOMAIN)" ] ||
  echo "App updates: https://$(env_get UPDATES_DOMAIN)$suffix/manifest (docs/operations/production.md, \"Updating the mobile app\")"
if [ -n "$operator_password" ]; then
  echo "  One-time password (shown once; change it at the first login): $operator_password"
fi
case "$operator_role" in
  granted | already) echo "  Platform operator role: yes" ;;
  *) echo "  Log in once at $web_url, then run scripts/install.sh again to give the operator role." ;;
esac
if [ -n "$test_login_output" ]; then
  printf '\nTest logins (a one-time password is shown once; change it at the first login):\n%s\n' "$test_login_output"
fi
cat <<EOF

Copy these settings off this machine now (a password manager): without them
the encrypted fields, the logins and the backups cannot be read, even from a
backup. They are in $ENV_FILE:
  ENCRYPTION_MASTER_KEYS  BLIND_INDEX_KEY  ZITADEL_MASTERKEY  BACKUP_CIPHER_PASS
  POSTGRES_PASSWORD  DB_OWNER_PASSWORD  DB_APP_PASSWORD  DB_OPERATOR_PASSWORD
  DB_RETENTION_PASSWORD  ZITADEL_DB_PASSWORD  ZITADEL_ADMIN_PASSWORD
  SESSION_ENCRYPTION_KEY  INVITATION_TOKEN_KEY  NOTIFICATION_TOKEN_KEY
  CALENDAR_TOKEN_KEY  S3_SECRET_ACCESS_KEY  GARAGE_RPC_SECRET  GARAGE_ADMIN_TOKEN
(simplest: keep a copy of the whole file). Next: backups (BACKUP_ENABLED,
infra/backup/README.md) and updates (scripts/deploy.sh <tag>).
EOF
