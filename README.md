# IT Club Website

The IT Club project is a multi-page public website with a FastAPI backend, a browser-based Admin Console, and an optional Next.js frontend. The API serves the canonical website and API from one local origin, so the public pages and backend work together without a separate web server.

## Features and implemented fixes

- **Public site and forms:** Home, About, Events, Projects, Team, Results, Join Club, Community, and Programs pages. Membership, event registration, contact, and selection-check submissions are validated by the API. Event registration uses a public event ID and requires a published event with registration open; duplicate email/event registrations are blocked. Application, event registration, and contact success states show persistent confirmation references with copy controls.
- **Admin Console:** Server-enforced Super Admin, Admin, and Member roles, account/session management, permission checks, audit history, paginated/searchable record lists, and type-specific record statuses. CSV exports remain complete and permission-checked. Admin status changes use optimistic UI with rollback on failure.
- **Footer and content polish:** Static and Next.js shared footers use validated dashboard-configured social/community/newsletter destinations; unset destinations stay hidden. The newsletter link points to a hosted signup page and this site does not collect newsletter addresses. Shared navigation, page metadata, responsive loading/error/empty states, and branded 404/500 pages are included.
- **Performance:** Short-lived Redis caching is limited to allowlisted public projections. Admin/private data and submissions are not cached. Images use WebP variants where available with original fallbacks, lazy loading, and reserved geometry. Server-side pagination bounds large record lists.
- **Security:** Argon2id password verification, production TOTP for privileged users, HttpOnly/SameSite cookies, CSRF and exact-Origin checks, rate limits, server-side RBAC, validated uploads, parameterized ORM access, request limits, security headers/CSP, and restricted static-file paths.
- **Operations:** Alembic migrations, PostgreSQL, separate cache/rate-limit and Celery broker Redis services, encrypted backup utilities/tasks, health checks, structured privacy-conscious logs, OpenTelemetry export, monitoring dashboards/alerts, CI, and a Compose VM image rollback helper are present. Production still requires provider-specific setup and verification.
- **Code Lab and terminal demo:** Next.js `/code-lab` runs local Python, JavaScript, and TypeScript; TypeScript is transpiled locally but is not semantically type-checked and does not resolve imported modules. The legacy `/programs.html` page uses Monaco and xterm.js with interactive Python, JavaScript, and TypeScript stdin, in-browser SQLite via `sql.js`, and a sandboxed HTML preview. These five modes run locally; the other 13 requested legacy languages remain unavailable, with no Docker execution service or remote compiler. Source/input stays in the browser. The homepage GHOST Terminal is a browser simulation, not execution of the Tkinter `ghost_terminal_v2.py` program.

## Repository map

- Root `*.html`, `styles.css`, `script.js`, `footer.js`, `footer.css`, and `assets/` — canonical static public site and shared footer.
- `admin/` — Admin Console, account access screens, and Member workspace.
- `backend/app/`, `backend/alembic/`, `backend/scripts/`, `backend/tests/` — FastAPI/SQLAlchemy API, migrations, backup/deployment utilities, and tests.
- `frontend/` — optional Next.js site and `/code-lab` editor.
- `platform/` — separate Next.js platform app/Compose configuration; it is not the same deployment surface as the root static site.
- `docs/` and `backend/docs/` — testing, deployment/recovery, Code Lab, terminal, and security audit documentation.
- `docker-compose.yml` — local API, PostgreSQL, cache Redis, dedicated Celery broker, workers, telemetry collector, Prometheus, and Grafana.

## Prerequisites

- Python 3.11 or newer for the API and backend tests.
- Node.js 20.9 or newer and npm for the optional Next.js frontend or locally hosted Code Lab assets.
- Docker Desktop only for the Docker Compose setup.
- A modern browser with WebAssembly, Web Workers, and cross-origin isolation support for interactive terminal input. Use the local HTTP URLs below rather than opening HTML files with `file://`.

## How to run the website locally (Windows / PowerShell)

Run the API from PowerShell at the repository root. Before the first run, put your own `ADMIN_USERNAME` and an `ADMIN_PASSWORD` of at least 14 characters in the ignored `backend/.env` file. If that file does not exist, the startup script copies `backend/.env.example` and stops so you can edit it. The script reads credentials from that file; they do not need to be set in the terminal.

```powershell
.\backend\scripts\start-local.ps1
```

