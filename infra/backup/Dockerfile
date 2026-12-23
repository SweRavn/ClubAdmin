# PostgreSQL with pgBackRest and rclone (docs/operations/backup-restore.md).
# The same image runs the database (archive_command pushes WAL with
# pgBackRest) and the backup sidecar (scheduled backups, file replication,
# deletion-ledger export, the vault, restores). Configuration comes from environment
# variables (BACKUP_*, FILES_*), see infra/backup/README.md.
FROM postgres:18.6-alpine@sha256:77f585114c32fbca283dc835b0596f4e52b51b4c6662d7810b2f4084f60a1873

# Alpine's security fixes since the base image was made. OS_UPDATES (the week,
# set by scripts/install.sh and scripts/deploy.sh) makes the layer new.
ARG OS_UPDATES=
RUN echo "Security updates: ${OS_UPDATES:-when built}" && apk upgrade --no-cache

# From Alpine's community repository: pgBackRest and rclone (MIT), and age
# (BSD-3-Clause), which encrypts the vault (ADR 0074).
RUN apk add --no-cache pgbackrest rclone age \
  && pgbackrest version && rclone version | head -n 1 && age --version \
  && install -d -o postgres -g postgres -m 0750 /var/log/pgbackrest /tmp/pgbackrest \
    /var/lib/laganda-vault

COPY bin/ /usr/local/bin/
RUN chmod 0755 /usr/local/bin/laganda-*

# Hash of this directory, set by `pnpm dev:services` to rebuild when it changes.
ARG SOURCE_HASH=unknown
LABEL org.laganda.source-hash=$SOURCE_HASH
