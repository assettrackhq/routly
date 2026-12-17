---
title: "Environment variables"
description: "Every environment variable the stack reads: service, default, whether it is required and what it does."
sidebar_position: 1
---

# Environment variables

`VITE_*` and `EXPO_PUBLIC_*` are build-time: they are inlined when the bundle is built and cannot be changed afterwards. Everything else is runtime. `Service` says which process reads the variable; `Required` is `no` unless the code or compose file refuses to run without it. Backend runtime variables are declared in `apps/backend/src/config/env.ts` and its schema files. `node scripts/check-env-example.mjs` checks that every runtime schema variable appears here and in the backend example. Backend strings with consumer-specific defaults stay optional to preserve the distinction between unset and empty values. Boolean comparisons are case-sensitive unless stated otherwise; numeric fallback and rounding behavior is preserved. For `PORT`, `REDIS_PORT`, `CLICKHOUSE_PORT`, `RATE_LIMIT_MAX`, `WEBHOOK_RATE_LIMIT_MAX`, and `ADMIN_RATE_LIMIT_MAX`, base-10 integer prefixes are still accepted, but nonfinite results now produce one aggregated startup validation error instead of propagating `NaN`. Tests may change environment values after imports: the lazy config refreshes when known variables change.

## Variables

| Name | Service | Default | Required | Purpose | Read in |
|---|---|---|---|---|---|
| `ADMIN_EMAIL` | backend scripts | none | yes, for `ops:create-admin` | Login of the account the bootstrap creates. | `apps/backend/scripts/create-admin.ts` |
| `ADMIN_NAME` | backend scripts | `Administrator` | no | Display name sketched for the bootstrap account. | `apps/backend/scripts/create-admin.ts` |
| `ADMIN_ORG_NAME` | backend scripts | falls back to the slug | no | Name of the organisation created when none exists. | `apps/backend/scripts/create-admin.ts` |
| `ADMIN_ORG_SLUG` | backend scripts | `demo-fleet` | no | Organisation the bootstrap account belongs to (created when missing). | `apps/backend/scripts/create-admin.ts` |
| `ADMIN_PASSWORD` | backend scripts | none | yes, for `ops:create-admin` | Password of the account the bootstrap creates. | `apps/backend/scripts/create-admin.ts` |
| `ADMIN_RATE_LIMIT_MAX` | backend | `30` | no | Request cap for admin endpoints per window. | `apps/backend/src/plugins/rateLimit.ts` |
| `ADMIN_ROLE` | backend scripts | `SUPER_ADMIN` | no | Role given to the bootstrap account. | `apps/backend/scripts/create-admin.ts` |
| `ALLOW_DESTRUCTIVE_SEED` | backend scripts | unset | only to seed production (`=1`) | Overrides the refusal to wipe a production database in `db:seed`. | `apps/backend/prisma/seed.ts` |
| `ALLOW_FLESPI_IP_BYPASS` | backend | `false` | no | Accepts Flespi webhooks on source IP alone, skipping signature checks. | [`fleet-telematics-engine/src/ingest/providers/flespi/auth.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/flespi/auth.ts) |
| `ALLOW_UNAUTHENTICATED_INGEST` | backend | `false` | dev and test only | Accepts telemetry without a credential. Ignored when `NODE_ENV=production`; without it an unconfigured provider answers `500`. | `apps/backend/src/services/telemetry-providers/ingestAuth.ts` |
| `APP_URL` | backend | unset; email links use BETTER_AUTH_URL first, otherwise empty | no | Frontend URL fallback for links in notification email. | `apps/backend/src/config/env.ts` |
| `APP_VERSION` | backend | `npm_package_version`, else `0.0.0` | no | Version string the backend reports. | `apps/backend/src/app.ts` |
| `BACKEND_URL` | admin | `http://localhost:3001` | no | Backend the admin console dev server points at. | `apps/admin/vite.config.ts` |
| `BACKUP_CLICKHOUSE` | scripts | `false` | no | Includes the ClickHouse dump in the backup archive. | `scripts/backup.sh` |
| `BACKUP_DIR` | scripts | repo `backups` directory (`--out` overrides) | no | Directory backup archives are written to. | `scripts/lib/backup-common.sh` |
| `BACKUP_GPG_RECIPIENT` | scripts | unset (off) | no | GPG key the archive is encrypted to. | `scripts/backup.sh` |
| `BACKUP_PG_MODE` | scripts | detected (`local` or `docker`) | no | Forces which Postgres the backup talks to when detection is wrong. | `scripts/lib/backup-common.sh` |
| `BACKUP_REMOTE` | scripts | unset (off) | no | Offsite destination (`s3://` or rclone remote) archives are copied to. | `scripts/backup.sh` |
| `BACKUP_RETENTION_DAYS` | scripts | `14` | no | Archives kept; `0` keeps everything. | `scripts/backup.sh` |
| `BETTER_AUTH_SECRET` | backend | none | yes, in production (boot refused when empty, a published placeholder or under 32 characters; compose refuses to start without it; `ops:create-admin` applies the same rules) | Signs sessions and auth tokens. Generate with `openssl rand -hex 32`. | `apps/backend/scripts/lib/authSecret.ts` |
| `BETTER_AUTH_URL` | backend | `http://localhost:3001` (compose overrides per file) | no | Browser-facing base URL of the auth server, used for cookies. | `apps/backend/src/lib/auth.ts` |
| `CLICKHOUSE_DATABASE` | backend | `routly` | no | ClickHouse database name. | `apps/backend/src/plugins.ts` |
| `CLICKHOUSE_DB` | compose | `routly` | no | Database the ClickHouse image creates on first boot. | `deploy/docker-compose.prod.yml` |
| `CLICKHOUSE_HOST` | backend | `localhost` | no | ClickHouse host when no full URL is given. | `apps/backend/src/plugins.ts` |
| `CLICKHOUSE_MOCK` | backend tests | mock on in tests | tests only | Anything but `false` keeps the fake ClickHouse client in tests. | `apps/backend/src/plugins/clickhouse/index.ts` |
| `CLICKHOUSE_PASSWORD` | backend | none | yes, in both full-stack compose files (compose refuses to start without it) | ClickHouse password. | `apps/backend/src/plugins.ts` |
| `CLICKHOUSE_PORT` | backend | `8123` | no | ClickHouse HTTP port when no full URL is given. | `apps/backend/src/plugins.ts` |
| `CLICKHOUSE_URL` | backend | unset | no | Full ClickHouse URL; overrides host and port. | `apps/backend/src/plugins.ts` |
| `CLICKHOUSE_USER` | backend | `default` | no | ClickHouse user. | `apps/backend/src/plugins.ts` |
| `COMPOSE_FILE` | compose | repo `deploy/docker-compose.prod.yml` | no | Compose file the backup scripts address. | `scripts/lib/backup-common.sh` |
| `COMPOSE_PROJECT_NAME` | compose | `routly` | no | Prefix for container and volume names. | `.env.example` |
| `CONFIRM` | backend scripts | unset | must equal `yes` to run | Acknowledges `reset-database.sh` will wipe both databases. | `apps/backend/scripts/reset-database.sh` |
| `CORS_ORIGIN` | backend | HTTP: localhost ports 3000 and 5173; auth: localhost port 3000 | no | Allowed browser origins; empty string remains distinct from unset. | `apps/backend/src/lib/auth.ts` |
| `DATABASE_URL` | backend | unset | yes | Postgres connection string for Prisma. | `apps/backend/src/lib/prismaClient.ts` |
| `DEMO_ORIGIN` | scripts | local dev server | no | Records the deployed demo instead of the local one. | `scripts/record-demo.mjs` |
| `ENABLE_API_DOCS` | backend | off in production unless set; on in development | no | Exposes Swagger UI and the OpenAPI spec. | `apps/backend/src/plugins.ts` |
| `EXPO_PUBLIC_API_URL` | mobile | `http://localhost:3001/api` | yes, in device builds | Backend the mobile build talks to, inlined at build time. | `apps/mobile/src/lib/config.ts` |
| `EXPO_PUBLIC_DEMO` | mobile | `false` | no | Serves the seeded fleet from mocks instead of a backend. | `apps/mobile/src/mocks/index.ts` |
| `EXPO_PUBLIC_MAPTILER_KEY` | mobile | unset (OpenFreeMap styles) | no | Swaps map tiles to MapTiler streets styles. | `apps/mobile/src/components/map/useBasemapStyle.ts` |
| `FLESPI_API_URL` | backend | `https://flespi.io` | no | Flespi REST base URL. | [`fleet-telematics-engine/src/ingest/providers/flespi/registry.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/flespi/registry.ts) |
| `FLESPI_IDENTS` | backend scripts | unset | yes, for `ops:sync-flespi` | Device idents (IMEIs) the sync script pulls in. | `apps/backend/scripts/sync-flespi-vehicles.ts` |
| `FLESPI_TOKEN` | backend | none | only for Flespi ingest and commands | Deployment-wide Flespi token. | [`fleet-telematics-engine/src/ingest/providers/flespi/commands.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/flespi/commands.ts) |
| `FLESPI_TRUSTED_IPS` | backend | Flespi ranges (example: `185.213.2.0/24`) | no | CIDRs trusted by the IP bypass. | [`fleet-telematics-engine/src/ingest/providers/flespi/auth.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/flespi/auth.ts) |
| `FLESPI_WEBHOOK_SECRET` | backend | none | to accept Flespi webhooks | HMAC secret Flespi payloads are checked against. | [`fleet-telematics-engine/src/ingest/providers/flespi/auth.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/flespi/auth.ts) |
| `FUEL_CURRENCY` | backend | `USD` | no | Currency fallback for fuel figures before org settings load. | `apps/backend/src/services/settings.ts` |
| `FUEL_PRICE_PER_LITER` | backend | `0` | no | Price fallback for fuel cost math before org settings load. | `apps/backend/src/services/settings.ts` |
| `GENERIC_COMMAND_SECRET` | backend | none | only to send generic commands | Bearer secret posted with outbound generic commands. | [`fleet-telematics-engine/src/ingest/providers/generic/commands.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/generic/commands.ts) |
| `GENERIC_COMMAND_URL` | backend | unset (provider offers no commands) | only to send generic commands | Endpoint Routly posts canonical commands to. | [`fleet-telematics-engine/src/ingest/providers/generic/commands.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/generic/commands.ts) |
| `GENERIC_PROVIDER_FIELD_MAPPING` | backend | unset | only for the generic provider | Maps generic payload fields to canonical telemetry names. | [`fleet-telematics-engine/src/ingest/providers/generic/config.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/generic/config.ts) |
| `GENERIC_WEBHOOK_SECRET` | backend | none | to accept generic webhooks | Secret generic payloads are checked against. | [`fleet-telematics-engine/src/ingest/providers/generic/index.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/generic/index.ts) |
| `GEOCODING_CACHE_PRECISION` | backend | `8` | no | Coordinate rounding for the geocoding cache key. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_CACHE_TTL_SECONDS` | backend | `2592000` | no | How long a resolved address is cached. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_ENABLED` | backend | on unless `false` | no | Reverse-geocodes trip addresses. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_FALLBACK_PROVIDERS` | backend | `photon` | no | Providers tried when the primary fails. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_MAX_RETRIES` | backend | `2` | no | Retries per provider request. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_MAX_RUN_MS` | backend | `60000` | no | Time budget per geocoding run. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_MAX_TRIPS_PER_RUN` | backend | `5` | no | Trips resolved per run. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_NOMINATIM_URL` | backend | public Nominatim | no | Nominatim endpoint override. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_PHOTON_URL` | backend | public Photon | no | Photon endpoint override. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_POLL_INTERVAL_MS` | backend | `5000` | no | Gap between geocoding queue polls. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_PRIMARY_PROVIDER` | backend | `nominatim` | no | Provider asked first. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_RECENT_WINDOW_MINUTES` | backend | `60` | no | Trip recency considered per run. | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_REQUEST_DELAY_MS` | backend | `1100` | no | Delay between provider requests (usage policy). | `apps/backend/src/plugins/geocoding.ts` |
| `GEOCODING_REQUEST_TIMEOUT_MS` | backend | `8000` | no | Timeout per provider request. | `apps/backend/src/plugins/geocoding.ts` |
| `GHCR_REPO` | compose | none | yes, in production compose | Image repository production pulls from: `assettrackhq/routly` for the published images (set in `deploy/.env.example`), or your own registry. | `deploy/docker-compose.prod.yml` |
| `GRAFANA_ADMIN_PASSWORD` | compose | none | yes, with the `observability` profile (the Grafana container exits when it is empty, `routly_admin` or `change_me…`; the rest of the stack starts without it) | Grafana admin password, read when the Grafana volume is first created. Generate with `openssl rand -hex 24`. | `deploy/docker-compose.yml` |
| `GRAFANA_ADMIN_USER` | compose | `admin` | no | Grafana admin user. | `deploy/docker-compose.yml` |
| `HOST` | backend | `0.0.0.0` | no | Interface the backend binds. | `apps/backend/src/index.ts` |
| `INGEST_STALE_AFTER_SECONDS` | backend | `900` | no | Silence after which ingest health reports stale. | `apps/backend/src/plugins/ingestHealth.ts` |
| `JOB_RUNNER` | backend | on (off under `NODE_ENV=test`) | no | Set `false` on an instance that should serve requests only and leave `/v1/jobs` work to others; `true` forces it on in tests. | `apps/backend/src/plugins/jobRunner.ts` |
| `KEEP_FRAMES` | scripts | unset | no | `=1` keeps captured demo frames and the master video. | `scripts/record-demo.mjs` |
| `LOG_LEVEL` | backend | `info` in production, `debug` otherwise | no | Log verbosity. | `apps/backend/src/app.ts` |
| `LOG_PRETTY` | backend | on outside production | no | Human-readable log lines instead of JSON. | `apps/backend/src/app.ts` |
| `LOG_RAW_FIELDS` | backend | unset | no | Logs raw webhook field names for debugging ingest. | `apps/backend/src/services/ingest/processing.normalize.ts` |
| `LOG_RAW_VALUES` | backend | unset | no | Logs raw webhook values for debugging ingest. | `apps/backend/src/services/ingest/processing.normalize.ts` |
| `METRICS_TOKEN` | backend | unset (endpoint open to the port) | only behind a shared ingress | Bearer token required to scrape `/metrics`. | `apps/backend/src/plugins.ts` |
| `NODE_ENV` | backend | unset (logger metadata uses `development`) | no | Switches production behavior; unset does not enable development-only Prisma logging. | `apps/backend/src/app.ts` |
| `NOTIFY_EMAIL_THROTTLE_SECONDS` | backend | `900` | no | Minimum gap between emails to one person per category. | `apps/backend/src/services/notifications/email/config.ts` |
| `npm_package_version` | backend | unset; APP_VERSION takes priority, final fallback 0.0.0 | no | Package-manager version fallback for the logged application version. | `apps/backend/src/config/env.ts` |
| `OFFLINE_MONITOR` | backend | on outside test; in test only exact true; exact false disables | no | Runs background vehicle offline-status checks. | `apps/backend/src/config/env.ts` |
| `OFFLINE_THRESHOLD_MINUTES` | backend | `10` | no | Silence after which a vehicle reads offline. | `apps/backend/src/services/settings.ts` |
| `OIDC_ALLOW_SIGNUP` | backend | `false` | no | Lets SSO create accounts for unknown emails. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_CLIENT_ID` | backend | none | with `OIDC_ISSUER` (boot refused without) | OIDC client id. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_CLIENT_SECRET` | backend | none | with `OIDC_ISSUER` (boot refused without) | OIDC client secret. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_DEFAULT_ORGANIZATION_ID` | backend | none | with `OIDC_ALLOW_SIGNUP=true` | Organisation SSO-created users join. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_DEFAULT_ROLE` | backend | `USER` | no | Role SSO-created users get. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_DISCOVERY_URL` | backend | derived from the issuer | no | Discovery document override for non-standard providers. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_ISSUER` | backend | unset (SSO off) | only to enable SSO | Identity provider issuer; SSO is off unless set. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_PROVIDER_ID` | backend | `sso` | no | Callback path segment for the provider. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_PROVIDER_NAME` | backend | `Single sign-on` | no | Button label for the provider. | `apps/backend/src/lib/ssoConfig.ts` |
| `OIDC_SCOPES` | backend | `openid profile email` | no | Scopes requested from the provider. | `apps/backend/src/lib/ssoConfig.ts` |
| `PG_MODE` | scripts | same as `BACKUP_PG_MODE` detection | no | Resolved Postgres target the restore reports. | `scripts/lib/backup-common.sh` |
| `PGDATABASE` | scripts | connection default | no | Database the backup scripts dump. | `scripts/lib/backup-common.sh` |
| `PGHOST` | scripts | connection default | no | Host the backup scripts dump from in local mode. | `scripts/lib/backup-common.sh` |
| `PGPASSWORD` | scripts | none | only for local dumps needing it | Password the backup scripts dump with in local mode. | `scripts/lib/backup-common.sh` |
| `PGPORT` | scripts | connection default | no | Port the backup scripts dump from in local mode. | `scripts/lib/backup-common.sh` |
| `PGUSER` | scripts | connection default | no | User the backup scripts dump as in local mode. | `scripts/lib/backup-common.sh` |
| `PORT` | backend | `3001` | no | Port the backend listens on. | `apps/backend/src/index.ts` |
| `POSTGRES_DB` | compose | `routly` | no | Database the Postgres image creates. | `deploy/docker-compose.prod.yml` |
| `POSTGRES_HOST` | compose | `postgres` | no | Postgres host for the exporter in production. | `deploy/docker-compose.prod.yml` |
| `POSTGRES_PASSWORD` | compose | none | yes, in both full-stack compose files (compose refuses to start without it) | Postgres password. | `deploy/docker-compose.yml` |
| `POSTGRES_USER` | compose | `routly` | no | Postgres user. | `deploy/docker-compose.prod.yml` |
| `PUBLIC_URL` | backend, compose | unset (OAuth for agents off) | only to let AI agents connect | Public origin people open in a browser, with no path and `https` outside localhost, for example `https://fms.example.com`. Turns on the OAuth server: tokens are issued for `PUBLIC_URL/api`, the issuer is `PUBLIC_URL/api/auth` and discovery is `PUBLIC_URL/.well-known/oauth-*`. A value with a path or plain `http` on another host stops the boot. | `apps/backend/src/lib/oauth/config.ts` |
| `RATE_LIMIT_ALLOWLIST` | backend | unset | no | IPs skipped by rate limiting. | `apps/backend/src/plugins/rateLimit.ts` |
| `RATE_LIMIT_MAX` | backend | `100` | no | Requests allowed per window. | `apps/backend/src/plugins/rateLimit.ts` |
| `RATE_LIMIT_WINDOW` | backend | `1 minute` | no | Window the request cap applies to. | `apps/backend/src/plugins/rateLimit.ts` |
| `RBAC_UNGRANTED_USER_ACCESS` | backend | deny by default | no | `=organization` lets an ungranted `USER` see the whole fleet during migration. | `apps/backend/src/lib/rbac/accessControl.ts` |
| `REDIS_HOST` | backend | `localhost` | no | Redis host when no full URL is given. | `apps/backend/src/plugins.ts` |
| `REDIS_MOCK` | backend tests | mock on in tests | tests only | Anything but `false` keeps the fake Redis client in tests. | `apps/backend/src/plugins/redis/index.ts` |
| `REDIS_PASSWORD` | backend | none | yes, in both full-stack compose files (compose refuses to start without it) | Redis password. | `apps/backend/src/plugins.ts` |
| `REDIS_PORT` | backend | `6379` | no | Redis port when no full URL is given. | `apps/backend/src/plugins.ts` |
| `REDIS_URL` | backend | unset | no | Full Redis URL; overrides host, port and password. | `apps/backend/src/plugins.ts` |
| `REPORT_RESULT_RETENTION_DAYS` | backend | 7; Number conversion, finite positive values rounded up | no | Retention period for report result payloads; organisation settings take priority. | `apps/backend/src/config/env.ts` |
| `RESPONSE_CHECK` | backend | on outside production unless exact `false` | no | Contract checks on responses; always off in production. | `apps/backend/src/plugins/responseCheck.ts` |
| `RETENTION_ENABLED` | backend | `false` | only to delete old rows | Turns scheduled deletion of old rows on. | `apps/backend/src/services/retention.ts` |
| `ROUTLY_ADMIN_ROOT` | scripts | `/var/www/admin.routly.app` | no | Directory nginx serves the console from on the deploy host. | `deploy/ship-admin.sh` |
| `ROUTLY_ADMIN_URL` | scripts | `https://admin.routly.app` | no | Public address `deploy/ship-admin.sh` checks after the copy. | `deploy/ship-admin.sh` |
| `ROUTLY_API_KEY` | packages | none | to use the SDK against a real backend | API key the TypeScript SDK authenticates with. | `packages/sdk/src/client.ts` |
| `ROUTLY_HOST` | scripts | none | to ship the console | Host `deploy/ship-admin.sh` ships the console to; the script refuses to run without it. | `deploy/ship-admin.sh` |
| `ROUTLY_SSH` | scripts | `ssh` | no | Command that opens a session on the deploy host; `tailscale ssh` for a tailnet host. | `deploy/ship-admin.sh` |
| `ROUTLY_USER` | scripts | `root` | no | Login on the deploy host. | `deploy/ship-admin.sh` |
| `SECRETS_MASTER_KEY` | backend | none | only to store partner tokens | Encrypts partner provider tokens at rest; storing without it answers `503`. | `apps/backend/src/lib/crypto/secretBox.ts` |
| `SKIP_ADMIN_CHECK` | backend | `false` | dev and test only | Bypasses admin guards. Hard-ignored in production. | `apps/backend/src/plugins/tenant.ts` |
| `SKIP_AUTH` | backend | `false` | dev and test only | Bypasses authentication. Hard-ignored in production. | `apps/backend/src/plugins/auth.ts` |
| `SMTP_FROM` | backend | falls back to `SMTP_USER` | no | Sender address for notification and report mail. | `apps/backend/src/plugins/mailer.ts` |
| `SMTP_HOST` | backend | unset (email off) | to send any email | SMTP host. Empty leaves email off. | `apps/backend/src/plugins/mailer.ts` |
| `SMTP_PASSWORD` | backend | none | with `SMTP_HOST`, when the server needs it | SMTP password. | `apps/backend/src/services/notifications/email/config.ts` |
| `SMTP_PORT` | backend | `587` | no | SMTP port; `465` implies implicit TLS. | `apps/backend/src/services/notifications/email/config.ts` |
| `SMTP_SECURE` | backend | true when the port is `465` | no | Forces or disables implicit TLS. | `apps/backend/src/services/notifications/email/config.ts` |
| `SMTP_USER` | backend | unset | with `SMTP_HOST`, when the server needs it | SMTP login. | `apps/backend/src/services/notifications/email/config.ts` |
| `STORAGE_DIR` | backend | storage under process.cwd(); empty string retained | no | Private maintenance attachment storage directory. | `apps/backend/src/config/env.ts` |
| `SYNC_ORG_SLUG` | backend scripts | `default` | no | Organisation the Flespi sync writes vehicles to. | `apps/backend/scripts/sync-flespi-vehicles.ts` |
| `TAG` | compose | `latest` | no | Image tag production pulls. | `deploy/docker-compose.prod.yml` |
| `TELEMETRY_BACKEND` | backend | `clickhouse` in code; `postgres` in `deploy/docker-compose.yml` and `deploy/.env.example` | no | Telemetry store. Switching does not migrate stored points. | `apps/backend/src/plugins/clickhouse/index.ts` |
| `TRACCAR_API_TOKEN` | backend | none | only to send Traccar commands | Token for the Traccar REST API. | [`fleet-telematics-engine/src/ingest/providers/traccar/commands.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/traccar/commands.ts) |
| `TRACCAR_MILEAGE_SOURCE` | backend | Traccar default (`totalDistance`) | no | Odometer field read from Traccar payloads. | [`fleet-telematics-engine/src/ingest/providers/traccar/config.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/traccar/config.ts) |
| `TRACCAR_SPEED_UNIT` | backend | knots (converted by the provider) | no | Speed unit in Traccar payloads; set `kmh` when the gateway already converts. | [`fleet-telematics-engine/src/ingest/providers/traccar/config.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/traccar/config.ts) |
| `TRACCAR_TIME_SOURCE` | backend | `fixTime` (GPS fix) | no | Message time source: fix or device clock. | [`fleet-telematics-engine/src/ingest/providers/traccar/config.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/traccar/config.ts) |
| `TRACCAR_URL` | backend | unset (provider offers no commands) | only to send Traccar commands | Traccar REST base URL. | [`fleet-telematics-engine/src/ingest/providers/traccar/commands.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/traccar/commands.ts) |
| `TRACCAR_WEBHOOK_SECRET` | backend | none | to accept Traccar webhooks | Secret Traccar payloads are checked against. | [`fleet-telematics-engine/src/ingest/providers/traccar/index.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/providers/traccar/index.ts) |
| `TRUST_PROXY` | backend | loopback, link-local and private peers | no | Which peers may set `X-Forwarded-For`. `false` trusts nothing. | `apps/backend/src/lib/trustProxy.ts` |
| `VITE_API_URL` | frontend and admin | `http://localhost:3001` (empty in demo mode) | no | Backend base URL, inlined at build time. Empty means same-origin for the demo. | `apps/frontend/src/lib/api/transport.ts` |
| `VITE_DEMO` | frontend | unset (`true` in the demo build) | no | Serves the app on mock data with no backend. | `apps/frontend/src/components/layout/Sidebar.tsx` |
| `VITE_DISABLE_AUTH` | frontend | unset | dev and e2e only | `=1` skips sign-in. Ignored in production builds. | `apps/frontend/src/lib/authMode.ts` |
| `WEBHOOK_ALLOW_PRIVATE_TARGETS` | backend | `false` | no | Disables the SSRF guard for webhook targets. Only for trusted networks. | `apps/backend/src/services/webhooks/urlGuard.ts` |
| `WEBHOOK_BACKOFF_CAP_MINUTES` | backend | `60` | no | Ceiling for webhook retry backoff. | `apps/backend/src/plugins/webhooks.ts` |
| `WEBHOOK_BUFFER_BLOCK_MS` | backend | `5000` | no | How long the buffer worker blocks waiting for stream entries. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_CONSUMER` | backend | `<hostname>:<pid>` | no | Consumer name the buffer worker takes the lock under. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_ENABLED` | backend | `false` | no | Decouples webhook receipt from processing through a Redis stream. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_GROUP` | backend | `webhook-workers` | no | Redis consumer group for the buffer. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_LOCK_KEY` | backend | `webhook:worker:lock` | no | Lock key for the single buffer worker. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_LOCK_TTL_MS` | backend | `15000` | no | Time to live of the buffer worker lock. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_MAX_STREAM_LENGTH` | backend | `100000` | no | Stream cap, and the backlog threshold at which receipt answers `503`. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_READ_BATCH` | backend | `128` | no | Entries the buffer worker drains per read. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_RECLAIM_MIN_IDLE_MS` | backend | `60000` | no | Idle time after which pending buffer entries are reclaimed. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_BUFFER_STREAM` | backend | `webhook:messages` | no | Redis stream key for buffered webhooks. | `apps/backend/src/plugins/webhookBuffer/index.ts` |
| `WEBHOOK_MAX_ATTEMPTS` | backend | `6` | no | Delivery attempts before a webhook goes to the dead letter. | `apps/backend/src/plugins/webhooks.ts` |
| `WEBHOOK_RATE_LIMIT_MAX` | backend | `1000` | no | Request cap for webhook endpoints per window. | `apps/backend/src/plugins/rateLimit.ts` |
| `WEBHOOK_SWEEP_BATCH_SIZE` | backend | `50` | no | Deliveries the sweeper takes per pass. | `apps/backend/src/plugins/webhooks.ts` |
| `WEBHOOK_SWEEP_INTERVAL_MS` | backend | `30000` | no | Gap between sweeper passes. | `apps/backend/src/plugins/webhooks.ts` |
| `WEBHOOK_SWEEPER_ENABLED` | backend | on unless `false` (off in tests) | no | Background sweeper retries pending webhook deliveries. | `apps/backend/src/plugins/webhooks.ts` |
| `WEBHOOK_TIMEOUT_MS` | backend | `10000` | no | Timeout per webhook delivery attempt. | `apps/backend/src/plugins/webhooks.ts` |

## Test-only variables

Read only by tests. Not set in any deployment.

| Name | Purpose | Read in |
|---|---|---|
| `TZ` | Pins the timezone for day-boundary tests. | `apps/frontend/src/app/dashboard/hooks/today.test.ts` |
| `DEBUG_PRISMA` | Extra Prisma logging while debugging tests. | `apps/backend/.env.example` |
| `RUN_INTEGRATION_TESTS` | Gates the integration suite. | `apps/backend/.env.example` |
| `TEST_DATABASE_URL` | Database the integration suite runs against. | `apps/backend/.env.example` |

## Source files

- `.env.example`
- `apps/backend/.env.example`
- `apps/frontend/.env.example`
- `apps/frontend/.env.demo`
- `apps/admin/.env.example`
- `apps/mobile/.env.example`
- `deploy/docker-compose.yml`
- `deploy/docker-compose.prod.yml`
- `apps/backend/src/`
- `scripts/`

## Related

- [Configuration](../self-hosting/configuration.md)
- [Scripts](./scripts.md)
- [Quickstart](../getting-started/quickstart.md)