This command prepares `backend/.venv`, creates and saves a random `APP_SECRET` in `backend/.env` only if it is missing or still a template placeholder, adds the selected local API origin to `CORS_ORIGINS`, synchronizes the Next.js API URLs in ignored `frontend/.env.local`, validates the configured login values without displaying them, applies forward Alembic migrations, and starts Uvicorn. By default it tries port `18001`, then selects the next free port through `18100`; it prints the chosen homepage and Admin login URLs. If this checkout's managed server is already running, another start prints its URL and exits successfully. The persisted secret remains unchanged on later starts. The application and Alembic load `backend/.env` by its absolute project path, independently of the current working directory. Local development uses the existing repository-root `test_itclub.db` via `sqlite:///../test_itclub.db` from `backend`; the configuration preserves the database and never deletes, recreates, or resets it. Stop only the verified managed server with `.\backend\scripts\stop-local.ps1`.

Use the exact URLs printed by startup for the homepage and Admin Console login. You can request a particular port with `.\backend\scripts\start-local.ps1 -Port 18002`; an explicitly requested busy port fails with the owner PID, process name, and a redacted command line. The automatic path never terminates an existing process. Stop a managed API with `.\backend\scripts\stop-local.ps1`; add `-Port <port>` to stop one managed instance. Existing listeners on `18000`, `18001`, and `18002` were not stopped. For static-only inspection, `python serve.py --bind 127.0.0.1 --port 8080` is still available; forms and Admin features require the API. Do not expose `serve.py` as a production server.

The homepage's GHOST Terminal overlay runs a browser-native port with local visuals and an allowlisted set of built-in controls. It does not execute `ghost_terminal_v2.py` (which requires Tkinter), arbitrary Python, shell commands, or host/network actions; see [`docs/GHOST_TERMINAL.md`](docs/GHOST_TERMINAL.md).

After startup confirms the API is healthy, the launcher opens the public homepage (`index.html`) in your default browser, including when reusing an existing managed API.

## Optional Next.js frontend and Code Lab

For the Code Lab runtimes, run `npm --prefix frontend ci` once to install the pinned Monaco, xterm.js, Pyodide, TypeScript, and SQLite assets. Open `http://127.0.0.1:<selected-port>/programs.html` using the API port printed by startup, or run `python serve.py --bind 127.0.0.1 --port 18001` from the repository root for the project-aware static server. The legacy page runs Python, JavaScript, TypeScript, in-memory SQLite, and sandboxed HTML locally in the browser; TypeScript is transpiled without semantic type-checking or module imports, and the page has no Docker-backed execution service.

Start the API first using the steps above. In a second PowerShell terminal at the repository root, run:

```powershell
if (-not (Test-Path frontend\.env.local)) { Copy-Item frontend\.env.example frontend\.env.local }
$env:NEXT_PUBLIC_SITE_URL = "http://127.0.0.1:3000"
npm --prefix frontend ci
npm --prefix frontend run dev
```

Visit `http://127.0.0.1:3000/code-lab` for the separate Monaco IDE. Python runs in browser-local Pyodide `0.29.3`; JavaScript runs in a browser Worker; TypeScript is transpiled locally with TypeScript `5.9.3` and then runs in that Worker. The remaining 151 catalog languages stay unavailable; no code or input is sent to an external compiler or the backend. Browser execution limits cannot impose a reliable memory quota or make arbitrary hostile code safe. Do not enter credentials or sensitive data. See [`docs/CODE_LAB.md`](docs/CODE_LAB.md).

For a production frontend build, configure the three `NEXT_PUBLIC_*` values as real public HTTPS origins before running `npm --prefix frontend run build`; they are embedded at build time and local/example origins are rejected. This is build guidance only, not evidence of a deployed frontend.

## Optional Docker Compose setup

Docker Compose is a local development/integration stack, not a production deployment. From the repository root, create ignored environment files from the examples if they do not already exist:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path backend\.env)) { Copy-Item backend\.env.example backend\.env }
notepad .env
notepad backend\.env
```

Compose requires database credentials, `APP_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `GRAFANA_ADMIN_PASSWORD` in the root `.env`; supply them through a private configuration source. Keep `.env` files private and untracked. For an existing database volume, preserve its database name and user; changing them requires a planned database-role migration. Start Docker Desktop, confirm all required values are present, and run:

```powershell
docker compose config --quiet
docker compose up --build --detach db cache celery-broker otel-collector prometheus grafana
docker compose run --rm api alembic upgrade head
docker compose up --build --wait
```

Open `http://127.0.0.1:18001/` or `http://127.0.0.1:18001/api/health/ready`. The Compose API host port is also `18001`, so do not run it at the same time as the direct PowerShell API. Apply migrations explicitly before starting application services; container startup does not change the schema. PostgreSQL, media, backup, scheduler, and monitoring use named volumes; cache and Celery broker Redis are separate internal services. Grafana (`http://127.0.0.1:13001`) and Prometheus (`http://127.0.0.1:19090`) bind to loopback. Scheduled backups are disabled by default; review [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) before enabling them. Stop with `docker compose down`; do not add `--volumes` unless you intend to delete local data.

