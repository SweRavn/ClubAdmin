# SPDX-License-Identifier: AGPL-3.0-only
# The server for the small apps (tournament, feedback): Node only, no dependencies.
# Build from experiments: docker build -f tournament/server/Dockerfile .
ARG NODE_IMAGE=node:24.22.0-alpine
FROM ${NODE_IMAGE}
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
WORKDIR /app
COPY tournament/tournament.js tournament/shared.js tournament/shared.html tournament/qr.js ./tournament/
COPY tournament/vendor/qrcode.js ./tournament/vendor/
COPY tournament/server/server.mjs tournament/server/http.mjs ./tournament/server/
COPY tournament/server/online.js tournament/server/start.js ./tournament/server/
COPY tournament/server/start.html tournament/server/apps.html ./tournament/server/
COPY tournament/look/ ./tournament/look/
COPY feedback/api.mjs feedback/jpeg.mjs ./feedback/
COPY feedback/store.js feedback/online.js feedback/start.js feedback/session.js feedback/report.js ./feedback/
COPY feedback/start.html feedback/session.html feedback/style.css ./feedback/
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "tournament/server/server.mjs"]
