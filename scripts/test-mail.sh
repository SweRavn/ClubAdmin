#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Sends one test email with the installation's own settings and says in plain
# words what went wrong (docs/operations/production.md, "Email"). It runs in
# the worker's image, on the worker's networks; the login and the address are
# never printed.
#   scripts/test-mail.sh you@example.org
# Exit status: 0 the mail server took the message, 1 it did not, 2 usage.
set -euo pipefail

# shellcheck source=lib/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

if [ "$#" -ne 1 ] || [[ "$1" == -* ]]; then
  echo "Usage: scripts/test-mail.sh <address>" >&2
  exit 2
fi
[ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist (scripts/install.sh makes it)"

compose run --rm --no-deps -T worker node ./dist/test-mail.js "$1"
