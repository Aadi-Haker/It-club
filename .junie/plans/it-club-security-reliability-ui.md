---
sessionId: session-261228-110752-12k7
---

# Requirements

### Goal and scope
Make the existing It Club application production-ready through five reviewable phases: security, frontend speed, UI/accessibility, scale, and reliability/operations. Reuse the canonical root static site, `FastAPI` API, static Admin Console, PostgreSQL, Redis, Celery, and existing optional Next.js applications; do not rewrite the product or break existing APIs. Preserve existing protections and tests, use reversible/expand-contract migrations and feature flags for risky rollout, and report real test output and changed files after each phase before stopping for review.

The current plan is maintained in `.junie/plans/it-club-security-reliability-ui.md`. The requested `docs/PRODUCTION_PLAN.md` has not been created in this planning-only workflow. No application source files have been changed while preparing this proposal.

### Status inventory
Statuses reflect source review and existing documentation, not fresh test or production verification. `Partly done` means a related control exists but the full requirement or its deployment proof is missing.

| Phase | Item | Status | Current evidence / boundary |
|---|---|---|---|
| 1 | HTTPS redirect, HSTS, secure cookie flags | partly done | Production cookies use `Secure`, `HttpOnly`, and `SameSite=Strict`; app HSTS currently uses a one-year max-age. `docs/PRODUCTION_RUNBOOK.md` instructs HTTP redirect and loopback origin binding, but the host proxy/domain are not configured or verified. Begin with a short HSTS max-age before increasing it. |
| 1 | CSRF on every cookie-authenticated state change | partly done | `backend/app/main.py` has double-submit CSRF and exact-origin checks for authenticated mutations; public writes and login also validate origin. No global method guard proves every state-changing route is covered. |
| 1 | CSP report-only, nonce/hash rollout, remove unsafe inline/eval | partly done | `backend/app/security_headers.py` uses hashed static-page policies and the optional Next.js path has a nonce policy. CSP is enforcing, not report-only; legacy code/editor pages retain deliberate `unsafe-eval`/style exceptions. |
| 1 | Schema validation, reject unknown fields, parameterized queries, output encoding | partly done | `Pydantic` schemas, route-specific validators, SQLAlchemy ORM queries and escaped Admin text paths exist. Unknown fields are not globally rejected and flexible dictionary payloads need route-level allowlists; a whole-site output-sink review is not complete. |
| 1 | Refresh rotation and reuse detection | to build | Authentication currently uses signed eight-hour cookie sessions with database revocation, not refresh tokens or token families. |
| 1 | Upload type/content/size checks, random names, outside-web-root storage, malware scan | partly done | `backend/app/gallery_images.py` and `backend/app/main.py` verify and re-encode bounded PNG/JPEG/WebP uploads, randomize names, and store outside public paths. No malware scanner is present; user selected a private ClamAV sidecar. |
| 1 | Hashed, single-use, short-lived reset links invalidated by newer issue | to build | Admin-managed password reset exists, but no user reset-link or mail delivery path is configured. User selected an existing approved SMTP relay; credentials/provider remain owner-supplied. |
| 2 | Immutable caching for versioned assets, HTML revalidation, private API no-store | partly done | `backend/app/main.py` gives explicitly versioned assets immutable caching, HTML revalidation, and authenticated/API responses private no-store. Unversioned assets are revalidated rather than long-lived immutable. |
| 2 | Parallel API calls, partial failure, stale-request cancellation | partly done | Some Admin calls use `Promise.all`; record requests use generations to avoid applying stale results. A consistent partial-failure contract and request cancellation were not found; optional `frontend/` has React Query. |
| 2 | Virtual scrolling with server pagination | partly done | Admin record APIs and gallery views use server pagination/lazy loading. Virtual scrolling was not found; apply it to demonstrated long lists while retaining server paging. |
| 2 | Duplicate prevention and server idempotency keys | partly done | A registration uniqueness guard and selected idempotent tasks exist; no general `Idempotency-Key` contract was found. No payment workflow exists, so payment-specific handling is not needed unless one is added. |
| 3 | Shared design tokens and consistent responsive visual design | partly done | `styles.css` has color/radius variables and responsive/theme styles; Admin and optional Next.js/platform apps have separate styles rather than a demonstrated shared token system. |
| 3 | WCAG 2.2 AA contrast in light/dark themes | to build | Themes exist, but no full contrast audit or AA evidence was found. |
| 3 | Full keyboard flow, visible focus, logical order, dialog focus trapping | partly done | Some focus-visible styles and accessible states exist; complete keyboard/order and focus-trap coverage is not established. |
| 3 | `prefers-reduced-motion` | to build | Existing transitions/animations are present; no consistent reduced-motion treatment was found. |
| 3 | Pressed/loading/success/error feedback | partly done | Some Admin actions have disabled/loading or optimistic rollback behavior; behavior is not consistent across the site. |
| 3 | Retry controls that preserve user input | partly done | `frontend/app/error.tsx` has a retry action; shared retry/input preservation is not established across forms and static/Admin surfaces. |
| 3 | Back-navigation scroll restoration, including virtualized lists | to build | No explicit scroll restoration behavior was identified. |
| 4 | Stateless app servers and bounded autoscaling | partly done | Sessions and most shared state use PostgreSQL/Redis, but media and OpenBao are stateful. Production Compose defines a single API service and does not configure autoscaling. User selected provider-native scaling; provider and budget are not yet named. |
| 4 | Read replicas and read-your-own-write routing | to build | No replica connection or safe-read routing/replication-lag behavior was found. User selected the chosen provider’s native database replica feature; actual provider setup remains manual. |
| 4 | Safe retries with exponential backoff and jitter | partly done | Selected Celery tasks retry with bounded policies; no shared retry policy for safe/idempotent operations was found. |
| 4 | Private object storage and verified media migration | to build | Media currently uses a filesystem/Compose volume. User selected an existing provider’s private object store; provider/bucket/cost and credentials are not yet supplied. |
| 4 | Table partitioning justified by query/size evidence | design note only | No measured size/query evidence justifies partitioning. Capture query plans and add partitions only if production measurements show a real need. |
| 4 | Bounded queues/concurrency/timeouts and 429/503 load shedding | partly done | Request limits, API timeout handling, rate limits and bounded worker concurrency exist; comprehensive queue bounds and saturation responses are not established. |
| 5 | Graceful shutdown and bounded drain | to build | Compose uses an init process, but explicit API/job drain deadlines and connection-close behavior were not found. |
| 5 | Error boundaries/fallback and error reporting | partly done | Branded static 404/500 and optional Next.js retry fallback exist; unified reporting and full Admin/static recovery coverage do not. |
| 5 | DLQ, alerts and safe replay | to build | Celery retries exist for selected tasks; a dead-letter queue, alert, and guarded replay tool were not found. |
| 5 | External uptime checks, phone alerts, error/latency alerts | partly done | OpenTelemetry, local Prometheus/Grafana and runbook alert recommendations exist. Production alert delivery, external uptime monitoring and phone escalation are not configured. |
| 5 | Versioned migrations in CI/CD, backward compatibility, rollback | partly done | Alembic migrations are versioned and CI applies `upgrade head`; the runbook uses forward recovery instead of downgrade. Rolling-release compatibility checks and deployment-provider execution still need work. |
| 5 | Automated backups and tested restore | partly done | Scheduled encrypted `age` backup and restore utilities/tests exist. A current disposable production-like restore drill is an operator action and has not been verified here. |
| 5 | Staging ramp/spike/soak load tests and metrics | to build | No k6/Locust suite or staging load report was found. Do not claim a user-capacity number before actual results. |

