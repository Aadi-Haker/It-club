# Repository audit report — 2026-12-28

## Executive summary

The repository is a multi-surface IT Club site: canonical static pages served by FastAPI, a browser Admin Console, an optional Next.js frontend, and a separate `platform/` Next.js app. A focused source review and local test baseline found the reviewed public-form, registration, session, upload, static-path, and admin-rendering paths consistent with their existing security controls and regression tests; no new application-code defect was confirmed in those paths. The only implementation change from this audit is a documented, production-safe performance test plan and links to it.

This is **not** a complete file-by-file audit, penetration test, accessibility conformance assessment, production deployment, or load-test result. The application cannot be rated 10/10 because production privacy approval and operational verification remain outstanding, and the 100,000–200,000 concurrency target has not been measured.

## Scope and evidence

| Area | Inspected / verified | Status and boundary |
|---|---|---|
| Repository architecture | Root public pages, `backend/app/`, Alembic history, `admin/`, `frontend/`, `platform/`, Compose/workflow files, and project runbooks | Architecture is multi-app and incrementally migrated; `platform/` is distinct from the canonical site. This was an inventory and targeted review, not a line-by-line review of every file. |
| Frontend | Public route sources, shared theme/navigation/form code, Admin Console rendering paths, Next.js security proxy/config | Static server served homepage and assets, but no DOM/visual snapshot or full route walk was completed because the IDE Browser tab was closed. API-dependent routes were not validated through the static-only server. |
| Backend/API | Form schemas and handlers, event registration checks, reference-only selection lookup, public content reads, session validation, upload/gallery handling, static allowlist | Source review plus backend tests; not an independent penetration test or exhaustive route-by-route authorization test. |
| Database | SQLAlchemy models and migrations `0001`–`0015`; isolated test database behavior | Repository SQLite databases were not opened, copied, migrated, or modified. No PostgreSQL/Redis integration service or production migration was exercised. |
| Admin | Permission gates, paginated record paths, audit views, upload handlers, and API-derived HTML/text sinks | Reviewed output paths escape strings or use text nodes in the inspected renderers. No authenticated browser Admin workflow was run in this audit. |
| Authentication/security | Session rotation/revocation, CSRF/origin checks, request limits, image normalization, CSP/static-file handling, and idempotency implementation | No confirmed defect in these sampled paths. No independent ASVS assessment, fuzzing, penetration test, or full secret/dependency scan was completed. |
| Testing/build | Backend pytest, frontend and platform lint/type checks and unit suites, platform production build | Results listed below. E2E and the root Next.js production build were not run; the local API launcher applies migrations to the configured existing database, so it was not started. |
| Operations/privacy | CI, monitoring, deployment and production runbooks, privacy/retention gates | Documentation describes controls, but no live provider, production service, restore drill, alert-delivery test, or approved privacy notice was verified. |

## Findings register

Severity refers to user/business exposure if the issue remains; these entries are not penetration-test findings.

