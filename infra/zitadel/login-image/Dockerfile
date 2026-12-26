# Zitadel's login UI v2 with Swedish (and Norwegian) texts (ADR 0005).
# Upstream's app (apps/login, MIT) has no sv or nb and refuses languages it
# does not list, so we build it from the tagged source with our message
# files added (locales/, in our wording; the product's name is the build argument
# PRODUCT_NAME, ADR 0071) and the languages
# added to its list (patch.mjs). patch.mjs also shows two refusals upstream
# hides: a breached password, and a wrong code when an authenticator app is
# added, and sets the pages in our typeface (fonts/, docs/graphic-profile.md)
# instead of one fetched from Google. Everything else is upstream's build and
# runtime image (apps/login/Dockerfile). Built and pushed by
# .github/workflows/login-image.yml; compose.yml pins the result.
# Drop this image once upstream ships sv (and nb): the files are offered
# upstream as they are.

# --- Build ---------------------------------------------------------------------------
FROM node:24.22.0-alpine@sha256:44fce696f38ba8c987c4db89954051000bbd05ffd8d8659ba15ed4a8602e937f AS build

# The tag and the commit it must point at (a moved tag fails the build).
ARG ZITADEL_VERSION=v4.23.2
ARG ZITADEL_COMMIT=b1aad4be89f27701400946460578f998db486d6e

RUN apk add --no-cache git
WORKDIR /src
# Only what the login needs: the root files, apps/login, packages/, proto/.
RUN git clone --quiet --filter=blob:none --no-checkout --depth 1 --branch "$ZITADEL_VERSION" \
      https://github.com/zitadel/zitadel.git . \
  && git sparse-checkout set --no-cone '/*' '!/*/' '/apps/login/' '/packages/' '/proto/' \
  && git checkout --quiet \
  && test "$(git rev-parse HEAD)" = "$ZITADEL_COMMIT"

COPY locales/ /overlay/locales/
COPY fonts/ /overlay/fonts/
COPY patch.mjs /overlay/
ARG PRODUCT_NAME=Laganda
RUN PRODUCT_NAME="$PRODUCT_NAME" node /overlay/patch.mjs /src

# Upstream's lockfile; install scripts off (nothing the login build needs runs one).
RUN corepack enable \
  && pnpm install --frozen-lockfile --ignore-scripts --filter . --filter "@zitadel/login..."
# @zitadel/proto (generated with buf; its dependencies come from buf.build),
# @zitadel/client, then the standalone Next.js build.
RUN cd packages/zitadel-proto && PATH="$PWD/node_modules/.bin:/src/node_modules/.bin:$PATH" buf generate ../../proto
RUN cd packages/zitadel-client && pnpm run build
RUN cd apps/login && NEXT_TELEMETRY_DISABLED=1 pnpm run build

# --- Runtime (as upstream's apps/login/Dockerfile) -----------------------------------
FROM node:24.22.0-alpine@sha256:44fce696f38ba8c987c4db89954051000bbd05ffd8d8659ba15ed4a8602e937f
ARG ZITADEL_VERSION=v4.23.2
LABEL org.opencontainers.image.title="laganda-login" \
      org.opencontainers.image.description="Zitadel login UI v2 ${ZITADEL_VERSION} with Swedish texts" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
# The distribution's security fixes since the base image was made. When the
# image scan (image-scan.yml) reports this image, set the current week: that
# gives a new tag, which login-image.yml builds and compose.yml then pins.
ARG OS_UPDATES=2026-W52
RUN echo "Security updates: $OS_UPDATES" && apk upgrade --no-cache
# The base image's package managers are not used at runtime (and npm's
# own dependencies are outside our licence policy): only node remains.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs \
  && mkdir -p /.env-file && touch /.env-file/.env && chown -R nextjs:nodejs /.env-file
COPY --from=build --chown=nextjs:nodejs /src/apps/login/.next/standalone ./
USER nextjs
ENV HOSTNAME="0.0.0.0" \
    PORT="3000" \
    NODE_ENV="production" \
    NODE_OPTIONS="--use-openssl-ca --require /app/load-ssl-cert-dir.cjs" \
    SSL_CERT_FILE="/etc/ssl/certs/ca-certificates.crt" \
    ZITADEL_TLS_ENABLED="false" \
    NEXT_TELEMETRY_DISABLED="1" \
    OTEL_SERVICE_NAME="zitadel-login" \
    OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD ["/usr/local/bin/node", "/app/healthcheck.mjs", "/ui/v2/login/ready"]
ENTRYPOINT ["/app/entrypoint.sh", "node", "apps/login/server.js"]