### Definition of done
- Complete each phase independently; run its relevant tests and lint, report actual output and changed files, then stop for user review before the next phase.
- Include negative tests for cookie flags/HTTPS policy, missing CSRF, CSP report/enforcement behavior, unknown schema fields, refresh replay and concurrent rotation, expired/reused reset links, scanner rejection/outage, object authorization, stale/cancelled requests, duplicate idempotency keys, quota/backpressure, replica lag, and migration/restore rollback paths.
- Document all new environment variables, secrets, provider-dependent setup, cost boundaries, manual actions and rollback steps. No secrets in code or logs.
- Run ramp, spike and soak tests only on staging, never production; report achieved sustained load, p95 latency, error rate and first bottleneck from actual test output.
- Finish with every checklist item marked done/partial/needs manual action and concrete verification evidence. Do not claim production-ready while serious gaps or owner-only steps remain.

### Explicit boundaries
- Do not select or activate a paid vendor without explicit cost approval. Use the user-selected existing provider for scaling, replicas, object storage and SMTP only after its availability and cost are confirmed; no provider is named in the current repository.
- Use the user-selected rotating existing cookie-session model, private ClamAV sidecar, and existing approved mail relay; no separate token-pair architecture or self-hosted mail service.
- Keep the canonical root static site/FastAPI and existing Admin Console; treat `frontend/` and `platform/` as separate optional apps and apply shared UI contracts only to surfaces included in the approved release.
- Never deploy, push, delete production data, or run load tests against production. Preserve existing unrelated worktree changes; do not stage, stash, reset, or discard them.

