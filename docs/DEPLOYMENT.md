# Deployment and recovery operations

This document covers deployment boundaries, public-data performance controls, background backups, observability, release gates, and staging recovery. It does not claim that a production host, managed database, TLS endpoint, object store, monitoring destination, edge provider, or cloud account has been configured for this repository.

## Production service boundary

The current schema head is `0016_contact_message_replies`; run `alembic upgrade head` before deploying this version. Migrations `0010_admin_control_center_lifecycle` through `0016_contact_message_replies` add recoverable-delete metadata, editable site content/version history, Gallery tables, encrypted personal-data storage and audit chaining, session rotation/password resets, idempotent public form submissions, and persisted administrator contact replies with email delivery state. Before every production migration, create and verify fresh encrypted PostgreSQL and media backups outside the live database/media volumes, record their checksums, and use the explicit migration step below; the Compose migration command does not create backups automatically. The static/API public surfaces return branded 404/500 HTML for browser page requests and keep API errors as JSON.

The Contact Inbox stores each administrator reply before queueing email delivery. Keep the existing Celery worker running and provide the approved STARTTLS SMTP settings to both the API and worker using the deployment's secret mechanism. A reply is marked **Sent** only after SMTP accepts it; transient failures are retried by Celery and terminal failures remain visible as **Failed** for an authorized manual retry. SMTP credentials are never returned by settings APIs. If queueing is unavailable, the saved reply remains recorded and the API reports the delivery problem.

- The API image includes the allowlisted canonical public site and serves it at `/` alongside `/api/*`; a separate static host or Next.js deployment remains optional. Do not expose Python's `serve.py` as the production web server.
- The optional `platform/compose.yaml` Next.js surface uses the same API image and requires the same explicit migration step before startup: `docker compose --file platform/compose.yaml run --rm api alembic upgrade head`. Its API readiness check gates the web service; its app image tag is `PLATFORM_API_IMAGE`.
- Use managed PostgreSQL and authenticated TLS Redis, set production secrets through the platform's secret manager, and restrict API/database/cache ingress to required services.
- Set `FORWARDED_ALLOW_IPS` to the exact reverse-proxy IPs or the narrowest necessary CIDRs. Uvicorn uses this allowlist to honor `X-Forwarded-For` and derive the client address used by API rate limits; production startup rejects missing, malformed, wildcard, or all-address trust. Ensure the edge proxy overwrites or safely appends `X-Forwarded-For`, and block direct access that bypasses it. Never trust arbitrary client-supplied forwarding headers.
- Build the image from the repository root with `docker build --file backend/Dockerfile --tag <registry>/itclub-api:<release> .`; the Docker Compose and CI configurations use this same root context. The image starts Uvicorn without applying migrations automatically; deploy the candidate image and explicitly run `docker compose run --rm api alembic upgrade head` before updating application services. This keeps rollback limited to application images and prevents implicit schema downgrades.
- Use `/api/health/live` for process liveness and `/api/health/ready` (or its compatibility alias `/api/health`) for database/Redis readiness. The Docker health check uses readiness. Keep the API, database, Redis, and media volume off public networks except for the intended HTTPS entry point.
- The API enforces request-body caps before parsing: 16 KiB for public form submissions, 4 KiB for admin login, 64 KiB for other API mutation requests, 5 MiB plus multipart overhead for a single media upload, and 10 gallery images at up to 5 MiB each plus multipart overhead. Configure reverse-proxy limits as an additional ingress safeguard, and test that its limits permit the documented API caps.
- Cookie-authenticated admin writes and logout require a valid double-submit CSRF token and an exact `Origin` present in `CORS_ORIGINS`; login and public form submissions also reject missing/untrusted browser origins. Configure every trusted browser origin explicitly and do not weaken the check to accept missing origins.
- The `0002_rbac_accounts` migration adds database-backed Admin/Member accounts and owner-scoped Member drafts; `0003_argon2id_password_hashes` widens the account hash column; `0004_record_status_lifecycles` normalizes legacy record statuses; `0005_membership_email_guards` reserves normalized emails for new applications while preserving old duplicate rows; `0006_site_settings` adds the dedicated footer settings table; `0007_admin_totp_mfa` adds Admin TOTP enrollment state; and `0008_backup_runs` adds idempotent backup task state. Back up first and run `alembic upgrade head` through the controlled migration step before serving new code. New account passwords use Argon2id; legacy PBKDF2 hashes upgrade on successful login. Account suspension/password reset/MFA reset revokes sessions.
- Keep `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_TOTP_SECRET`, and a 64+ hexadecimal-character random `APP_SECRET` in the platform secret manager. Generate `ADMIN_TOTP_SECRET` as at least 20 random bytes encoded as unpadded Base32; enroll the environment-managed Super Admin with an authenticator before production startup. Super Admin creates database Admins through Users & Roles and shares each one-time setup secret with that Admin through a separate trusted channel; the app stores a derived enrollment value, not the displayed seed. Admin login is blocked until enrolled, and MFA reset rotates the seed and revokes sessions. Rotating `APP_SECRET` invalidates sessions and derived Admin TOTP keys; re-enroll the Super Admin and reset Admin MFA afterward. The Super Admin account remains environment-managed; Admin and Member permissions remain server-enforced allowlists.
- The Super Admin configures Facebook, Instagram, Discord, and hosted newsletter signup destinations in Admin Console → Site settings. Only validated HTTPS destinations are exposed publicly; the site does not collect newsletter email addresses. Keep unset links blank and review the configured external destinations as part of release checks.
- Set `PUBLIC_SITE_URL` to the canonical public HTTPS origin so the API-generated `/sitemap.xml` uses the deployment’s public host. Keep `MEDIA_DIR` on persistent storage shared by all API replicas and backup workers; the Gallery uses the existing media backup/restore utilities and does not store image bytes in the database.

