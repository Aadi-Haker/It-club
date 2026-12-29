# Production runbook (provider and domain not selected)

The hosting provider, budget, and domain are still undecided. This repository now includes a production Compose shape and a placeholder `.env.production.example`; neither is deployable until every marker is replaced, the privacy notice and retention period are approved, and an operator has exercised the restore procedure. The canonical production surface is the existing static site served by the FastAPI image. `frontend/` and `platform/` are optional Next.js surfaces and are not required for this site.

## 1. Choose the service and DNS boundary

Choose a host that supports immutable container images, outbound TLS to PostgreSQL/Redis/OTel, persistent shared media and backup volumes, scheduled Celery, and operator restore access. Decide a public domain, data region, budget, data-protection contact, retention periods, backup expiry, alert recipient, and recovery objectives with the school. Do not collect real submissions until those decisions are recorded and the privacy draft is approved.

Build and publish an immutable API image from the repository root:

```powershell
docker build --file backend/Dockerfile --tag registry.example.net/it-club/api:<release> .
docker push registry.example.net/it-club/api:<release>
```

Replace the example registry and tag with the selected provider's immutable release identifier. Never use `latest` for a rollout that must be rolled back predictably.

## 2. DNS, HTTPS, and reverse proxy

Point the chosen domain to the edge/reverse proxy, issue a valid TLS certificate, and redirect HTTP to HTTPS. Keep the API bound to host loopback (`127.0.0.1:18001` in the provided production Compose file); expose only the proxy's HTTPS listener. The proxy must overwrite client-supplied forwarding headers and set its own `X-Forwarded-For`, `X-Forwarded-Proto`, and `Host` values. Set `FORWARDED_ALLOW_IPS` to the exact proxy source address as observed by the container; do not guess or trust all addresses. Block direct public access to the API port. The API also returns a permanent HTTPS redirect for cleartext application requests, using the configured HTTPS CORS origin rather than the untrusted request `Host`; only internal health endpoints are exempt. Confirm the proxy's forwarded scheme is trusted only from that proxy, or the API will treat valid TLS requests as HTTP.

Example Nginx shape for a same-host proxy (certificate paths and hostname are placeholders):

Keep Uvicorn's `--no-access-log` setting from `backend/Dockerfile`. The custom Nginx format below deliberately omits client IP, referer, and user-agent; it masks signed-token paths before logging. Never use the default combined format or log `X-ITClub-Admin-Gate`.

```nginx
# Add these directives inside nginx's http { } context.
map $request_uri $itclub_safe_uri {
    default $request_uri;
    ~^/api/(?:admin/export/download|admin/media/download|super-admin/audit/export/download)/[^?]+(?:\?.*)?$ /api/private-download/[redacted];
}
log_format itclub_safe '$time_iso8601 "$request_method $itclub_safe_uri $server_protocol" $status $body_bytes_sent';

server {
    listen 80;
    server_name REPLACE_WITH_PUBLIC_DOMAIN;
    return 308 https://REPLACE_WITH_PUBLIC_DOMAIN$request_uri;
}

server {
    listen 443 ssl;
    server_name REPLACE_WITH_PUBLIC_DOMAIN;
    ssl_certificate /etc/letsencrypt/live/REPLACE_WITH_PUBLIC_DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/REPLACE_WITH_PUBLIC_DOMAIN/privkey.pem;
    client_max_body_size 55m;
    access_log /var/log/nginx/itclub-access.log itclub_safe;

    location / {
        proxy_pass http://127.0.0.1:18001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host $host;
        proxy_connect_timeout 5s;
        proxy_read_timeout 35s;
        proxy_send_timeout 35s;
    }

    # Keep Admin UI and API routes behind the school's allowlist or VPN.
    # Overwrite, never forward, any client-supplied gate header.
    location ~ ^/(admin(?:/|$)|api/(?:auth|admin|super-admin|member)(?:/|$)) {
        allow REPLACE_WITH_TRUSTED_ADMIN_CIDR;
        deny all;
        proxy_pass http://127.0.0.1:18001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-ITClub-Admin-Gate "REPLACE_WITH_ADMIN_GATE_TOKEN";
        proxy_connect_timeout 5s;
        proxy_read_timeout 35s;
        proxy_send_timeout 35s;
    }
}
```

Set the real TLS/proxy configuration for the chosen host, restrict ingress, renew certificates automatically, and verify redirects, trusted forwarded headers, and cookie flags over HTTPS before collecting real data. HSTS starts at `HSTS_MAX_AGE_SECONDS=300` (five minutes) and is emitted only for requests recognized as HTTPS. Keep it short while validating the domain and all subdomains; increase it gradually only after the HTTPS deployment is stable. Do not enable `includeSubDomains` or preload until every affected hostname is known to support HTTPS. `55m` permits the backend's bounded multi-image gallery request; lower it only if the product no longer accepts that upload size.