# Technical Design

### Current implementation
- `backend/app/main.py` owns FastAPI routes, cookie-session auth, role checks, CSRF/origin validation, request-size/rate/timeout middleware, caching, response headers, upload endpoints, health and static-file serving. The session cookie is signed and the `AdminSession` row stores a token hash and revocation/expiry.
- `backend/app/security_headers.py` composes hash-based static CSP; `backend/app/gallery_images.py` verifies and decodes image bytes, normalizes to WebP and bounds dimensions. Upload files live outside the public site tree, but scanning is absent.
- `backend/app/models.py` and forward Alembic revisions define persisted records/sessions; `backend/app/celery_app.py`, `backend/app/backup_tasks.py` and `backend/app/retention_tasks.py` provide the broker, scheduled jobs, retries, encrypted backups and retention. Selected task retry behavior exists, but there is no generic DLQ or replay UI.
- `docker-compose.production.yml` runs `OpenBao`, API, worker and scheduler; API exposure is loopback-only, while HTTPS proxy, PostgreSQL, Redis endpoints, monitoring destination and provider account are operator-managed. `docs/PRODUCTION_RUNBOOK.md` contains deployment instructions but no selected host or proof of a live deployment.
- The canonical site uses root `*.html`, `styles.css` and `script.js`; `admin/` is static UI. Admin record routes provide server pagination. `frontend/` is optional Next.js and has React Query plus `frontend/app/error.tsx`; `platform/` is a separate app. Root styles have some variables, not a shared cross-app design system.
- `.github/workflows/ci.yml` runs backend/frontend/platform checks and dependency audits, applies Alembic migrations in Compose, and runs browser journeys. It has no staging load test.

### Key decisions
- **Keep the existing app boundaries.** Extend FastAPI and the current static/optional UI surfaces; do not migrate the canonical site or Admin to a new framework. Avoid adding services except the selected ClamAV scanner and provider-native services explicitly requested by the user.
- **Session credential rotation.** Rotate the existing signed cookie credential rather than introducing a second access/refresh cookie pair. Add a persisted family/generation and atomic rotation. Coordinate refresh requests in the browser and serialize server updates; distinguish a bounded concurrent retry from a later replay, and revoke the entire family on confirmed token reuse. Preserve session revocation and CSRF contracts.
- **Reset links.** Generate cryptographically random high-entropy links, store only a hash with account/family, issuance, expiry and consumed state, invalidate prior outstanding links on issue, and return uniform responses. Deliver through the user-approved existing SMTP relay using TLS and externally supplied credentials; no mail service is selected or provisioned here.
- **Upload scanning.** Add ClamAV as a private Compose sidecar; upload bytes are staged outside the web root, scanned before current decode/re-encode normalization, and persisted only after a clean verdict. Fail closed if scanner health/signature status is unavailable; bound scan time and file size.
- **Idempotency and fetching.** Persist a short-lived idempotency record keyed by principal/operation/key hash and request-body digest; replay the same result for a duplicate matching request and reject key reuse with a different body. Do not store sensitive payloads unnecessarily. Apply to create operations; payment-specific support remains out of scope until payments exist.
- **Provider-native scaling/storage.** Use provider-native API min/max autoscaling, health checks and cost caps, database read replicas and a private object bucket only after the owner identifies an existing provider and confirms costs. Route writes/read-your-own-writes to primary; route only safe reads to replicas with lag fallback. Migrate media using checksums/counts and keep original files until verification and rollback checks pass.
- **Safe rollout.** Additive migrations and compatibility windows precede data cutover. Use feature flags for CSP enforcement, token refresh, scanner activation, object-storage reads/writes and replica reads; remove fallback paths only after measured verification. Partition tables only after actual query plans/size evidence.