## Public reads, pagination, and request bounds

- Redis caches only allowlisted public events, published content projections, and sanitized footer settings. Admin responses, authenticated data, and submissions are never cached. Defaults are `PUBLIC_EVENTS_CACHE_TTL_SECONDS=30`, `PUBLIC_CONTENT_CACHE_TTL_SECONDS=60`, and `PUBLIC_SITE_SETTINGS_CACHE_TTL_SECONDS=60`; each is bounded from 1 to 3600 seconds. A cache outage falls back to the database; Redis-backed rate limits keep their existing fail-closed behavior.
- Successful event/content/site-settings writes invalidate the relevant public cache entries. Admin record lists use stable `(created_at, id)` ordering and bounded `page`, `page_size` (maximum 100), `search` (maximum 120 characters), and type-specific status filters. CSV export remains complete and is not constrained by list pagination.
- Database defaults are pool size 5, max overflow 2, pool wait 5 seconds, connection timeout 5 seconds, SQL statement timeout 15 seconds, and idle transaction timeout 30 seconds. Configure `DATABASE_POOL_SIZE`, `DATABASE_MAX_OVERFLOW`, `DATABASE_POOL_TIMEOUT_SECONDS`, `DATABASE_CONNECT_TIMEOUT_SECONDS`, `DATABASE_STATEMENT_TIMEOUT_MS`, and `DATABASE_IDLE_TRANSACTION_TIMEOUT_MS` from the measured DB connection budget; multiply per-process settings by API/worker replica counts before scaling.
- `API_REQUEST_TIMEOUT_SECONDS` defaults to 30 seconds and is bounded from 1 to 120. Keep the existing browser API timeout unchanged until latency measurements justify a different value. Configure reverse-proxy connect/read/write timeouts to fit within the selected application limit; the repository cannot set a provider edge timeout without the edge provider.

## Celery backups and shared storage

