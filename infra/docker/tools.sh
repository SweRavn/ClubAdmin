#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Entry point of the tools image (Dockerfile, target tools): one-off commands
# against an installation, run by scripts/install.sh and scripts/deploy.sh:
#   docker compose ... run --rm tools db:migrate
# Settings come from the environment (the installation's .env through
# compose.prod.yml), never from files in the image.
set -eu

cd /app
command="${1:-help}"
[ "$#" -gt 0 ] && shift

case "$command" in
  db:bootstrap) exec node packages/db/src/cli.ts bootstrap "$@" ;;
  db:migrate) exec node packages/db/src/cli.ts migrate "$@" ;;
  db:status) exec node packages/db/src/cli.ts status "$@" ;;
  # The demo scenario; refuses with NODE_ENV=production (install.sh --demo
  # passes NODE_ENV=development for this one command).
  seed) cd apps/api && exec node --enable-source-maps dist/seed/cli.js seed "$@" ;;
  auth:configure) exec node packages/devtools/src/cli.ts auth-configure --print "$@" ;;
  garage:setup) exec node packages/devtools/src/cli.ts garage-setup "$@" ;;
  operator) exec node packages/devtools/src/cli.ts operator "$@" ;;
  test-users) exec node packages/devtools/src/cli.ts test-users "$@" ;;
  idp-sync) exec node packages/devtools/src/cli.ts idp-sync "$@" ;;
  test-logins) exec node packages/devtools/src/cli.ts test-logins "$@" ;;
  app-updates) exec node packages/ops/src/cli.ts app-updates "$@" ;;
  ops:database-report) exec node packages/ops/src/cli.ts database-report "$@" ;;
  version) echo "${APP_VERSION:-unknown} ${GIT_COMMIT:-unknown}" ;;
  help | --help)
    cat <<'EOF'
Laganda tools image. Commands:
  db:bootstrap      roles and grants (superuser, DATABASE_ADMIN_URL; idempotent)
  db:migrate        apply migrations as laganda_owner (DATABASE_OWNER_URL)
  db:status         pending or changed migrations (exit 1 if any)
  seed [options]    the demo scenario (test installations only; NODE_ENV=development)
  auth:configure    apply infra/zitadel to Zitadel (ZITADEL_URL, ZITADEL_PAT); prints KEY=value
  garage:setup      Garage's layout, the application's key and the files bucket
  operator          the first operator (OPERATOR_EMAIL; ZITADEL_URL, ZITADEL_PAT)
  test-users ...    who may switch the app to the test server: list, add, end
  idp-sync          the demo personas as Zitadel users (DEMO_INSTALL=true only)
  test-logins       the testers' own logins (TEST_SERVER=true, TEST_LOGINS)
  app-updates ...   updates of the mobile app (scripts/publish-app-update.sh uses it)
  ops:database-report  the dearest statements, unused indexes and tables read whole
  version           the image's version and commit
EOF
    ;;
  *)
    echo "laganda-tools: unknown command '$command' (try help)" >&2
    exit 2
    ;;
esac