### Data models and contracts
- `SessionFamily`: family id, account/super-admin identity, current token hash, generation, created/expiry/revocation timestamps, bounded concurrent-rotation retry metadata. Never store bearer tokens in plaintext. Rotation and reuse detection occur inside a database transaction/row lock.
- `PasswordResetToken`: account id, token digest, issued/expiry/consumed timestamps and invalidation state. One successful redemption updates the password and consumes the token atomically; issuing a new link invalidates prior unconsumed links.
- `IdempotencyRecord`: operation scope, principal, idempotency-key digest, request digest, status/result reference, created/expiry time and unique constraint. Do not persist passwords, reset tokens or raw payment data.
- Upload pipeline contract: temporary file → bounded malware scan → actual format/dimension verification → metadata removal/re-encoding → private object or media store. Unclean, timed-out, unavailable or oversized scans are rejected without publishing a file.
- Object migration contract: stable media key, source path, byte length, digest, migration state and verification time. Keep source until destination reads and references verify; rollback switches the pointer, not by deleting the only copy.
- `Retry-After` is returned with saturation/quota `429` or temporary overload `503`; retries are bounded, jittered, and limited to safe/idempotent operations.

### Architecture diagram
```mermaid
graph LR
  Browser --> EdgeProxy
  EdgeProxy --> FastAPI
  FastAPI --> PrimaryDB
  FastAPI --> ReadReplica
  FastAPI --> ClamAV
  FastAPI --> MailRelay
  FastAPI --> ObjectStore
  FastAPI --> Celery
  Celery --> DLQ
  CI --> Staging
  Staging --> LoadTests
```
The provider supplies edge termination, scaling, replica and private object-store capabilities; those are not represented as active until the provider and cost are approved. ClamAV is the selected new local service; the SMTP relay is an existing operator-approved dependency.

### File structure
- Extend `backend/app/main.py`, `backend/app/models.py`, and focused existing security/header/upload helpers; add dedicated session-rotation, reset-token, idempotency, scanner-client, storage-adapter and bounded-retry modules as justified by current patterns.
- Add forward Alembic revisions and tests under `backend/alembic/versions/` and `backend/tests/` for session families, reset-token lifecycle, idempotency constraints, scan fail-closed behavior, storage migration verification, replica routing and saturation responses.
- Extend `docker-compose.production.yml` only for the selected private ClamAV sidecar and required network/health configuration; do not add a paid provider or a self-hosted mail server. Document provider-native service setup in `docs/PRODUCTION_RUNBOOK.md` and environment placeholders in `.env.production.example`.
- Keep UI work in root shared styles/scripts, `admin/`, relevant `frontend/` and `platform/` styles/components, and existing E2E suites. Add a shared token source and build-time/runtime distribution compatible with these distinct apps instead of coupling deploys.
- Extend `.github/workflows/ci.yml` with migration compatibility/security tests and a staging-only load-test workflow that requires a separately configured staging target; never point it at production.

### Risks and limits
- A CDN, WAF or app rate limit cannot guarantee protection from a large upstream DDoS; provider/network protection and origin restrictions must be verified.
- Concurrent browser requests can resemble refresh-token replay; use a narrowly bounded concurrency mechanism and test both legitimate parallel refresh and true old-token reuse.
- SMTP delivery is not implemented until a relay and domain are supplied. Avoid account enumeration and never log reset URLs/tokens.
- ClamAV signature updates and scanner outages affect upload availability; fail closed and monitor scanner health without turning an unavailable scanner into an acceptance path.
- Autoscaling, read replicas, and object storage depend on the actual provider, consistency/lag guarantees, network topology and cost. No provider or budget was supplied; configuration remains owner-dependent until confirmed.
- Object migration and schema changes can strand files or break rollback; require source retention, checksums, dry-run, incremental migration and verified restore before source deletion.
- Load-test results apply only to the tested staging shape/data/workload. Do not extrapolate a user count to a different production provider or configuration.