## Troubleshooting

- The direct local API tries ports `18001` through `18100`; `3000` is the optional Next.js app and `8080` is the optional static-only server. Compose continues to use its separately configured host port `18001`.
- Use the startup-printed URL for `/api/health/live` and `/api/health/ready`. If an explicit `-Port` is busy, startup names its owner and exits without stopping it; without `-Port`, it selects a free port and records matching origins in `backend/.env` and frontend API URLs in `frontend/.env.local`.
- If you change the browser-facing site origin or port, update `CORS_ORIGINS` and the relevant `NEXT_PUBLIC_*` values, then restart the affected service.
- Run `backend/scripts/start-local.ps1` to install pinned backend requirements, migrate the configured database, and start the API; run `backend/scripts/stop-local.ps1` to stop only a verified server managed by that script. Use `npm --prefix frontend ci` for frontend dependencies.
- If `npm --prefix frontend ci` fails on Windows with `EPERM` while unlinking `frontend\node_modules\@next\swc-win32-x64-msvc\next-swc.win32-x64-msvc.node`, stop only the identified project Next.js dev-server process (for example with `Ctrl+C`) and retry. Do not terminate all `node.exe` processes. If the file remains locked after the project server is stopped, check antivirus protection history or controlled-folder-access logs; do not disable security software. Only if needed, remove `frontend\node_modules` and retry `npm ci`; keep `package.json` and `package-lock.json`.
- Do not open the site with `file://`; use the HTTP URLs above. Check the browser console and the terminal running the service for errors.

## Deployment

### Production deployment boundary

The repository does not include a production host, domain, TLS certificate, production database, or cloud credentials, so no remote deployment can be performed or verified here. Before deploying FastAPI, copy `backend/.env.production.example` to the secret-managed `backend/.env` (or configure the equivalent environment variables in the hosting platform), replace every `REPLACE_...` value, and set the real PostgreSQL URL, authenticated TLS Redis URL, exact HTTPS browser origins, and trusted proxy IPs/CIDRs in `FORWARDED_ALLOW_IPS`. Production startup fails closed unless `APP_ENV=production`, cookies are secure, PostgreSQL and authenticated TLS Redis are configured, the administrator identity is not the local default, CORS origins are valid public HTTPS origins, and `FORWARDED_ALLOW_IPS` is a valid explicit proxy allowlist; wildcard or all-address trust is rejected. Uvicorn uses the trusted proxy allowlist to set the client address used for rate limiting, so the edge proxy must safely set `X-Forwarded-For` and direct API access must be blocked. Swagger, ReDoc, and the OpenAPI schema are disabled in production. `/api/health` checks database and Redis readiness, and production responses include HSTS. For a self-hosted Next.js release, configure the three public URL variables above to deployed HTTPS origins, build with `npm --prefix frontend run build`, and start with `npm --prefix frontend run start`. The root route intentionally redirects to the separately hosted legacy website; host the root HTML pages and assets on a proper static web host with the required route fallback (do not expose `serve.py` as the production web server). Deploy the FastAPI image behind an HTTPS reverse proxy with managed PostgreSQL and Redis, secure secrets, backups, and monitoring; the included Compose file alone is not a production deployment recipe. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for PostgreSQL and media backup plus checksum-verified staging restore procedures; neither a live restore drill nor remote deployment has been completed.

## API overview

Migration `0009_registration_email_guards` adds a database uniqueness guard for concurrent event registrations. Public join/contact forms validate required fields server-side and use a hidden honeypot in addition to the configured request limits. Unknown HTML routes return a real 404 with the shared site styling rather than masquerading as the homepage.

- `GET /api/health/live`, `GET /api/health/ready` (`/api/health` compatibility alias) — service liveness/readiness.
- `GET /api/public/events`, `GET /api/public/content/{slug}` — public content.
- `GET /api/public/site-settings` — configured, sanitized public footer destinations.
- `POST /api/public/memberships`, `/api/public/registrations`, `/api/public/contacts`, `/api/public/selection-check` — public forms and results check.
- `/api/auth/*` — sign-in, session identity, and sign-out.
- `/api/super-admin/*` — account/permission administration, view-as, Super Admin audit, and dashboard-managed footer destinations.
- `/api/admin/*` — authorized dashboard records, exports, audit, and media.
- `/api/member/*` — published workspace and owner-scoped drafts.
- `WS /api/local/ghost-terminal/session` — standalone finite fictional stream; not used by the homepage app and does not execute commands or code.

Interactive API documentation is available at `/docs` in development and test environments; it is disabled in production.

## Roles and security

