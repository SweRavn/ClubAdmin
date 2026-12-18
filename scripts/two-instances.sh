#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Two API instances behind one Caddy (P3.16 decisions 7 and 9): starts a
# second api container on a test installation (docker compose --scale
# api=2, infra/docker/compose.two-api.yml), checks through Caddy that the
# API answers, and runs scripts/lib/two-instances.mjs inside the first
# container against both instances' own addresses: a chat message sent
# through one reaches a client on the other, rate limits count requests to
# both, an app session works on both and its revocation on one is refused
# by the other, a permission change on one counts at once on the other.
# Then the installation runs one api container again.
#
# For test installations with the demo scenario only (CI's production job):
# the two api containers run with development tokens (DEV_AUTH, which
# needs NODE_ENV=development) while the check runs.
#   scripts/two-instances.sh
set -euo pipefail

# shellcheck source=lib/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
[ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
two_api() {
  CLUBADMIN_DEV_AUTH_KEY="$DEV_AUTH_KEY" compose -f "$ROOT/infra/docker/compose.two-api.yml" "$@"
}
DEV_AUTH_KEY="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"

restore() {
  say "One api container again"
  compose up --detach --no-deps --wait --wait-timeout 180 --scale api=1 api || true
}
trap restore EXIT

say "Two api containers"
two_api up --detach --no-deps --wait --wait-timeout 180 --scale api=2 api
mapfile -t containers < <(compose ps --quiet api)
[ "${#containers[@]}" -eq 2 ] || die "expected two api containers, found ${#containers[@]}"
second_ip="$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "${containers[1]}" | awk '{print $1}')"
[ -n "$second_ip" ] || die "the second api container has no address"

say "Through Caddy"
for _ in 1 2 3 4 5 6; do public_get "$(env_get API_DOMAIN)" /health/ready >/dev/null; done
echo "  ok    https://$(env_get API_DOMAIN)/health/ready (6 requests)"

# The people of the check, from the demo scenario: a chat with a text
# message whose sender and another member are still in it; a club
# manager of its club, a member there without a club role, and the
# club's registrar role.
db="$(env_get POSTGRES_DB)"
db="${db:-clubadmin}"
pg_user="$(env_get POSTGRES_USER)"
sql() { compose exec -T postgres psql -U "${pg_user:-postgres}" -d "$db" -Atq -F ' ' -c "$1"; }
read -r club chat sender receiver < <(sql "
  SELECT m.club_id, m.chat_id, m.sender_person_id, r.person_id
  FROM chat_messages m
  JOIN chat_members s ON s.chat_id = m.chat_id AND s.person_id = m.sender_person_id AND s.status = 'active'
  JOIN chat_members r ON r.chat_id = m.chat_id AND r.person_id <> m.sender_person_id AND r.status = 'active'
  JOIN people p ON p.id = r.person_id AND p.birth_date < now() - interval '18 years'
  WHERE m.kind = 'text' ORDER BY m.id DESC LIMIT 1") || true
[ -n "${club:-}" ] || club="$(sql "SELECT club_id FROM club_role_assignments WHERE valid_to IS NULL LIMIT 1")"
read -r manager role member < <(sql "
  SELECT a.person_id,
    (SELECT id FROM roles WHERE club_id = '$club' AND scope = 'club' AND template_key = 'registrar'),
    (SELECT m.person_id FROM club_memberships m JOIN people p ON p.id = m.person_id
      WHERE m.club_id = '$club' AND m.valid_to IS NULL AND p.birth_date < now() - interval '18 years'
        AND NOT p.protected_identity
        AND NOT EXISTS (SELECT 1 FROM club_role_assignments x
          WHERE x.club_id = '$club' AND x.person_id = m.person_id AND x.valid_to IS NULL)
      ORDER BY m.person_id LIMIT 1)
  FROM club_role_assignments a JOIN roles r ON r.id = a.role_id
  WHERE a.club_id = '$club' AND r.template_key = 'club_manager' AND a.valid_to IS NULL
  ORDER BY a.person_id LIMIT 1")
[ -n "${member:-}" ] && [ -n "${role:-}" ] || die "no club with a manager, a member without a role and a registrar role (seed the demo)"

input="$(printf '{"a":"http://127.0.0.1:4000","b":"http://%s:4000","clubId":"%s","managerId":"%s","memberId":"%s","roleId":"%s","chatId":"%s","senderId":"%s","receiverId":"%s"}' \
  "$second_ip" "$club" "$manager" "$member" "$role" "${chat:-}" "${sender:-}" "${receiver:-}")"
say "The checks, from the first api container"
docker exec -i "${containers[0]}" node --input-type=module - "$input" <"$SCRIPT_DIR/lib/two-instances.mjs"