# Testing

### Validation approach
The current request was analysis/planning only; no tests or builds were run for it. Earlier terminal history reports `compileall`, Admin JavaScript syntax checks and `git diff --check` succeeded, while targeted `pytest` could not run because system Python lacks `pytest` and the configured Python 3.12 virtual environment executable is missing. The checked-in security audit records earlier CI evidence, not fresh proof for this plan. Re-establish a baseline after implementation approval, record exact commands/output, and after each phase stop for user review. Never load-test production or run destructive retention/migration actions against production data.

### Phase validation
- Security: test HTTP-to-HTTPS proxy behavior and short-to-long HSTS rollout; cookie flags; state-changing route CSRF/origin coverage; CSP reports then enforcement; rejection of unknown fields; output encoding; refresh rotation/reuse/concurrency; generic reset response, token expiry/single-use/new-link invalidation; scanner clean/malicious/timeout/unavailable/oversized cases.
- Frontend speed: assert cache directives by route and asset version, ensure private data is never cached, independent requests work when one fails, stale requests are aborted/ignored, server pagination remains correct with virtual scrolling and filter/back state, and duplicate idempotency requests create only one result.
- UI/accessibility: automated contrast checks on light/dark tokens, keyboard-only flows and focus order, dialog focus trapping/restoration, `prefers-reduced-motion`, pressed/loading/success/error/retry states retaining input, and browser back/forward scroll restoration on mobile and desktop.
- Scale: test stateless restart/replica health against staging, verify read-your-own-write stays on primary and lagging replica reads fall back, object migration checksums/counts/rollback, bounded retries with jitter, queue and worker saturation `429`/`503` plus `Retry-After`. Partition only if query-plan evidence supports it.
- Operations: send termination signals and verify bounded API/job drain; test fallback/error telemetry, DLQ alert and authorized replay; run migration CI on supported upgrade/rollback path; restore encrypted database/media into disposable targets and compare counts/digests.
- Load: use open-source k6 or Locust against staging only for ramp, spike and soak. Capture concurrent/sustained load, p95 latency, error rate, queue/DB saturation and first bottleneck; report the actual tested profile and no extrapolated capacity claim.

### Documentation and final evidence
- Document environment variables and secret sources for SMTP, scanner health/timeouts, object storage, replica URLs, autoscaling limits/cost caps, load-test target and alert delivery. Never include secret values in examples or test output.
- Include provider/domain/firewall/DNS/SMTP/monitoring setup, migration sequence, restore and rollback procedures, provider costs and manual owner actions.
- At completion, provide the full item-by-item production-readiness table with done/partial/needs-manual-action status and exact test/config evidence. Explicitly identify anything blocked by missing provider, mail relay, staging environment, phone-alert destination or budget.

# Delivery Steps

### ! Step 1: Harden transport, request policy, and CSP
The public/API boundary has explicit transport, cookie, CSRF, schema, and output-encoding controls, with a staged CSP rollout designed without breaking current routes.

- Extend `backend/app/main.py`, `backend/app/security_headers.py`, the production proxy example and `docs/PRODUCTION_RUNBOOK.md` for HTTP redirect, short initial HSTS, production cookie flags, complete cookie-write CSRF/origin coverage, and an auditable CSP report-only-to-enforce rollout.
- Add strict unknown-field rejection to typed request schemas while preserving intentional flexible payloads behind explicit per-route allowlists; audit ORM/query and HTML/DOM output sinks.
- Add negative tests for missing CSRF/origin, insecure cookie config, unknown fields, CSP violations/exceptions and output encoding.
- Keep provider firewall/domain and real HTTPS verification marked manual until an operator supplies the host and proves origin restrictions.

### ✓ Step 2: Add rotating sessions, reset links, and scanned uploads
The existing cookie session rotates safely, reset links are single-use, and uploaded images are rejected unless the private scanner and current validation pipeline accept them.