`ADMIN_USERNAME` and `ADMIN_PASSWORD` identify the environment-managed Super Admin and belong only in the ignored local environment file or a production secret manager. Passwords must be at least 14 characters and are verified with Argon2id; existing PBKDF2 account hashes upgrade after successful login. Only the Super Admin can administer database-backed Admin and Member accounts; password resets, suspensions, and MFA resets revoke sessions. Super Admin view-as is visibly indicated and audited.

Admin permissions are server-enforced and limited to allowlisted site-operation tasks. Admins cannot manage accounts, alter global security settings, or control deployments. Members have read-only published workspace access by default; optional draft permissions are limited to their own drafts. Members cannot gain Admin or Super Admin privileges. Migration `0002_rbac_accounts` adds these database-backed accounts and drafts; `0003_argon2id_password_hashes` widens the hash column; `0004_record_status_lifecycles` normalizes legacy statuses without deleting records; `0005_membership_email_guards` backfills normalized email reservations while preserving old duplicate rows; `0006_site_settings` adds the guarded singleton footer settings table; `0007_admin_totp_mfa` adds Admin MFA enrollment state; and `0008_backup_runs` adds idempotent backup task state. The local setup command above runs Alembic migrations.

Cookie-authenticated writes require CSRF validation and an exact allowed `Origin`; login and public form submissions reject missing or untrusted origins. Cookies are `HttpOnly` and `SameSite=Strict`, and must use `Secure` in production. Production requires a valid server-managed `ADMIN_TOTP_SECRET` for the Super Admin and TOTP enrollment for Admin accounts; enrollment secrets must be shared through a separate trusted channel. Rate limits use Redis when configured and fail closed for protected limits. Production requires HTTPS, secret management, exact public origins, PostgreSQL, authenticated TLS Redis, and narrowly trusted proxy addresses. Review [`backend/.env.production.example`](backend/.env.production.example) and [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md); no live production deployment or restore drill is claimed here.

## Tests and checks

From PowerShell at the repository root:

```powershell
$repoRoot = (git rev-parse --show-toplevel).Trim()
& (Join-Path $repoRoot 'backend\scripts\setup-local.ps1') -ForTests
Set-Location $repoRoot
.\backend\.venv\Scripts\python.exe -m pytest -q backend\tests
npm --prefix frontend ci
npm --prefix frontend run lint
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix platform ci
npm --prefix platform run lint
npm --prefix platform run typecheck
npm --prefix platform test
npm --prefix frontend run e2e
```

The backend tests use isolated temporary SQLite storage, not the repository's `test_itclub.db`. Run Playwright only after starting the API/Compose stack and set `E2E_ADMIN_USERNAME`, `E2E_ADMIN_PASSWORD`, and optionally `ITCLUB_E2E_BASE_URL`; the admin browser scenario is skipped if credentials are absent. The GitHub Actions workflow also runs dependency audits, builds both app images, starts Compose services, and runs public/admin browser checks. These checks do not replace load or production-environment testing. See [`docs/TESTING.md`](docs/TESTING.md).

## Documentation

- [Testing and CI](docs/TESTING.md)
- [Security audit and hardening report](backend/docs/SECURITY_AUDIT.md)
- [Deployment and recovery](docs/DEPLOYMENT.md)
- [Code Lab behavior and privacy](docs/CODE_LAB.md)
- [GHOST Terminal browser demo](docs/GHOST_TERMINAL.md)

## Current limitations

- No production host, domain, cloud account, mail provider, or production secrets are configured by this repository. TOTP flows are implemented but require `ADMIN_TOTP_SECRET` and Admin enrollment in production; PostgreSQL RLS is not configured. Failed logins are throttled by client IP and a hashed-username bucket, but there is no long-term account lockout.
- The dashboard supports the existing records and bounded account workflows; global branding/security changes and deployment controls are intentionally not available as website actions.
- The Super Admin can configure official Facebook, Instagram, Discord, and hosted newsletter signup URLs in Site settings. Only configured HTTPS destinations are exposed publicly; newsletter visitor emails are not collected by this site.
- Next.js `/code-lab` runs local Python, JavaScript, and TypeScript; TypeScript transpilation does not perform semantic type-checking or resolve imported modules. Legacy `/programs.html` additionally runs in-browser SQLite, sandboxed HTML preview, and interactive stdin for Python/JavaScript/TypeScript; Java, C, C++, C#, PHP, Swift, Kotlin, Go, Rust, Scala, Dart, R, and Ruby remain unavailable there. No Docker or remote compiler service is configured. Browser workers cannot provide hard memory limits or a robust hostile-code sandbox; do not enter credentials or sensitive data.
- The public selection check reveals a membership decision to a high-entropy private reference; legacy 12-character references remain accepted for compatibility. Rotate/reissue legacy references before production and review privacy, consent, and retention requirements before collecting real student data.
