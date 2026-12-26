# Observability profile

Metrics, alerts and a dashboard on the production machine itself (P3.16,
decision 11), for installations without a monitoring service of their own.
All parts are optional: the apps run the same without them.

```
apps (OTLP) ─▶ otel-collector ─▶ prometheus ─▶ alertmanager ─▶ your webhook
                 │ disks (host)        │
                 │ readiness (api)     └──▶ grafana (127.0.0.1:3001)
```

| Service | Image | Licence | What it does |
|---|---|---|---|
| `otel-collector` | OpenTelemetry Collector (contrib) | Apache-2.0 | Receives the apps' metrics (`OTEL_EXPORTER_OTLP_ENDPOINT`), checks the API's `/health/ready` every 30 s and reads the host's disks (`/` mounted read-only); traces are accepted and dropped |
| `prometheus` | Prometheus | Apache-2.0 | Keeps the metrics for 30 days, evaluates `alerts.yml` and `infra/backup/prometheus-alerts.yml` |
| `alertmanager` | Alertmanager | Apache-2.0 | Groups the alerts and sends them to one webhook |
| `grafana` | Grafana | AGPL-3.0 | The Laganda dashboard, on `127.0.0.1` only |

## Switching it on

```bash
bash scripts/install.sh … --observability    # a new installation, or again on an existing one
```

This adds `observability` to `COMPOSE_PROFILES`, sets
`OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318` and a random
`GRAFANA_ADMIN_PASSWORD` in `.env`, and starts the four services. On an
existing installation without running `install.sh`, set the same three
values in `.env` yourself, then run `scripts/deploy.sh` (or
`docker compose … up -d`).

**Where alerts go.** Write the URL of a webhook into
`.local/alertmanager/webhook-url` (one line, mode 600; it is a secret and
never in the repository). Alertmanager posts its JSON there, which suits a
relay or a push service (for example an [ntfy](https://ntfy.sh) topic you
run or subscribe to). For email, Slack or Matrix write your own
Alertmanager configuration and point `ALERTMANAGER_CONFIG` in `.env` to it.

**The dashboard.** Grafana listens on `127.0.0.1:3001` (`GRAFANA_PORT`), not
on the internet. Reach it through an SSH tunnel:

```bash
ssh -L 3001:127.0.0.1:3001 root@your-server   # then http://localhost:3001, user admin
```

## Alerts

| Alert | When | Severity |
|---|---|---|
| `LagandaApiNotReady` | `/health/ready` failing for 2 minutes | critical |
| `LagandaReadinessUnknown` | no readiness checks for 5 minutes (the collector is down) | warning |
| `LagandaReadOverBudget` | a GET route's p95 above 100 ms for 15 minutes, with traffic (reports and exports left out) | warning |
| `LagandaWriteOverBudget` | another route's p95 above 200 ms for 15 minutes | warning |
| `LagandaServerErrors` | more than 1 % 5xx answers for 10 minutes | warning |
| `LagandaPasswordCheckUnavailable` | most breached-password checks unanswered for an hour or more (they are let through) | warning |
| `LagandaErasureStuck` | an account deletion or ward erasure tried in vain more than twice in an hour; `outcome` says why | warning |
| `LagandaMailFailing` | emails tried in vain more than twice in an hour; `reason` says why (`login`, `timeout`, `sender_refused`, …), `scripts/test-mail.sh` more | warning |
| `LagandaDiskFilling` / `LagandaDiskFull` | a writable file system above 80 % / 95 % | warning / critical |
| `LagandaVacuumBehind` / `LagandaTransactionIdsAging` | autovacuum behind on a table for two hours / the oldest transaction 600 million transactions old | warning / critical |
| `LagandaStatementsSlower` / `LagandaStatementsReadMore` | the last night's statistics found a statement three times slower than its four-week median, or reading three times as many pages, with at least 100 calls that day | warning |
| Security (S.3; what to do: `docs/operations/incident.md`) | a row-security violation; the operators changed; more than 30 exports an hour; more than 500 refused requests in 10 minutes and over 20 % of the traffic | critical / warning |
| Logins (S.3; from Zitadel through the API) | more than 100 wrong passwords or codes in 15 minutes; more than 5 accounts locked in an hour; a second factor removed from an account with a club-wide role, an operator's or one of Zitadel's own | warning |
| `LagandaLogsNotShipped` | the log shipper stopped, or the bucket refuses the logs, for 30 minutes | warning |
| Backups (`infra/backup/prometheus-alerts.yml`) | no database backup for 24 hours, a failed backup or restore verification, … | critical / warning |

The budgets are those of `docs/performance.md`. The p95 comes from the API's
own histogram `laganda.http.server.duration` (route templates, never
URLs; in Prometheus `laganda_http_server_duration_milliseconds`). The
readiness check runs inside the stack; an uptime monitor outside the
machine is still needed for the machine itself
(`docs/operations/production.md`, "Monitoring and backups").

## The logs outside the machine

Someone who takes over the server can erase its logs. The `log-shipping`
profile (`log-shipper.yaml`) copies them within about a minute to a bucket
at another provider: Caddy's, Zitadel's, its login UI's, the API's, the
worker's and web's, and the machine's own login log (`/var/log/auth.log`:
SSH and sudo). PostgreSQL's are left out, since its error lines can quote
rows.

The containers' lines are cleaned on the way: email addresses, personal
identity numbers, IP addresses and everything of a URL but its first part are
removed. The machine's login log keeps its addresses.

1. Create a bucket at the backup provider **with object lock** (compliance
   mode, 365 days) and a lifecycle rule that removes objects and non-current
   versions after that.
2. Create a key that has only `s3:PutObject` and `s3:AbortMultipartUpload`
   there. Check that it is refused reading and deleting. Read with another
   key, which is never on the server.
3. Set `LOG_STREAM_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY_ID` and
   `_SECRET_ACCESS_KEY` in `.env` and run `scripts/install.sh` again.
4. Look in the bucket after two minutes: `<service>/<year>/<month>/<day>/<hour>/`,
   gzipped text (`zcat`). Hours are in UTC.

While the bucket does not answer, up to 200 MB waits on the disk and is sent
later. Debian without rsyslog has no `auth.log`: `apt install rsyslog`.

## An external service instead

Leave the profile off and point `OTEL_EXPORTER_OTLP_ENDPOINT` (and, if the
service needs them, `OTEL_EXPORTER_OTLP_HEADERS`) at an OTLP endpoint of
your own collector or of a hosted service in the EU. The metric names
above stay the same, so `alerts.yml` can be loaded there. Readiness and
disks then come from that service's own checks.

Personal data never reaches the metrics or traces (CLAUDE.md rule 5): route
templates and IDs only, query strings removed, no SQL values.