- Add an additive session-family migration and rotate the existing cookie using a transaction/row lock, bounded concurrency handling, and family-wide revocation on confirmed token reuse; preserve current role, MFA, CSRF and logout behavior.
- Add high-entropy reset links stored only as digests, short expiry, single redemption, invalidation of prior links, generic responses, rate limits and tests; deliver through the existing approved SMTP relay using secrets supplied by the operator.
- Add the selected private ClamAV sidecar to production Compose with health/signature checks, bounded temporary staging and fail-closed behavior before image decoding/re-encoding.
- Preserve extension/content/dimension/size validation, random names and outside-web-root storage; test scanner outage, bad verdict, timeout, duplicate/concurrent refresh and actual replay revocation.
- Document credentials, setup, rollback, and the fact that relay/scanner health must be verified before enabling the related feature flags.

### * Step 3: Improve caching, API loading, list rendering, and idempotency
The browser revalidates the right resources, avoids stale duplicate work, and long Admin lists remain paginated and responsive.

- Extend `backend/app/main.py` cache policy and static asset versioning without caching authenticated or sensitive API responses.
- Update canonical-site/Admin and applicable Next.js fetch paths to run independent calls concurrently, report partial failures, cancel/ignore stale requests, and preserve the current server-pagination contract.
- Add virtualized rendering only to demonstrated long lists while retaining server-side pagination, filters, and back-navigation state.
- Add server-side idempotency records for create operations with request-digest matching, bounded expiry and replay-safe results; leave payment flows out of scope because none exist.
- Test cache headers, concurrent/stale request outcomes, partial failures, virtualized pagination boundaries and duplicate/mismatched idempotency keys.

###   Step 4: Unify visual tokens and complete accessible interaction states
User-facing pages use consistent design tokens and responsive themes, with keyboard, motion, feedback, retry and scroll behavior verified.

- Establish a shared token source for root public pages and Admin, then propagate it to optional `frontend/`/`platform/` surfaces included in the approved release without forcing a framework migration.
- Tune responsive layouts, light/dark contrast, typography, spacing and interactive states against automated checks and browser review.
- Complete keyboard order, visible focus, dialog focus management, reduced motion, pressed/loading/success/error feedback, and input-preserving retry behavior.
- Add scroll restoration for page/filter/list navigation and test browser back/forward behavior, including virtualized records.
- Run agent-verifiable accessibility checks and E2E coverage across mobile/desktop and both themes; do not assert WCAG 2.2 AA without evidence.

###   Step 5: Make scaling, database reads, and files provider-ready
The API can scale within provider-defined bounds, safe reads can use replicas, and private media migration is verifiable and reversible.

- Separate process-local state from API request state and configure provider-native min/max autoscaling, health checks and a cost cap only after the owner identifies the existing provider and approves its costs.
- Add primary/read-replica connection configuration and route only safe reads to replicas; keep writes/read-your-own-writes on primary and fall back when replication lag exceeds the configured bound.
- Add a private object-storage adapter for the selected existing provider and a dry-run/checksummed media migration with source retention, count/reference verification, cutover and rollback.
- Generalize bounded exponential backoff with jitter only for transient safe/idempotent operations; add queue/concurrency limits, timeouts and load shedding with `429`/`503` plus `Retry-After`.
- Collect before/after query plans and table-size evidence; add partitioning only when those measurements justify it. Test API restart/scaling, lag fallback, migration integrity, retry limits and saturation on staging.

###   Step 6: Complete operational recovery and staged load evidence
Shutdown, job failure, alerts, migrations, backup restore and staging capacity evidence have documented and tested recovery paths.

- Add bounded graceful shutdown for API requests and Celery jobs, including Compose stop deadlines and connection cleanup.
- Add error boundaries/reporting for supported UI surfaces and a Celery DLQ with alerting and an authorization-checked, idempotent replay tool.
- Extend CI migration compatibility checks and deployment documentation with forward rollout/rollback steps; preserve existing encrypted scheduled backups and add a repeatable disposable restore drill.
- Configure external uptime and error/latency notification integration only through an owner-approved existing/free destination; phone-alert delivery remains manual until a recipient/provider is configured and tested.
- Run k6/Locust ramp, spike and soak against staging only; report measured sustained users, p95, errors and bottleneck. Finish with all item statuses, changed files, command output, provider/manual actions and no production-readiness claim while blockers remain.