# syntax=docker/dockerfile:1.12
# SPDX-License-Identifier: AGPL-3.0-only
#
# Laganda's images (P3.16, docs/operations/production.md): one file, five
# targets.
#
#   api     NestJS API          node --import ./dist/instrumentation.js ./dist/main.js
#   worker  Graphile Worker     same, in apps/worker
#   web     Next.js web app     next start
#   updates The mobile app's update server (P3.17, optional)
#   tools   database CLI (db:bootstrap, db:migrate, db:status), the demo
#           seed, Zitadel configuration and the first operator
#           (infra/docker/tools.sh lists the commands)
#
#   docker build --target api \
#     --build-arg APP_VERSION=v0.9.0 --build-arg GIT_COMMIT="$(git rev-parse HEAD)" \
#     -t ghcr.io/sweravn/laganda-api:v0.9.0 .
#
# Workspace packages are TypeScript source run by Node's type stripping,
# which Node refuses under node_modules. So the images keep the workspace
# layout (packages/* as source, linked by pnpm) and install only the
# production dependencies of the app's dependency tree
# (`pnpm install --prod --filter <app>...`) instead of `pnpm deploy`, which
# would copy the packages into node_modules.
#
# Node's version is the one in .nvmrc (a unit test in packages/devtools
# checks that they agree); Renovate updates the digest.
#
# Behind a proxy that intercepts TLS, give the build its CA as a secret:
#   docker build --secret id=build_ca,src=/path/to/ca.pem ...
# (only the steps that download use it; it never ends up in an image).

ARG NODE_IMAGE=node:24.22.0-trixie-slim@sha256:a6155384446670e9719bdc4fd0ebe4d4b29fb32a8d6aa523da3547a6cfbcf22c

# --- Base: Node with pnpm (Corepack, version from package.json) -------------
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    COREPACK_HOME=/corepack \
    NEXT_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1 \
    CI=true
WORKDIR /app
COPY package.json ./
RUN --mount=type=secret,id=build_ca \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    corepack enable && corepack install && pnpm --version

# --- Every dependency in the lockfile, into the pnpm store --------------------
# A layer (not a cache mount), so that CI's layer cache holds it. `pnpm fetch`
# also fills node_modules/.pnpm with everything; that is removed, each app
# below installs only its own tree.
FROM base AS fetch
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=secret,id=build_ca \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    pnpm fetch --frozen-lockfile --store-dir /pnpm/store && rm -rf node_modules

# --- Sources -----------------------------------------------------------------
FROM fetch AS source
COPY . .
ENV PNPM_INSTALL="pnpm install --frozen-lockfile --offline --store-dir /pnpm/store"

# --- Build: the API and the worker with SWC, the web app with Next.js --------
FROM source AS build-deps
RUN $PNPM_INSTALL --filter "@laganda/api..." --filter "@laganda/worker..." --filter "@laganda/web..." \
    --filter "@laganda/updates..."

FROM build-deps AS build-server
RUN pnpm --filter @laganda/api run build \
 && pnpm --filter @laganda/worker run build \
 && pnpm --filter @laganda/updates run build

# The web app reads its settings at run time (src/server/config.ts, the CSP
# in src/proxy.ts); nothing installation-specific is compiled in.
FROM build-deps AS build-web
RUN cd apps/web && NODE_ENV=production pnpm run build \
 && rm -rf .next/cache

# --- Production dependencies of one app's tree ------------------------------
FROM source AS deps-api
RUN $PNPM_INSTALL --prod --filter "@laganda/api..."

FROM source AS deps-worker
RUN $PNPM_INSTALL --prod --filter "@laganda/worker..."

FROM source AS deps-web
RUN $PNPM_INSTALL --prod --filter "@laganda/web..."

FROM source AS deps-updates
RUN $PNPM_INSTALL --prod --filter "@laganda/updates..."

FROM source AS deps-tools
RUN $PNPM_INSTALL --prod --filter "@laganda/api..." --filter "@laganda/ops..."