### CSRF, schemas, and CSP rollout

Cookie-authenticated `POST`, `PUT`, `PATCH`, and `DELETE` requests under `/api/auth`, `/api/admin`, `/api/member`, and `/api/super-admin` receive a global CSRF-token and exact-origin check in addition to route-level authorization. Login retains its explicit origin check; public submissions keep their own origin and consent validation and are not incorrectly made dependent on a logged-in CSRF cookie. Pydantic request models reject unknown top-level fields, and public form data, member drafts, and each public-content kind have explicit nested field allowlists. Add a new field only with its route-specific validation and tests. Continue using parameterized SQLAlchemy expressions and safe DOM APIs such as `textContent` for untrusted strings.

Production starts with `CSP_MODE=report-only`; CSP reports are rate-limited at `/api/security/csp-report` and logs retain only the directive, disposition, and blocked origin (never the report body or full URL). Exercise the public site, Admin, preview, galleries, and code lab on the real candidate domain and review reports before setting `CSP_MODE=enforce`; revert to report-only if legitimate behavior breaks. The legacy Monaco/editor and sandbox pages still require documented `unsafe-eval`/inline-style exceptions. This phase does not claim those exceptions are removed; replace them only after a separately tested editor/worker design works. API and code-lab worker policies remain enforcing.

## 3. PostgreSQL and Redis

Create a managed PostgreSQL database and a dedicated database role with only the required application permissions. Use the provider's certificate and `sslmode=verify-full` in `DATABASE_URL`; test certificate and hostname validation from the application network. Restrict database ingress to the API, worker, and migration operator. Take a verified encrypted backup before every migration.

Provision two distinct authenticated Redis services (or isolated TLS endpoints): the cache/rate-limit Redis and a dedicated Celery broker. Both production URLs must use `rediss://` with provider ACL credentials, network allowlists, TLS certificate validation, and monitoring. The production template intentionally does not start local unauthenticated PostgreSQL or Redis containers.

## 4. Secrets, MFA, notice, and retention

Copy `.env.production.example` to an ignored `.env.production` file and use the selected secret manager to provide unique values. Generate a high-entropy `APP_SECRET`, unique Super Admin password, TOTP seed, PostgreSQL and Redis credentials, an age 1.4.0 post-quantum public recipient, and OTel credentials; never commit them or paste them into chat. Keep the matching age private identity outside the application host and backup destination.

Complete every `[[...]]` item in `privacy.html`, name the data controller and privacy contact, state hosting/service providers and data location, approve the notice with the school, and set a new `PRIVACY_NOTICE_VERSION`. Production startup rejects a draft notice, unresolved placeholders, disabled retention scheduler, missing positive `PERSONAL_DATA_RETENTION_DAYS`, disabled backup schedule, or non-post-quantum backup recipient. The personal-data job deletes old membership applications, event registrations, contact messages, their recycle-bin/version snapshots, and no-longer-needed duplicate guards. It is intentionally disabled in development until the school chooses how many days to retain these records. Page-view audit rows have a separate configurable 90-day default; security audit events are retained.

For a busy school registration window, start with `API_RATE_LIMIT=600` requests/IP/minute, `PUBLIC_FORM_RATE_LIMIT=120` submissions/IP/minute, and `SELECTION_CHECK_RATE_LIMIT=120` lookups/IP/minute; observe 429s and queue/database capacity, then tune the public values for legitimate NAT-shared traffic. These values do not change login controls: login remains 8 attempts/IP per 15 minutes plus the independent 20-failure/username throttle per 15 minutes. Keep Redis rate limiting fail-closed.

Enroll the environment-managed Super Admin in TOTP with an authenticator before allowing staff access. Admin and Member accounts use database permissions and must be individually granted the minimum required role. Do not share TOTP seeds or recovery material in tickets/chat.

### Rotating cookie sessions and password-reset links

The API keeps the existing signed `HttpOnly` session cookie and rotates it through `/api/auth/refresh`; it does not add a separate access/refresh-token pair. Apply the additive migration before deploying the new image. `SESSION_ROTATION_ENABLED=true` enables rotation; the Admin Console refreshes every 25 minutes and coordinates tabs with the browser lock API where available. `SESSION_ROTATION_GRACE_SECONDS=10` permits only an immediately previous credential during the short concurrent-request window; reuse after that window revokes the session family. Test concurrent refreshes and replay before launch, and expect a replay to require a fresh sign-in. Existing sessions without family claims are upgraded on their first refresh.