- The root and `platform/compose.yaml` stacks use a dedicated `celery-broker` Redis distinct from `REDIS_URL`. The local broker has AOF persistence, `appendfsync everysec`, a persistent Compose volume, and `noeviction`; it is a development topology, not a production durability/HA guarantee. Production `CELERY_BROKER_URL` must be a separate authenticated TLS `rediss://` endpoint from the cache/rate-limit Redis, configured with ACLs, persistence/HA, monitoring, and a tested recovery policy.
- A worker service runs the existing verified `backup_postgres.py` and `backup_media.py` utilities with task IDs derived from deterministic daily idempotency keys, bounded retries/backoff, a 2-hour hard limit, a 3-hour Redis visibility timeout, and late acknowledgement. Duplicate delivery checks database state and reuses a complete verified archive rather than overwriting it. The worker mounts shared media read-only and writes encrypted output only to `BACKUP_OUTPUT_DIR`, which must be private persistent storage outside `MEDIA_DIR` and the public site tree.
- `BACKUP_SCHEDULE_ENABLED` defaults to `false`. To run local scheduled tasks, set a valid age public recipient, `BACKUP_OUTPUT_DIR`, and `BACKUP_RETENTION_DAYS` (1–3650), then start exactly one scheduler with `docker compose --profile ops up -d scheduler`. Root Compose schedules PostgreSQL at 02:00 UTC, media at 02:30 UTC, retention at 03:00 UTC, and stale-queued-job recovery every five minutes. The scheduler has a fixed container name to prevent accidental horizontal duplication. The platform stack uses the equivalent `PLATFORM_BACKUP_*` variables. Do not start a scheduler until the age recipient, private destination, and retention policy are approved.
- Local `.env.example` files include required placeholders; copy the root and backend examples to ignored `.env` files and supply unique passwords/secrets. In production, set `BACKUP_AGE_RECIPIENT`, `BACKUP_OUTPUT_DIR`, `BACKUP_RETENTION_DAYS`, and `BACKUP_SCHEDULE_ENABLED=true` through a secret/config manager. The age recipient is public-key material; never supply the private identity to the API, scheduler, or worker.
- Redis broker, PostgreSQL, media, backups, Prometheus, Grafana, and Beat state use separate named volumes in local Compose. Production API replicas and backup workers must mount the same shared persistent media store, and the backup destination must be a separate restricted persistent target. Select provider-native storage before horizontal scaling; local named volumes are not shared across hosts.
- Task rows contain kind, status, deterministic ID, private relative artifact path, ciphertext digest/size, and exception class only. They are not exposed by a public/admin endpoint. Successful artifacts are retained for `BACKUP_RETENTION_DAYS`; the cleanup task deletes only known archive/partial names beneath its private task directory and marks rows expired. The repository does not upload archives off-host.

## Logs, traces, metrics, and alerts

- API and worker logs are structured JSON and include a generated request ID, trace/span IDs where available, route templates rather than raw URL paths, status/duration, task ID/name, and exception class. Request bodies, cookies, authorization headers, form contents, SQL parameters, Redis keys/commands, task arguments, exception text, and tracebacks are not emitted. Uvicorn access logging is disabled. A redacting span exporter strips sensitive URL/header/parameter/resource attributes and Redis statements before OTLP export.
- Set `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_PROTOCOL`, `OTEL_EXPORTER_OTLP_TIMEOUT`, and `OTEL_TRACES_SAMPLER_ARG`. Local Compose sends OTLP/HTTP to its private collector and stores metrics in Prometheus; the collector's debug trace/log exporter is for local development only. Production must choose a secured collector/backend, TLS/authentication, retention, access policy, and notification destination before enabling export.
- Local Grafana and Prometheus bind to loopback at `http://127.0.0.1:13001` and `http://127.0.0.1:19090`; set a non-default `GRAFANA_ADMIN_PASSWORD` (or `PLATFORM_GRAFANA_ADMIN_PASSWORD`). The provisioned IT Club dashboard includes p95/p99 latency, 5xx ratio, public cache hit ratio, pool utilization, queue depth/age, backup freshness, and task outcomes. Alert rules cover 5xx ratio, zero cache hits while requests exist, pool pressure, queue depth/age, backup task failures, and stale backups. Alert notification delivery is not configured.
- No p95/p99 SLO threshold is hard-coded: capture representative load-test baselines, select an owner-approved target, then configure the p95/p99 alert threshold and duration in `backend/monitoring/alert_rules.yml`. No request/response payloads should be enabled in auto-instrumentation.

