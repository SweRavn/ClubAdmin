#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# pnpm load:run: the k6 load test (load/README.md) against a stack seeded
# with the `load` scenario and started with LOAD_TEST=true and DEV_AUTH=true.
#
#   pnpm load:run                                   # the local services (pnpm dev:services) and API
#   pnpm load:run --target https://api.load.test --resolve 127.0.0.1 --ca .local/caddy-root.crt \
#     --env-file .env                               # a production stack on this machine
#
# Writes load/.data/users.json (IDs of the seeded people, from load/users.sql),
# runs k6 in Docker, samples the containers' CPU and the database's
# connections every five seconds and writes load/.data/summary.md: one row
# per route (p50/p95/p99 against its budget) and the resources. Exits
# non-zero when a threshold fails.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
K6_IMAGE="grafana/k6:2.4.0@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276"

target="http://127.0.0.1:4000"
resolve=""
ca=""
env_file=""
project="clubadmin"
clubs=10
users_file=""
out="$ROOT/load/.data"
k6_env=()

usage() {
  cat <<'EOF'
Usage: pnpm load:run [options]
  --target URL        the API's base URL (default http://127.0.0.1:4000)
  --resolve IP        reach the target's host at IP (a stack without public DNS)
  --ca FILE           trust this CA for the target (Caddy's internal CA)
  --env-file FILE     where DEV_AUTH_KEY is (default .env.local, else .env)
  --project NAME      the compose project whose containers are sampled (default clubadmin)
  --clubs N           load clubs to act in (default 10)
  --users FILE        a users file made elsewhere (psql -At -v clubs=N -f load/users.sql)
  --rate R            arrival rates times R (default 1)
  --duration D        each scenario's length, e.g. 2m (default 2m)
  --factor F          budgets times F (default 1; GitHub's runner is slower)
  --listeners N       WebSocket clients on the busy channel (default 100)
  --out DIR           results (default load/.data)
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --target) target="${2:?}"; shift 2 ;;
    --resolve) resolve="${2:?}"; shift 2 ;;
    --ca) ca="$(cd "$(dirname "${2:?}")" && pwd)/$(basename "$2")"; shift 2 ;;
    --env-file) env_file="${2:?}"; shift 2 ;;
    --project) project="${2:?}"; shift 2 ;;
    --clubs) clubs="${2:?}"; shift 2 ;;
    --users) users_file="$(cd "$(dirname "${2:?}")" && pwd)/$(basename "$2")"; shift 2 ;;
    --rate) k6_env+=(-e "RATE=${2:?}"); shift 2 ;;
    --duration) k6_env+=(-e "DURATION=${2:?}"); shift 2 ;;
    --factor) k6_env+=(-e "THRESHOLD_FACTOR=${2:?}"); shift 2 ;;
    --listeners) k6_env+=(-e "LISTENERS=${2:?}"); shift 2 ;;
    --out) out="${2:?}"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

say() { printf '==> %s\n' "$*"; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# The development token key: the environment, else the stack's env file.
if [ -z "${DEV_AUTH_KEY:-}" ]; then
  if [ -z "$env_file" ]; then
    env_file="$ROOT/.env.local"
    [ -f "$env_file" ] || env_file="$ROOT/.env"
  fi
  [ -f "$env_file" ] || die "no DEV_AUTH_KEY in the environment and no $env_file"
  DEV_AUTH_KEY="$(grep -E '^DEV_AUTH_KEY=' "$env_file" | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
fi
if [ -z "${POSTGRES_USER:-}" ] && [ -n "$env_file" ] && [ -f "$env_file" ]; then
  POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$env_file" | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
fi
[ -n "$DEV_AUTH_KEY" ] || die "DEV_AUTH_KEY is empty: the stack needs DEV_AUTH=true and LOAD_TEST=true"
export DEV_AUTH_KEY

container() {
  docker ps -q --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$1" | head -n 1
}
postgres="$(container postgres)"
psql() { docker exec -i "$postgres" psql -U "${POSTGRES_USER:-postgres}" -d clubadmin -At "$@"; }

mkdir -p "$out"
if [ -z "$users_file" ]; then
  [ -n "$postgres" ] || die "no postgres container in compose project $project (or pass --users)"
  say "Exporting the load users of $clubs clubs"
  users_file="$out/users.json"
  psql -v clubs="$clubs" <"$ROOT/load/users.sql" >"$users_file"
fi

# The resources, every five seconds, while k6 runs.
resources="$out/resources.tsv"
printf 'time\tcontainer\tcpu_percent\n' >"$resources"
connections="$out/connections.tsv"
printf 'time\tconnections\tactive\n' >"$connections"
sample() {
  while :; do
    local now
    now="$(date -u +%H:%M:%S)"
    docker stats --no-stream --format '{{.Name}}\t{{.CPUPerc}}' 2>/dev/null |
      grep "^$project-" | sed -e "s/^/$now\t/" -e 's/%$//' >>"$resources" || true
    if [ -n "$postgres" ]; then
      psql -F $'\t' -c "SELECT '$now', count(*), count(*) FILTER (WHERE state = 'active')
        FROM pg_stat_activity WHERE datname = 'clubadmin' AND backend_type = 'client backend'" \
        >>"$connections" 2>/dev/null || true
    fi
    sleep 5
  done
}
sample &
sampler=$!
trap 'kill "$sampler" 2>/dev/null || true' EXIT

docker_args=(--rm --network host -u "$(id -u):$(id -g)"
  -v "$ROOT/load:/load:ro" -v "$out:/out" -v "$users_file:/users.json:ro" -w /load
  -e "BASE_URL=$target" -e DEV_AUTH_KEY -e USERS_FILE=/users.json -e OUT_DIR=/out)
if [ -n "$resolve" ]; then
  host="$(printf '%s' "$target" | sed -E 's#^[a-z]+://([^/:]+).*#\1#')"
  docker_args+=(--add-host "$host:$resolve")
fi
if [ -n "$ca" ]; then
  docker_args+=(-v "$ca:/ca.crt:ro" -e SSL_CERT_FILE=/ca.crt)
fi

say "Running k6 against $target"
status=0
docker run "${docker_args[@]}" "${k6_env[@]}" "$K6_IMAGE" run -q run.js || status=$?
kill "$sampler" 2>/dev/null || true
wait "$sampler" 2>/dev/null || true

# Resources: the busiest moments of each container and of the database.
{
  printf '\n### Resources (sampled every 5 s)\n\n| Container | CPU mean %% | CPU max %% |\n|---|---:|---:|\n'
  awk -F'\t' 'NR > 1 && $3 != "" {
      sub("^'"$project"'-", "", $2); sum[$2] += $3; n[$2]++; if ($3 > max[$2]) max[$2] = $3 }
    END { for (c in sum) printf "| %s | %.0f | %.0f |\n", c, sum[c] / n[c], max[c] }' "$resources" | sort
  awk -F'\t' 'NR > 1 && $2 != "" { if ($2 > c) c = $2; if ($3 > a) a = $3 }
    END { printf "\nDatabase connections: at most %d, at most %d active at once.\n", c, a }' "$connections"
} | tee -a "$out/summary.md"

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  cat "$out/summary.md" >>"$GITHUB_STEP_SUMMARY"
fi
exit "$status"
