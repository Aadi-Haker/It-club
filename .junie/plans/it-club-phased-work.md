# IT Club Website Phased Work Plan

## Working rules

- Execute only one phase at a time. After each phase, run the relevant checks, report what is done, incomplete, and required from the owner, then wait for the owner to say `continue` before beginning the next phase.
- Preserve the existing `frontend/` and `platform/` projects; do not delete or rewrite either one.
- Follow established backend roles, CSRF protections, rate limits, validation, and UI conventions. Add forward-only Alembic migrations and tests for persistent feature changes. Never delete, reset, or replace an existing database.
- Do not invent member profiles, events, projects, or results. Preserve the selection check by student name exactly as it currently works.
- Show phase changes and verification results before committing. Commit phases separately only after those results have been shown; ask before any push.
- Never rewrite Git history or force-push without first explaining the effects and receiving explicit approval.

## Phase 1 — Security and CI

1. Read the README and inspect the relevant code and repository state. Preserve the existing unrelated plan files.
2. Verify and copy the committed `test_itclub.db.pre-super-admin-control-center-*.bak` outside the repository without overwriting an existing file; record hashes to confirm the copy. Preserve the working database and make a separate current database backup before changing session rows.
3. Add database and backup-file exclusions to `.gitignore` and `.dockerignore`; untrack only the committed backup while retaining local copies.
4. Inspect tracked paths and repository history for database files, real `.env` files, and credential-like material. Report findings without exposing secret values. Do not rewrite history until explicit approval.
5. Revoke existing admin sessions only in the verified local `test_itclub.db`, preserving all other database rows.
6. Confirm the Pillow pin, Python versions, Pillow API compatibility, and ImageMath use; run backend tests and the Python dependency audit with no exceptions other than the specifically approved CVE exception if it remains necessary.
7. Attempt the API image build and the integration workflow's Compose, migration, readiness, smoke, and browser-test sequence where the local environment permits. Diagnose the GitHub Actions annotation warning and address it only within scope.
8. Report every completed check and blocker, list owner actions (including the history-rewrite decision), show the diff, and wait before advancing.

## Phase 2 — Project showcase and member profiles

- Inspect the existing API, migrations, public site, and Admin Console before designing models and workflows.
- Add project fields and search/filter behavior, with admin approval before public publication.
- Add private-by-default member profiles, explicit member consent, admin approval, profile photos, skills, projects, badges, and GitHub links; keep team-page bio/links admin-editable.
- Add forward-only migrations and focused authorization, consent, validation, and publication tests. Do not manufacture content.
- Run phase checks and report completion, gaps, and owner actions; wait for `continue`.

## Phase 3 — Coding challenges

- Add weekly challenge management, submission records, admin review, points, and leaderboard behavior using the existing authorization and rate-limit patterns.
- Never execute submitted code on the production server; keep submissions as data and do not add a production code-execution path.
- Add migrations and tests for permissions, submission handling, review, scoring, and leaderboard cases.
- Run phase checks and report completion, gaps, and owner actions; wait for `continue`.

## Phase 4 — Events

- Add per-registration QR codes, authorized admin check-in, attendance listing, and duplicate-check-in protection.
- Add uniquely identified certificates and a public verification page that reveals only the intended verification result.
- Add online inter-school hackathon team registration, project submission, judging, and publication of results; publish only real approved results.
- Add migrations and tests for QR/check-in uniqueness, certificate verification, access control, and hackathon workflow.
- Run phase checks and report completion, gaps, and owner actions; wait for `continue`.

## Phase 5 — Content and reach

- Add Web, Python, AI, and Cybersecurity learning roadmaps and a blog with admin approval.
- Add English/Nepali language switching without breaking existing content or the student-name selection check.
- Improve SEO metadata, Open Graph, structured data, and sitemap; validate mobile layout, accessibility, and loading behavior.
- Add tests and content validation proportional to the affected behavior; run phase checks and report completion, gaps, and owner actions; wait for `continue`.

## Phase 6 — Launch and reuse

- Make club name, logo, and colors configurable while preserving safe defaults and the existing site behavior.
- Update project documentation and write a step-by-step deployment guide that identifies required accounts, expected costs, and secrets without including secret values.
- Do not deploy or publish without explicit owner approval. Do not claim production readiness without environment-specific verification.
- Run final checks and report done, not done, and owner actions, including any deployment prerequisites.