## PostgreSQL backup creation

`backend/scripts/backup_postgres.py` uses the `DATABASE_URL` already provided by the process environment or secret manager. It requires PostgreSQL client tools (`pg_dump` and `pg_restore`) and the `age` encryption utility on `PATH`, plus an age public recipient in `BACKUP_AGE_RECIPIENT`. It accepts the SQLAlchemy PostgreSQL URL used by the API. Database passwords are passed to libpq through the child process environment, never as command-line arguments or printed output; the age subprocess does not inherit database credentials.

Create an age identity on a protected operator machine and store its private identity separately from the backup destination. Keep the private identity offline or in an approved secrets vault; only the public recipient is supplied to the backup process. Losing the private identity makes backups encrypted to it unrecoverable.

```powershell
age-keygen -o 'D:\restricted\backup-identity.txt'
$env:BACKUP_AGE_RECIPIENT = (& age-keygen -y 'D:\restricted\backup-identity.txt').Trim()
```

Run the command from the project root using an environment that already has the production database URL securely injected and `BACKUP_AGE_RECIPIENT` set:

```powershell
$python = '.\backend\.venv\Scripts\python.exe'
& $python 'backend\scripts\backup_postgres.py' '--output-dir' 'D:\restricted\itclub-backups'
```

Replace the example directory with a private destination on a separate backup volume or controlled operator host. Do not place backups in the repository, the web root, or the database/media container volumes. The command creates a PostgreSQL custom-format archive, verifies it with `pg_restore --list`, encrypts it to the configured age recipient, then atomically publishes a `.dump.age` file without replacing an existing destination and prints its path, byte size, and SHA-256 digest of the ciphertext. Plaintext and partial files are removed on success or failure; on Windows, the backup directory's inherited ACL must still restrict access while the temporary dump exists. The standalone script does not upload or retain backups; the optional Celery retention task described below handles expiration only when its scheduler and private persistent destination are explicitly configured. Keep the private age identity separate from the archive. The archive contains personal submissions and administrator session/audit data, so treat it as sensitive production data.

For deployment, install PostgreSQL client tools compatible with the database server. Use a least-privilege backup account with read access to the application database and required sequences; do not use the database superuser merely for convenience. Supply connection options such as `sslmode=verify-full` in the secret-managed URL where supported by the provider.

For a staging restore, compare the encrypted archive's SHA-256 with the independently recorded backup output, decrypt into a restricted staging directory, and use only a newly created disposable database. Configure `PGHOST`, `PGPORT`, `PGUSER`, and `PGPASSWORD` for the staging database through the operator's secret mechanism before running `pg_restore`:

```powershell
$backup = 'D:\restricted\itclub-backups\itclub-postgres-<timestamp>-<id>.dump.age'
$recordedSha256 = '<independently-recorded-ciphertext-sha256>'
if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash.ToLowerInvariant() -ne $recordedSha256) { throw 'Backup digest mismatch.' }
$plainDump = 'D:\restricted\restore-drills\itclub.dump'
try {
    age --decrypt --identity 'D:\restricted\backup-identity.txt' --output $plainDump $backup
    if ($LASTEXITCODE -ne 0) { throw 'age decryption failed.' }
    pg_restore --list $plainDump
    if ($LASTEXITCODE -ne 0) { throw 'The decrypted PostgreSQL archive is unreadable.' }
    pg_restore --exit-on-error --no-owner --no-acl --dbname 'itclub_restore' $plainDump
    if ($LASTEXITCODE -ne 0) { throw 'The staging restore failed.' }
} finally {
    Remove-Item -LiteralPath $plainDump -Force -ErrorAction SilentlyContinue
}
```

