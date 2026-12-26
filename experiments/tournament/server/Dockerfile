# SPDX-License-Identifier: AGPL-3.0-only
# The standalone tournament server: Node only, no dependencies.
# Build from experiments/tournament: docker build -f server/Dockerfile .
ARG NODE_IMAGE=node:24.22.0-alpine
FROM ${NODE_IMAGE}
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data APP_DIR=/app
WORKDIR /app
COPY tournament.js shared.js shared.html ./
COPY vendor/qrcode.js ./vendor/
COPY server/server.mjs server/online.js server/start.js server/start.html ./server/
COPY server/apps.html server/icon.svg server/figtree.woff2 server/figtree-OFL.txt ./server/
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server/server.mjs"]