# --- Runtime base: no pnpm, no build tools, not root ------------------------
FROM ${NODE_IMAGE} AS runtime
# The distribution's security fixes since the base image was made. OS_UPDATES
# (the week, set by CI and scripts/deploy.sh --build) makes the layer new.
ARG OS_UPDATES=
# Error-Mode=any: without it an unreachable archive is only a warning, and the
# image would be built without the fixes.
RUN echo "Security updates: ${OS_UPDATES:-when built}" && \
    apt-get -o APT::Update::Error-Mode=any update -q && \
    apt-get upgrade -y -q && rm -rf /var/lib/apt/lists/* /var/cache/apt/*
# The base image bundles npm, corepack and yarn, which the apps never run
# (and whose licences are not on our allow list); leave them out.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
ARG APP_VERSION=0.0.0
ARG GIT_COMMIT=unknown
ARG SOURCE_URL=https://github.com/SweRavn/ClubAdmin
ARG CREATED=
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    APP_VERSION=${APP_VERSION} \
    GIT_COMMIT=${GIT_COMMIT} \
    SOURCE_URL=${SOURCE_URL}
LABEL org.opencontainers.image.source=${SOURCE_URL} \
      org.opencontainers.image.url=${SOURCE_URL} \
      org.opencontainers.image.version=${APP_VERSION} \
      org.opencontainers.image.revision=${GIT_COMMIT} \
      org.opencontainers.image.created=${CREATED} \
      org.opencontainers.image.licenses=AGPL-3.0-only \
      org.opencontainers.image.vendor=Laganda
WORKDIR /app
COPY infra/docker/healthcheck.mjs /usr/local/lib/laganda/healthcheck.mjs

# --- api ---------------------------------------------------------------------
FROM runtime AS api
LABEL org.opencontainers.image.title="Laganda API" \
      org.opencontainers.image.description="REST API and WebSocket gateway"
COPY --from=deps-api /app /app
COPY --from=build-server /app/apps/api/dist /app/apps/api/dist
USER node
WORKDIR /app/apps/api
ENV API_HOST=0.0.0.0 API_PORT=4000
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "/usr/local/lib/laganda/healthcheck.mjs", "http://127.0.0.1:4000/health/ready"]
CMD ["node", "--enable-source-maps", "--import", "./dist/instrumentation.js", "./dist/main.js"]

# --- worker ------------------------------------------------------------------
FROM runtime AS worker
LABEL org.opencontainers.image.title="Laganda worker" \
      org.opencontainers.image.description="Background jobs (Graphile Worker)"
COPY --from=deps-worker /app /app
COPY --from=build-server /app/apps/worker/dist /app/apps/worker/dist
USER node
WORKDIR /app/apps/worker
# The worker serves no HTTP: healthy while it reaches its database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "/usr/local/lib/laganda/healthcheck.mjs", "--database"]
CMD ["node", "--enable-source-maps", "--import", "./dist/instrumentation.js", "./dist/main.js"]

# --- web ---------------------------------------------------------------------
FROM runtime AS web
LABEL org.opencontainers.image.title="Laganda web" \
      org.opencontainers.image.description="Web app (Next.js) and backend-for-frontend"
COPY --from=deps-web /app /app
COPY --from=build-web /app/apps/web/.next /app/apps/web/.next
# Next.js writes its cache (optimised images, fetch cache) at run time.
RUN mkdir -p /app/apps/web/.next/cache && chown node:node /app/apps/web/.next/cache
USER node
WORKDIR /app/apps/web
ENV WEB_PORT=3000 HOSTNAME=0.0.0.0
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "/usr/local/lib/laganda/healthcheck.mjs", "http://127.0.0.1:3000/login"]
CMD ["node", "node_modules/next/dist/bin/next", "start", "--port", "3000", "--hostname", "0.0.0.0"]

# --- updates -----------------------------------------------------------------
FROM runtime AS updates
LABEL org.opencontainers.image.title="Laganda updates" \
      org.opencontainers.image.description="Update server of the mobile app"
COPY --from=deps-updates /app /app
COPY --from=build-server /app/apps/updates/dist /app/apps/updates/dist
USER node
WORKDIR /app/apps/updates
ENV UPDATES_HOST=0.0.0.0 UPDATES_PORT=4100
EXPOSE 4100
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "/usr/local/lib/laganda/healthcheck.mjs", "http://127.0.0.1:4100/health/ready"]
CMD ["node", "--enable-source-maps", "./dist/main.js"]

# --- tools -------------------------------------------------------------------
FROM runtime AS tools
LABEL org.opencontainers.image.title="Laganda tools" \
      org.opencontainers.image.description="Database CLI, demo seed, Zitadel configuration, first operator"
COPY --from=deps-tools /app /app
COPY --from=build-server /app/apps/api/dist /app/apps/api/dist
COPY infra/docker/tools.sh /usr/local/bin/laganda-tools
USER node
WORKDIR /app
ENTRYPOINT ["/usr/local/bin/laganda-tools"]
CMD ["help"]