Self-service reset is off until the school configures an approved existing SMTP relay and sender. Set `PUBLIC_SITE_URL` to the canonical HTTPS origin, `SMTP_HOST`, `SMTP_PORT` (normally 587), `SMTP_FROM`, and `PASSWORD_RESET_ENABLED=true`; provide `SMTP_USERNAME` and `SMTP_PASSWORD` only through the secret mechanism when required by the relay. The application always requires STARTTLS and does not fall back to cleartext. The same SMTP settings are used by the Contact Inbox worker; ensure the API and Celery worker receive them and keep the worker online. Contact replies are committed before queueing, retried by Celery on delivery errors, and only marked Sent after the SMTP server accepts the message; queue failures and terminal delivery failures remain visible for authorized retry. In production, reply bodies use the configured field-encryption KMS and are removed with their contact message under the approved personal-data retention schedule. Use an account email as the account username for recovery. Reset requests return the same response for eligible and unknown accounts; token digests only are stored, links expire after `PASSWORD_RESET_TOKEN_TTL_SECONDS` (default 1800), issuing a newer link invalidates older links, and successful redemption is single-use and revokes existing sessions. The token is placed in the URL fragment so browsers do not send it in the page request or referrer. `PASSWORD_RESET_EMAIL_LIMIT` is an additional per-address throttle. Test reply delivery, retry behavior, expiry, reuse, invalidation, and SMTP outage in staging before enabling the flag; neither reset tokens nor full links belong in logs or support tickets.

### Malware scanning for image uploads

Production Compose runs the official `clamav/clamav:1.5.5` image on a dedicated, unpublished Docker bridge shared only with the API. The API waits for the daemon health check; readiness and both media-upload routes verify `PING`, a nonzero signature database version, and a bounded `INSTREAM` result before image decode/re-encoding. Clean images continue through the existing content verification and WebP normalization. A malicious verdict returns 415; scanner outage, timeout, invalid response, or unavailable signatures fail closed with 503 and do not publish an image. No upload is accepted while `UPLOAD_SCANNING_ENABLED=true` and ClamAV is unavailable.

ClamAV's documented container memory recommendation is 3–4 GiB; this Compose service is capped at 4 GiB and requires sufficient host memory and additional room for the API, database clients, and other services. Its signature database is persisted in the `clamav_data` volume; updates need outbound access to ClamAV's official signature service/CDN. There is no host-published scanner port; restrict outbound access at the host/provider boundary and validate current mirror/CDN destinations before applying an egress policy. Record and pin the verified image digest for a production release instead of relying on a mutable tag. Review signature freshness and scanner readiness alerts. Do not set `UPLOAD_SCANNING_ENABLED=false` in production as an outage workaround.

### OpenBao Transit and field encryption

Production Compose adds a private, single-node OpenBao Raft service on the Compose network; it publishes no host port. Before starting it, provision `backend/openbao/tls/tls.crt`, `tls.key`, and `ca.crt` outside version control. The server certificate must include `openbao` in its DNS SAN; protect the private key and restrict the certificate directory. The API, worker, and scheduler mount only the CA certificate at `/run/secrets/openbao-ca.crt`.

Start OpenBao and initialize it once. Run the following from the deployment directory; record the unseal shares and initial root token only in the school's approved offline secret store, never in terminal transcripts, chat, shell history, or source control:

```powershell
docker compose --env-file .env.production --file docker-compose.production.yml up -d openbao
docker compose --env-file .env.production --file docker-compose.production.yml exec --env BAO_ADDR=https://openbao:8200 --env BAO_CACERT=/openbao/tls/ca.crt openbao bao operator init -key-shares=5 -key-threshold=3
```

Use the operator's protected terminal with the same `BAO_ADDR`/`BAO_CACERT` values to unseal with the required threshold of shares, then authenticate with the initial root token only for provisioning. Enable Transit and create two separate keys: `itclub-pii` with type `aes256-gcm96`, and `itclub-email-index` with type `hmac`. Apply the checked-in least-privilege policy and issue the app token from it:

```powershell
docker compose --env-file .env.production --file docker-compose.production.yml exec --env BAO_ADDR=https://openbao:8200 --env BAO_CACERT=/openbao/tls/ca.crt openbao bao login
docker compose --env-file .env.production --file docker-compose.production.yml exec --env BAO_ADDR=https://openbao:8200 --env BAO_CACERT=/openbao/tls/ca.crt openbao bao secrets enable transit
docker compose --env-file .env.production --file docker-compose.production.yml exec --env BAO_ADDR=https://openbao:8200 --env BAO_CACERT=/openbao/tls/ca.crt openbao bao write transit/keys/itclub-pii type=aes256-gcm96
docker compose --env-file .env.production --file docker-compose.production.yml exec --env BAO_ADDR=https://openbao:8200 --env BAO_CACERT=/openbao/tls/ca.crt openbao bao write transit/keys/itclub-email-index type=hmac
docker compose --env-file .env.production --file docker-compose.production.yml exec --env BAO_ADDR=https://openbao:8200 --env BAO_CACERT=/openbao/tls/ca.crt openbao bao policy write itclub-api /openbao/api-policy.hcl
docker compose --env-file .env.production --file docker-compose.production.yml exec --env BAO_ADDR=https://openbao:8200 --env BAO_CACERT=/openbao/tls/ca.crt openbao bao token create -policy=itclub-api -orphan -period=24h
```

Capture the token output only into the protected `.env.production` secret file; revoke the bootstrap root token after verifying the restricted token. The app token is periodic for 24 hours; `KMS_TOKEN_RENEWAL_ENABLED=true` renews it before Transit operations, at most every six hours by default. The API readiness check performs a KMS round-trip, keeping the shared token lease renewed while the API is healthy. Do not give the app token key-management or administrative capabilities.

Take a verified encrypted database/media backup before migration. Run `alembic upgrade head`, then use the API image as a one-off migration runner. The default script run is dry-run; first backfill ciphertext and HMAC indexes while retaining the legacy columns, verify, then clear plaintext only after a recovery drill and owner checkpoint:

```powershell
docker compose --env-file .env.production --file docker-compose.production.yml run --rm --no-deps api python -m scripts.rekey_personal_data
docker compose --env-file .env.production --file docker-compose.production.yml run --rm --no-deps api python -m scripts.rekey_personal_data --apply
docker compose --env-file .env.production --file docker-compose.production.yml run --rm --no-deps api python -m scripts.rekey_personal_data --verify
docker compose --env-file .env.production --file docker-compose.production.yml run --rm --no-deps api python -m scripts.rekey_personal_data --apply --erase-plaintext
docker compose --env-file .env.production --file docker-compose.production.yml run --rm --no-deps api python -m scripts.rekey_personal_data --verify --require-erased
```

Do not set the three `PII_FIELD_ENCRYPTION_*` production flags until the final verification succeeds. The production API refuses to start without encryption, ciphertext enforcement, plaintext erasure, KMS TLS, and the Admin gate enabled. A KMS outage returns a fail-closed readiness error and blocks protected record reads/writes; keep OpenBao unsealed and monitored. Encrypted database backups do not contain the OpenBao unseal shares or replace an OpenBao Raft snapshot.

Back up OpenBao with `bao operator raft snapshot save` and encrypt the snapshot with the school's age recovery recipient before moving it off-host. Store the OpenBao Raft snapshot, age recovery identity, and unseal shares under separate controls. For a recovery drill, restore the snapshot into an isolated disposable OpenBao instance, unseal it with the protected shares, verify both Transit keys and decrypt a test record from a disposable database copy; never test against production. The OpenBao data volume is sensitive key material even though its Raft storage is barrier-encrypted.

For AES key rotation, take and verify both backups, rotate the `itclub-pii` Transit key, then run `python -m scripts.rekey_personal_data --apply --rotate` in bounded batches and `--verify --require-erased`. Retain old key versions until every record and backup-recovery test passes; only then may the operator raise the key's minimum decryption version. The HMAC lookup key is separate: pause public membership/registration writes, change `KMS_LOOKUP_KEY`, run `--apply --rotate-lookup-index`, and require a clean `--verify` before restarting writes with the new key. Keep old HMAC guard rows until the new index is verified; do not rotate this key during normal AES key rotation.

Encrypted-only records are not readable by the previous plaintext-only application image. After plaintext erasure, rollback means redeploying this compatible code with the same KMS keys and expanded schema, or restoring a verified encrypted database/KMS backup into an isolated recovery environment; never toggle encryption off or downgrade the schema. If verification or restore fails, stop before erasure and keep the prior application/data intact.

Security audit rows are hash-chained and database triggers reject updates/deletes for chained entries; anonymous page-view telemetry remains separately prunable. This is tamper-evident within the database, not immutable against a privileged database/host operator; no independently protected external checkpoint is configured.

## 5. Production Compose, media, and migrations

### Browser caching, pagination, and create retries