| ID | Severity | Location | Finding and impact | Disposition / verification |
|---|---|---|---|---|
| AUD-01 | High — launch gate | `privacy.html`, `docs/PRODUCTION_RUNBOOK.md` | Privacy notice placeholders, controller/contact details, and retention period still require school approval. Public personal-data submissions must not be enabled for real applicants before approval. | Not a code change. The runbook says production startup blocks on the draft notice/retention configuration. Owner approval remains required. |
| AUD-02 | High — operations | `docs/DEPLOYMENT.md`, `docs/PRODUCTION_RUNBOOK.md`, `docker-compose.production.yml` | No live provider/domain, production secrets/services, alert destination, backup destination, or restore drill was available to verify. Local Compose or a successful application build is not production evidence. | Not verified here. Select/approve infrastructure and run the documented launch and recovery gates. |
| AUD-03 | High — capacity | `docs/PERFORMANCE_TESTING.md` | The 100,000–200,000 simultaneous-request scenario has no measured result. Existing dashboards/alerts do not establish capacity. | A controlled load-testing plan was added and linked in `docs/TESTING.md` and `README.md`; no load test was run because no isolated, owner-approved staging environment was provided. |
| AUD-04 | Medium — supply chain | `.github/workflows/ci.yml`, `backend/requirements.txt` | A local Python dependency audit could not run because `pip-audit` is not installed in the existing backend environment. CI installs it and currently carries a documented Pillow advisory exception (`CVE-2026-137940`) pending an upstream fixed release. | Not verified locally. Both npm audits did run and reported zero vulnerabilities at audit time. Run the CI Python audit and review the exception before release. |
| AUD-05 | Medium — browser verification | `frontend/e2e/`, public HTML routes | Responsive and browser workflows were not independently executed in this session. The existing E2E suite and artifacts were present, but were not rerun; the IDE Browser tab closed before a snapshot. | Not verified here. Run the documented E2E suite with a controlled API/test database and dedicated credentials, then perform keyboard/screen-reader checks. |
| AUD-06 | Low — future compatibility | `platform/vitest.config.ts` | Vitest reports that its current CommonJS-loaded config uses ESM syntax and may need a `.mjs` extension or package module declaration when Vite changes the default config loader. Current tests pass. | Unresolved, non-blocking warning. Recheck and update the config when adopting the native loader or a future Vite major version. |

No functional source-code bug was confirmed in the reviewed flows, so no application logic, schema, or migration was changed. Do not treat this as proof that unreviewed files or all endpoints are defect-free.

## Verification results

- Backend: `312 passed, 4 skipped` using the project-local Python 3.11 environment and isolated test databases.
- Frontend: ESLint and TypeScript checks passed; Vitest reported `79 passed` across 15 files.
- Platform: ESLint and TypeScript checks passed; Vitest reported `3 passed`; the Next.js production build completed.
- Dependency scans: frontend and platform `npm audit --audit-level=high` each reported zero vulnerabilities. Python `pip-audit` was unavailable locally and was not installed during this audit.
- Not run: frontend Playwright E2E, root frontend production build, backend Docker image build, Docker/PostgreSQL/Redis integration, production migration, dependency audit for Python, load test, live deployment, backup/restore drill, or accessibility certification.
- The global shell reported Python 3.10 and Node 26, whereas the project documents Python 3.11+ and Node 20.9+; the backend test command used its local Python 3.11 virtual environment. Node 26 checks passed but do not replace validation on the documented/CI Node version.

## Quality and production-readiness assessment

**Overall evidence-based readiness score: 6/10; not 10/10.** This is a conservative estimate, not a security certification. The reviewed implementation and local automated checks are materially stronger than a prototype, but automated verification and source inspection cannot substitute for owner decisions and real operational evidence.

| Dimension | Assessment |
|---|---|
| Core code and local checks | Strong baseline in the reviewed paths; backend/frontend/platform tests and checks passed. |
| Security/privacy | Many controls are present, but no independent assessment was performed and the privacy/retention launch gate remains open. |
| Database/deployment | Migrations and runbooks exist; production database compatibility, deployment, rollback, and restore were not exercised. |
| Performance | Monitoring is provisioned and a test plan now exists; no realistic load or capacity result exists. |
| UX/accessibility | Responsive/E2E test sources exist, but no browser snapshot, manual keyboard run, screen-reader run, or WCAG audit was completed. |

**Before/after estimate: 6/10 → 6/10.** The performance plan and findings register improve documentation, but no application behavior or production environment changed, so the readiness score appropriately remains unchanged. The estimate is approximate because no independently scored baseline or complete file-by-file audit was available.

## Worktree preservation note

The final observed `git status --short` included modified frontend-generated files (`frontend/next-env.d.ts`, `frontend/test-results/.last-run.json`, and `frontend/tsconfig.tsbuildinfo`), an untracked `backend/pytest.ini`, and multiple untracked frontend browser-test result directories. New audit documentation and README/testing-guide edits are intentional; ownership of the other files and whether any changed before or during this session could not be established. None were reverted, deleted, or cleaned. Review `git status --short` before any further test or cleanup operation.