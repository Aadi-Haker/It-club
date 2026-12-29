# Performance testing plan

## Purpose and safety boundary

This plan describes how to measure the IT Club API and web application without exposing production systems or real personal data to load. It is a test plan, not evidence that any throughput or concurrency target has been achieved. Do not run load tests against production, a shared school network, or a database containing real member data.

Run only in an owner-approved, isolated staging environment using the release candidate, production-like service topology, synthetic records, and disposable database/cache/media/queue services. Confirm a tested restore point and an operator who can stop the run before generating traffic. Do not copy production records into staging. Stop immediately for unexpected 5xx responses, data-integrity failures, sustained resource exhaustion, or impact outside the test environment.

## Workload and staged execution

Use a maintained load generator (for example, k6 or Locust) from a controlled runner. Keep it out of application/runtime dependencies. Version the workload script and record its commit, generator version, runner location/size, application image, configuration, and synthetic dataset with every result.

Exercise representative traffic separately and in a mixed scenario:

- Public reads: health/readiness, events, published content, site settings, and published gallery pages/photos, including cache-warm and cache-cold runs.
- Public writes: membership, event registration, and contact submissions with valid consent, synthetic values, unique idempotency keys, and an isolated disposable database. Include duplicate retries and expected validation/rate-limit responses; clean up only the test dataset after preserving the result evidence.
- Administrative reads/writes: only with a dedicated staging account, valid CSRF/origin behavior, bounded pagination, and test records. Do not reuse real administrator credentials.
- Static delivery: representative HTML, CSS, JavaScript, and image assets through the intended staging edge; measure the API and edge separately where possible.

Begin with a low-rate smoke run, then increase concurrency in measured steps (for example 100, 500, 1,000, and 5,000 clients). Choose higher steps based on observed headroom and the approved staging budget. Test the stated 100,000–200,000 simultaneous-request scenario only if the isolated infrastructure is sized for it; otherwise report the highest tested level and leave the target unverified. Define concurrency, request arrival rate, think time, keep-alive behavior, and request mix explicitly so a client count is not mistaken for requests per second.

For each approved level, use a short warm-up, a steady-state interval, a bounded spike (such as twice the steady-state arrival rate), and a recovery interval. Record exact durations and rates. Do not extend a run when the stop conditions are met. Repeat the steady-state case enough times to distinguish a stable result from noise; preserve raw generator output and service telemetry.

## Required measurements

Report these values overall and by route/workflow, with timestamps and the tested concurrency/arrival rate:

- Offered and completed requests per second, active concurrency, and dropped/queued client work.
- p50, p95, and p99 latency; timeouts; connection failures; and HTTP error rate broken down by status. Separate expected `429` responses from unexpected errors.
- API/worker CPU, memory, process/thread counts, restarts, and container throttling; edge CPU and network where available.
- PostgreSQL active/idle/pool connections, pool wait time/exhaustion, slow-query samples, lock waits, and storage utilization.
- Redis connection and memory use, rate-limit/cache operation latency, cache hit rate, and evictions.
- Celery queue depth and oldest-message age, task duration/failure rate, and whether backlog drains after the spike.
- Recovery time after the spike: time until latency/error rate and resource/queue levels return to the approved steady-state band.

Use the provisioned Prometheus/Grafana panels for p95/p99 latency, HTTP errors, cache hit ratio, pool utilization, and queue health, and correlate them with generator timestamps. Add measurement only through approved staging telemetry; never enable request-body, form, credential, cookie, or token logging for a test.

## Acceptance and reporting

Before a run, the service owner must approve per-workflow p95/p99 latency, error-rate, resource-headroom, database-pool, cache, queue, and recovery thresholds. There are deliberately no universal SLO numbers in this document: thresholds depend on the selected host, service sizes, and the school's acceptable user experience. A run passes only when it meets those approved thresholds, has no lost or duplicated business writes, does not grow an unbounded queue, and recovers within the approved interval.

Publish a report with the scenario, test environment, exact versions/configuration, synthetic-data volume, run dates, raw result links, all required metrics, threshold decisions, bottlenecks, deviations, and follow-up work. State the highest concurrency actually measured and whether it passed. A lower-level pass, a local Compose test, or a dashboard existing is not evidence for the 100,000–200,000 target or production capacity.

## Current evidence

No load generator run, production-like staging environment, or capacity result was available during the 2026-12-28 repository audit. This plan does not assert a performance pass; production capacity and the 100,000–200,000 concurrency scenario remain unverified.