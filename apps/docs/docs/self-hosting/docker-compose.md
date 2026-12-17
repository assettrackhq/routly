---
title: "Docker Compose files"
description: "What each compose file starts, which profiles exist, ports, volumes and images."
sidebar_position: 3
---

# Docker Compose files

## Which file when

| File | Images | When |
|---|---|---|
| `deploy/docker-compose.dev.yml` | Databases only, ports on the host | Local development, apps run on your machine |
| `deploy/docker-compose.yml` | Builds `backend` and `frontend` from this checkout, nginx on port 80 | Demo, laptop, first look |
| `deploy/docker-compose.prod.yml` | Pulls `ghcr.io/${GHCR_REPO}-backend\|-frontend:${TAG:-latest}` | Production |

`GHCR_REPO` has no default in the compose file, so which images a deployment runs is a choice; `deploy/.env.example` sets it to `assettrackhq/routly`, the published release images. `TAG` defaults to `latest` and carries no leading `v`.

## Services per file

Default file: `nginx` (port 80), `frontend`, `backend`, `postgres`, `redis`, plus opt-in `clickhouse`, `loki`, `promtail`, `grafana`, `prometheus`, `postgres-exporter`. Telemetry defaults to `TELEMETRY_BACKEND=postgres`.

Production file: `postgres`, `redis`, `clickhouse` (required, not a profile), `backend` on `127.0.0.1:3001`, `frontend` on `127.0.0.1:3000`, plus the observability services. There is no `nginx` service here: TLS termination is a host-level proxy you install.

Dev file: `postgres` on `5432`, `redis` on `6379`, no password by default (`routly_dev`), and `clickhouse` behind `--profile clickhouse`.

Every database has a healthcheck; app services wait on `service_healthy` before starting. Everything restarts with `unless-stopped`.

## Profiles

- `clickhouse` (default and dev files only): starts ClickHouse for `TELEMETRY_BACKEND=clickhouse`.
- `observability` (default and prod files): Loki, Promtail, Grafana, Prometheus, Alertmanager, Postgres exporter.

```bash
docker compose -f deploy/docker-compose.yml --profile observability up -d
```

## Images

Three images per release: `backend`, `frontend`, `nginx`, each for `linux/amd64` and `linux/arm64`, each with an SBOM and a build-provenance attestation. Verify one with:

```bash
gh attestation verify \
  oci://ghcr.io/assettrackhq/routly-backend:0.2.0 \
  --repo assettrackhq/routly
```

To publish your own, point `GHCR_REPO` at your registry; `.github/workflows/release.yml` is the workflow that builds them here.

## Volumes and data

Named volumes: `postgres_data`, `redis_data`, `clickhouse_data`, `backend_uploads`, `backend_storage` (private maintenance attachments, mounted at `/app/storage`), plus `loki_data`, `grafana_data`, `prometheus_data` and `alertmanager_data` under the observability profile. `docker compose down -v` deletes all of them: the databases, the telemetry, the uploads and the attachments.

## Networking

One bridge network, `routly-network`. Only the ports listed under [Requirements](./requirements.md) leave the host; everything else (Postgres `5432`, Redis `6379`, ClickHouse `8123`) is reachable only inside the network.

## Common commands

The runbooks abbreviate `docker compose -f deploy/docker-compose.prod.yml` as `dc` and run it from the repo root on the host (`/opt/routly`):

```bash
dc logs -f backend
dc exec backend npx prisma migrate deploy
dc restart backend
```

## Source files

- `deploy/docker-compose.yml`
- `deploy/docker-compose.prod.yml`
- `deploy/docker-compose.dev.yml`
- `deploy/Makefile`
- `deploy/docker/nginx/Dockerfile`
- `deploy/docker/postgres/init.sql`
- `deploy/docker/clickhouse/migrations/0001_baseline.sql`
- `.github/workflows/release.yml`
- `docs/deployment.md`

## Related

- [Configuration](./configuration.md)
- [Upgrades and releases](./upgrades-and-releases.md)
- [Services and ports](../reference/services-and-ports.md)
