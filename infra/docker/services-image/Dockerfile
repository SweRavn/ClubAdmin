# Valkey, ClamAV and Grafana for production (docs/ncsc.md): the official
# images, unchanged but for the distribution's security fixes. The official
# ones are not built again when a flaw in Alpine's packages is fixed.
#   scripts/install.sh and deploy.sh build them on the machine (the targets
#   valkey, clamav and grafana; again when the week, OS_UPDATES, is new), and
#   keep the image they had when no package changed. image-scan.yml scans them
#   daily.
#   To update: the version here and the tag in compose.prod.yml; for Valkey
#   and ClamAV also development's image in compose.yml (a test compares them).
ARG OS_UPDATES=

FROM valkey/valkey:9.1.2-alpine@sha256:48332870af354a799964c0012ae1194a0bf2bf894eb508f945810596dc2d8d11 AS valkey
ARG OS_UPDATES
RUN echo "Security updates: ${OS_UPDATES:-when built}" && apk upgrade --no-cache

FROM clamav/clamav:1.5.4@sha256:e19130cdebaeacc71fa46eab3ed6f69941f2f22aa5e08d55e9197f8edf43ce5e AS clamav
ARG OS_UPDATES
RUN echo "Security updates: ${OS_UPDATES:-when built}" && apk upgrade --no-cache

FROM grafana/grafana:13.4.0@sha256:0dcf4655bb133fe9f477dadc16c89b28d3da234b4598221ea693c391ac0d68b2 AS grafana
ARG OS_UPDATES
USER root
RUN echo "Security updates: ${OS_UPDATES:-when built}" && apk upgrade --no-cache
USER 472