Create the restore directory with restrictive ACLs on an encrypted or otherwise protected staging volume. File deletion is not guaranteed secure erasure on modern filesystems; never decrypt onto a shared or production volume. Confirm expected tables, row counts, application health, and a representative read-only workflow before disposing of the staging database.

## Media archive creation

`backend/scripts/backup_media.py` archives and age-encrypts the FastAPI upload directory. It requires `age` on `PATH` and the `BACKUP_AGE_RECIPIENT` public recipient used for the PostgreSQL backups. Supply the actual directory through `--media-dir` or `MEDIA_DIR` and choose an access-controlled `--output-dir` outside the media volume. Set the public recipient in the operator shell (do not put the private identity in the backup environment):

```powershell
$env:BACKUP_AGE_RECIPIENT = (& age-keygen -y 'D:\restricted\backup-identity.txt').Trim()
```

For a host-mounted production media directory, run from the project root:

```powershell
$python = '.\backend\.venv\Scripts\python.exe'
& $python 'backend\scripts\backup_media.py' '--media-dir' 'D:\private\itclub-media' '--output-dir' 'D:\restricted\itclub-backups'
```

The path `D:\private\itclub-media` is an example; it must be the same persistent directory used by the API, not an empty substitute. The API image installs the `age` CLI for these operator-run backups. For the repository's Docker Compose volume, the following command mounts a separate host backup directory at `/backups`:

```powershell
$backupDir = 'D:\restricted\itclub-backups'
docker compose run --rm --no-deps --env BACKUP_AGE_RECIPIENT --volume "${backupDir}:/backups" api python 'scripts/backup_media.py' '--media-dir' '/app/media' '--output-dir' '/backups'
```

The command accepts only regular files with the API's generated 32-character lowercase-hex names and `.png`, `.jpg`, or `.webp` extensions, rejects symlinks, subdirectories, unexpected entries, invalid image signatures, files over 5 MiB, more than 10,000 files, or more than 1 GiB total, and refuses an output directory inside the media directory. It writes and verifies a temporary `media/` tar archive plus a JSON manifest, encrypts it to the configured public recipient, then atomically publishes an `.tar.gz.age` ciphertext without replacing an existing destination and reports its size and SHA-256. Plaintext and partial files are removed on success or failure; the digest is of the ciphertext and should be recorded independently. A newly created output directory and temporary files use restrictive Unix permissions; on Windows, configure and verify restrictive ACLs on the backup directory because the plaintext archive exists there briefly. Keep the private identity separate from the backup destination. The standalone utility does not upload or retain archives; scheduled worker retention applies only if explicitly configured.

Pause media uploads during the backup or use a consistent storage snapshot: this command detects changes to files it is reading, but it does not coordinate a snapshot with new uploads or the database backup. Store the reported archive digest separately from the archive.

## Media restore staging

`backend/scripts/restore_media.py` verifies the encrypted archive against the independently recorded ciphertext SHA-256 before running `age --decrypt` with the supplied private identity. It then checks the complete manifest and each file digest, rejects unsafe tar members and image-signature mismatches, and writes only to a new directory. It refuses to overwrite an existing destination and removes the files and directory it created if validation fails. Legacy unencrypted `.tar.gz` archives remain readable. The supported bounds are 10,000 files, 5 MiB per file, 1 GiB total uncompressed media, a 1 GiB plus 16 MiB decrypted archive, and a further 64 KiB ciphertext overhead. Windows operators must protect both the archive and staging directory with appropriate ACLs; decrypted temporary data is created beside the encrypted archive and removed when restore finishes.

Use the digest obtained independently from the backup output or a separately protected record; do not copy it from an untrusted archive location. Restore to a new, isolated staging path, never directly to the live `MEDIA_DIR`. Create the temporary directory first with restrictive ACLs; it holds the decrypted archive briefly:

```powershell
$python = '.\backend\.venv\Scripts\python.exe'
$archive = 'D:\restricted\itclub-backups\itclub-media-20261224T162900Z-<id>.tar.gz.age'
$expectedSha256 = Read-Host 'Enter the independently recorded archive SHA-256'
$staging = 'D:\restricted\restore-drills\media-restore-20261224'
$temporaryDirectory = 'D:\restricted\restore-drills\decrypted-temp-20261224'
New-Item -ItemType Directory -Path $temporaryDirectory | Out-Null
& $python 'backend\scripts\restore_media.py' '--archive' $archive '--sha256' $expectedSha256 '--identity' 'D:\restricted\backup-identity.txt' '--temporary-dir' $temporaryDirectory '--destination' $staging
```

The destination must not already exist. Review the returned path and file count, confirm the restored media against the relevant database backup, and use the deployment's controlled process to promote files only after the staging drill passes. The utility does not replace live media, modify database rows, or perform automatic promotion. For Docker deployments, mount the ciphertext and identity read-only, and mount separate restricted writable directories for decrypted temporary data and staging output; pass the temporary directory with `--temporary-dir`. Do not mount the live media volume as the restore destination.

## Restore and recovery drill

Archive listing verifies format/readability, **not** that a complete restore works. Schedule restore drills into an isolated, disposable staging PostgreSQL instance using the same major PostgreSQL version (or a planned upgrade target), and never point a drill at production. Use `pg_restore --exit-on-error --no-owner --no-acl` against a newly created empty staging database; verify expected tables, row counts, application health, and a representative read-only workflow before disposing of the drill database. Record the backup identifier, checksum, restore duration, and observed recovery-point/recovery-time objectives. Keep the original archive unchanged during a drill.

The media restore utility provides checksum-verified staging, not live promotion. Do not extract an unverified archive directly over a live media directory. Test restoring media and the database together; the Celery retention task does not provide live promotion or a tested recovery-time guarantee.

## Release checks

- CI runs backend tests/audits, static and Next.js frontend lint/typecheck/tests/builds, Docker image builds, Compose integration startup, and Playwright Chromium journeys at 360, 768, and 1440 px. The Admin browser flow runs only when CI supplies its temporary test credentials.
- Run `python scripts/release_smoke.py` inside the API container after a candidate deploy; it checks liveness, DB/Redis readiness, and sanitized public events/site-settings projections without printing response data. Verify `/api/health/ready` from the edge and representative public/Admin journeys before accepting traffic.
- For a Compose VM rollout, publish immutable image tags and run `python backend/scripts/deploy_compose.py --image registry.example.org/itclub/api:<candidate> --previous-image registry.example.org/itclub/api:<last-good> --env-file .env`. The helper pulls the candidate, applies `alembic upgrade head` as a forward-only migration, updates API/worker (and an active/enabled scheduler), waits for container health, and runs the API smoke check. If candidate health or smoke fails, it re-pulls and restores the previous application image, then rechecks health/smoke; it never runs `alembic downgrade`. Docker registry credentials and Compose environment values must already be configured on the VM.
- Keep schema changes expand/contract and backward-compatible with the previous image because a rollback intentionally preserves the migrated database. A migration failure leaves the running application image unchanged; an unsuccessful previous-image health check exits with a failure for operator intervention.
- Validate production environment variables and exact public HTTPS origins; never commit `.env` files or backup archives. The Compose helper is for the repository's Compose VM target only; managed-host provider deployments need their own equivalent health-gated image rollback integration.
- No production host, edge/CDN, or managed telemetry destination was exercised. Configure Brotli and reverse-proxy timeouts at the selected HTTPS edge. Use measured P95/P99 baselines to choose latency alert thresholds before enabling paging; no threshold is hard-coded here.
- Confirm database, separate TLS/ACL-protected Celery broker, cache/rate-limit Redis, shared media, encrypted backup destination, retention, alert notification routing, and restore ownership before accepting real member data.
- No cloud deployment, live production backup, or restore drill was run as part of this repository change.