# Testing and continuous integration

## Local checks

Use Python 3.11 or newer for backend dependencies and Node.js 20.9 or newer for the frontend. From any directory inside the Git checkout in PowerShell:

```powershell
$repoRoot = (git rev-parse --show-toplevel).Trim()
& (Join-Path $repoRoot 'backend\scripts\setup-local.ps1') -ForTests
Set-Location $repoRoot
.\backend\.venv\Scripts\python.exe -m pytest -q backend\tests
npm --prefix frontend ci
npm --prefix frontend run lint
npm --prefix frontend run typecheck
npm --prefix frontend test
```

## Before pushing: responsive integration checks

With the Docker Compose integration stack running and healthy on `http://127.0.0.1:18001`, set the E2E credentials to the Super Admin configured for that stack and run this from the repository root in PowerShell:

```powershell
$env:E2E_ADMIN_USERNAME = 'your-compose-super-admin'
$env:E2E_ADMIN_PASSWORD = 'your-compose-super-admin-password'
.\frontend\scripts\verify-push.ps1
```

The script runs frontend lint, TypeScript typechecking, then the same four responsive public/admin Playwright specs used by the integration workflow, serially. It defaults both `ITCLUB_E2E_BASE_URL` and `ITCLUB_LEGACY_SITE_URL` to `http://127.0.0.1:18001`; pass `-BaseUrl` or `-LegacySiteUrl` for a different local stack. The script does not start, stop, or reset services and refuses to continue when the E2E admin credentials are missing. It is a manual pre-push check, not an installed Git hook.

To check the optimized Next.js build, set the three `NEXT_PUBLIC_*` values to public HTTPS origins without credentials, paths, query strings, or fragments; localhost, IP literals, and reserved example domains are rejected. Then run `npm --prefix frontend run build`. The values are build-time configuration; use real origins only for a deployment build.

## GitHub Actions

`.github/workflows/ci.yml` runs on pushes, pull requests, and manual dispatch. The backend job installs the pinned requirements, runs pytest, runs `pip-audit`, and builds the API Docker image. The frontend job installs from `package-lock.json`, runs ESLint, TypeScript, Vitest, `npm audit`, and a production build with non-deployed validation origins.

## Coverage boundaries

See [`PERFORMANCE_TESTING.md`](PERFORMANCE_TESTING.md) for the controlled load-test protocol and required capacity measurements. No load or production-capacity claim is implied by the unit-test suites.

The current suites cover API behavior and selected regressions, plus frontend schemas, Code Lab task progression/catalog behavior, admin API URL configuration, and the isolated legacy Python runner. They do not replace database-service integration against production PostgreSQL/Redis, browser end-to-end testing, load testing, deployment verification, or a full security assessment. Docker image builds are part of CI; local Docker runtime checks require a running Docker daemon.

Backend tests use a unique temporary SQLite database per test process and remove it when pytest exits; they do not read or modify the repository's ignored `test_itclub.db` file.