HTML responses revalidate, static files are immutable only when the URL has a version query, and private `/api/` responses default to `private, no-store`. Public event, team, published-content, and published-gallery reads use a short 30-second browser cache with 60-second stale-while-revalidate; settings and non-public APIs remain non-cacheable. When changing a versioned script or stylesheet, update its query version in the referencing HTML in the same change so clients do not retain the old immutable asset.

Supported create endpoints accept an optional `Idempotency-Key`: public membership/registration/contact submissions, Admin record and gallery album/photo/media creation, and member drafts. Generate a cryptographically random 16–128 character key in the client, reuse it only for retries of the identical request, and create a fresh key when the body changes. The server scopes a keyed request digest by operation and principal, stores only a body digest plus a resource reference (never the submitted payload or uploaded bytes), replays the original result for the same body, and returns `409` if the key is reused with a different body or the original is still in progress. Entries expire after 24 hours and the daily retention task removes expired rows; expired keys may be used for a new request. Calls without the header retain the existing API behavior. There are no payment endpoints, and no payment-specific idempotency flow is added.

The Admin gallery now requests 60 photos per page and virtualizes the visible rows within that server page. For older clients, `/api/admin/gallery/albums/{id}/photos` still returns the previous array when pagination parameters are omitted; new clients may pass `page` and `page_size` to receive the paginated envelope. No new environment variable or external service is required; the shared database migration must be applied before the updated API is rolled out.

After replacing all markers, validate the Compose model and environment without displaying environment values, then start the services:

```powershell
docker compose --env-file .env.production --file docker-compose.production.yml config --quiet
docker compose --env-file .env.production --file docker-compose.production.yml pull
```

Before starting the candidate API/worker, run the migration as a one-off container with the same image and secret file:

```powershell
docker compose --env-file .env.production --file docker-compose.production.yml run --rm --no-deps api alembic upgrade head
```

Then start the API, worker, and exactly one scheduler:

```powershell
docker compose --env-file .env.production --file docker-compose.production.yml up -d
```

The Compose file keeps media on a named persistent volume mounted by all API replicas and read-only in the backup worker. Confirm that the chosen provider's volume is persistent, backed up, and shared wherever replicas run; local Docker named volumes do not span hosts. Keep `MEDIA_DIR` outside the web root and never mount backup output into the API.

## 6. Encrypted backups and restore drill

Set `BACKUP_AGE_RECIPIENT` to the age 1.4.0 post-quantum public recipient and keep the matching private identity in a separate protected vault/offline operator system. The application image includes age 1.4.0; its production check rejects legacy recipients for new scheduled backups. Scheduled PostgreSQL and media jobs write only encrypted artifacts to the persistent backup volume. Apply a backup expiry that matches the approved notice; deleted personal records can remain in older encrypted archives until those archives expire. Monitor the last successful backup and record ciphertext digests in a separate protected location.

Before launch and on a recurring schedule, restore a recent PostgreSQL archive into a newly created **disposable** database using the same PostgreSQL major version. Verify the ciphertext digest independently, decrypt only in a restricted temporary directory, run `pg_restore --exit-on-error --no-owner --no-acl` against the disposable database, check expected tables/counts and API readiness, and remove the disposable database and plaintext. Restore media into a separate new staging directory and compare it with the database; never restore directly over production. `docs/DEPLOYMENT.md` has the full Windows commands for the encrypted PostgreSQL and media restore utilities.

## 7. Monitoring and alerts

Use a secured TLS/authenticated OpenTelemetry collector and a monitoring destination with approved access/retention. Alert an owned on-call channel on readiness failure, sustained 5xx/p95/p99 breach, PostgreSQL pool exhaustion, Redis/rate-limit errors, Celery queue age/depth, retention-task failure, stale backup, disk/media-volume pressure, and backup expiry failure. The repository provisions local dashboards/rules but does not configure production alert delivery; assign an owner and test delivery before launch. Do not enable request/form payload logging.

## 8. Rollback

Publish and record the last-known-good immutable image and the database/media backup IDs before rollout. If candidate health or smoke checks fail, route traffic away, restore the previous application image, and re-check readiness and the public/Admin journeys. Migrations are forward-only; do not run `alembic downgrade` as a rollback. Use a forward-fix migration or restore a verified backup into a separately approved recovery environment if a schema/data issue requires recovery. Keep the old image compatible with the expanded schema until the rollback window closes.

## Launch gate

Do not call the site production-ready until the provider/domain are chosen, all placeholders are replaced and approved, the production HTTPS boundary and external data services are verified, TOTP is enrolled, cleanup and backup schedulers are running, a disposable database/media restore drill passes, alerts reach an owner, and the browser journeys for public forms/results, Admin login, and uploads pass on the production candidate.