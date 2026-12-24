#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Test of refresh.sh and of the way back in refresh.sh and deploy.sh, on a
# test installation (CI, .github/workflows/production.yml): Valkey's image is
# replaced by one that does not start, and the old one must run afterwards.
# Restarts services: never on an installation people use.
#   scripts/test-rollback.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
[ "$(env_get DEMO_INSTALL)" = true ] || die "only on a --demo installation"
version="$(env_get LAGANDA_VERSION)"
valkey="$(service_image valkey)"

# The scripts' `docker`: after Valkey is built, its name leads to an image
# that ends at once.
shim="$(mktemp -d)"
trap 'rm -rf "$shim"' EXIT
real="$(command -v docker)"
cat >"$shim/docker" <<EOF
#!/usr/bin/env bash
"$real" "\$@" || exit
if [[ " \$* " = *" build --quiet valkey "* ]]; then
  printf 'FROM $valkey\nENTRYPOINT ["false"]\n' | "$real" build --quiet --tag "$valkey" - >/dev/null
fi
EOF
chmod +x "$shim/docker"

expect() {
  local wanted="$1" code=0
  shift
  "$@" || code=$?
  [ "$code" = "$wanted" ] || die "expected exit status $wanted, got $code: $*"
}
same_valkey() {
  [ "$(running_image valkey)" = "$before" ] || die "Valkey does not run the image from before"
  [ "$(image_id "$valkey")" = "$before" ] || die "$valkey does not lead to the image that runs"
  bash "$here/smoke.sh" "$version"
}

say "Each service's own image, not that of one it depends on"
for service in "${APPS[@]}" caddy postgres valkey; do
  for _ in 1 2 3; do
    [ "$(image_id "$(service_image "$service")")" = "$(running_image "$service")" ] ||
      die "$service does not run $(service_image "$service")"
  done
done

say "refresh.sh with nothing wrong"
apps="$(for service in "${APPS[@]}"; do compose ps --quiet "$service"; done)"
expect 0 bash "$here/refresh.sh"
[ "$apps" = "$(for service in "${APPS[@]}"; do compose ps --quiet "$service"; done)" ] ||
  die "an app started again although its image is the same"
before="$(running_image valkey)"

say "refresh.sh with an image that does not start"
expect 10 env PATH="$shim:$PATH" bash "$here/refresh.sh"
same_valkey

say "deploy.sh with an image that does not start"
expect 1 env PATH="$shim:$PATH" bash "$here/deploy.sh" main --commit "$(git -C "$ROOT" rev-parse HEAD)" --no-backup
same_valkey

say "A run that was cut off after the images were built"
docker tag "$valkey" "$valkey-previous"
printf 'FROM %s\nENTRYPOINT ["false"]\n' "$valkey" | docker build --quiet --tag "$valkey" - >/dev/null
expect 0 bash "$here/refresh.sh"
same_valkey

say "Two at a time, and updates on hold"
(
  take_lock
  expect 75 bash "$here/refresh.sh" --wait 1
)
bash "$here/auto-updates.sh" hold
expect 75 bash "$here/auto-updates.sh" run
bash "$here/auto-updates.sh" release
say "Rollback works"
