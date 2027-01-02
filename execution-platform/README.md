# Code Studio execution platform

This folder provides the Flask + Redis/RQ backend used by the existing Next.js `/code-lab` page. The Code Lab calls it through same-origin Next.js proxy routes. The service exposes `POST /api/run`, `GET /api/jobs/<id>`, and `GET /api/languages`, plus `POST /api/jobs/<id>/cancel`. Its included static Monaco client is a small standalone demo; the main Code Lab interface remains in `frontend/`.

## Project structure

```text
execution-platform/
├── app.py              Flask routes, CORS, validation, rate limits, RQ submission
├── worker.py           RQ worker, ephemeral Docker volume/container lifecycle
├── runner.py           pinned images and per-language compile/run commands
├── static/index.html   responsive Monaco client and browser-local runtimes
├── compose.yaml        Redis, API, and horizontally scalable worker service
├── Dockerfile          API/worker Python image
├── requirements.txt    pinned Flask, Redis/RQ, and Docker SDK dependencies
├── tests/test_app.py   API validation, CORS, rate-limit, queue, and job-result tests
└── .env.example        local origins, optional API keys, limits
```

The Flask API never launches source code or a compiler. It validates and rate limits requests, then queues them in Redis. An RQ worker provisions a temporary Docker volume, stages source and stdin there, and starts a disposable, network-disabled container. Source and input remain in Redis/temporary runner storage only until the job and its configured result TTL expire. Jobs expire after 10 minutes; queued jobs expire if not started after 5 minutes.

## Local setup

Requirements: Docker Desktop or a Linux Docker Engine, Docker Compose, and a browser with network access for the pinned Monaco and SQLite/TypeScript browser assets.

```sh
cd execution-platform
cp .env.example .env
docker compose up --build --scale worker=2
```

The API and standalone demo are at `http://127.0.0.1:5000/`; the integrated IDE is `http://127.0.0.1:3000/code-lab` after configuring the Next.js server URL. The API language catalog is at `http://127.0.0.1:5000/api/languages`. Redis has no persistence in this development compose file. The API is published on loopback only. The worker can only use images already present on the Docker host; it does not pull images as a side effect of a code run.

Before enabling server languages, pre-pull the required version-pinned images. Images take substantial disk space, especially the full compiler/toolchain images:

```sh
docker pull python:3.12.8-alpine
docker pull eclipse-temurin:21.0.6_7-jdk-alpine
docker pull gcc:14.3.0-trixie
docker pull mcr.microsoft.com/dotnet/sdk:9.0.200-alpine3.21
docker pull php:8.4.4-cli-alpine3.21
docker pull golang:1.24.0-alpine3.21
docker pull rust:1.85.0-alpine3.21
docker pull ruby:3.4.2-alpine3.21
docker pull r-base:4.4.3
docker pull gmazzo/kotlin:2.0.20-eclipse-temurin-21
docker pull sbtscala/scala-sbt:eclipse-temurin-21.0.8_9_1.11.7_3.7.4
docker pull dart:3.7.0-sdk
docker pull swift:6.0.3
```

Set `ALLOWED_ORIGINS` to the exact origin(s) serving the browser client. If the frontend is served separately, add its origin (scheme, hostname, and port only) and configure the browser request URL in the client as appropriate for your deployment. Set comma-separated `API_KEYS` to require `X-API-Key` on every API request; leave it empty for a local-only setup. The example UI has a password field for a key and keeps it in memory only. Run submissions default to 20/minute per IP/key, status polling to 120/minute, and the queue rejects new work at 1,000 waiting jobs; tune these with the environment settings.

When the Code Lab calls Flask through Next.js, set `TRUST_CODE_LAB_PROXY_IP=true` only when the Flask API is private to that trusted proxy. The proxy forwards a validated client IP from `X-Real-IP` or `X-Forwarded-For`; configure the public ingress to overwrite untrusted forwarding headers before they reach Next.js. Otherwise, leave this option false and rate limits use Flask's direct peer address.

## API

```http
POST /api/run
Content-Type: application/json

{"language":"cpp","code":"#include <iostream>\nint main(){std::cout << \"Hi\\n\";}\n","stdin":""}
```

The response is `202 Accepted` with a `job_id`. Poll its `status_url`; statuses include `queued`, `started`, `finished`, and `failed`. A finished result has `stdout`, `stderr`, `compile_error`, `runtime_error`, `execution_time_ms`, `exit_code`, `timed_out`, and `output_limited`. `POST /api/jobs/<id>/cancel` requests cancellation and kills a running sandbox. Request source is limited to 100 KB, stdin to 32 KB, and combined output to 100 KB. A job has a 180 second wall-clock ceiling.

`GET /api/languages` reports both `browser` and `backend` runtimes. Browser HTML/CSS/JavaScript/TypeScript and SQL (SQLite) run only in the local client. The TypeScript client transpiles without semantic type checking or module resolution. SQL uses a new in-memory database on each run.

Browser Workers and sandboxed iframes keep local runs responsive and isolate page access, but browsers do not provide a reliable hard memory ceiling for hostile code or very large SQL results. Stop terminates the SQL worker or preview frame. Avoid entering secrets into programs.

## Adding a backend language

1. Add a stable identifier, display name, mode, and pinned image to `LANGUAGES` in `app.py`.
2. Add a `Runtime` entry to `RUNTIMES` in `runner.py`. Give it a source filename and fixed command; add `compile_command` when compilation is separate.
3. Ensure the pinned image contains `sh` and the required toolchain, works as UID 65534, writes generated files only under `/tmp`, and needs no network at compile or runtime.
4. Add the image to the pre-pull list above and smoke-run it before deployment.

The user's code is mounted as a read-only Docker volume and is never interpolated into the fixed runner shell command. Separate syntax/compile phases are capped at 120 seconds and run phases at 60 seconds; the whole disposable container has a 180-second wall-clock ceiling. Compile diagnostics are returned separately from runtime errors.

The initial Python and C++ entries are direct single-file and compile-then-run examples:

```python
"python": Runtime("python:3.12.8-alpine", "main.py",
                   "python -I /workspace/main.py < /workspace/stdin.txt")
"cpp": Runtime("gcc:14.3.0-trixie", "main.cpp",
               "/tmp/program < /workspace/stdin.txt",
               "g++ -O0 -std=c++20 /workspace/main.cpp -o /tmp/program")
```

JavaScript runs in the browser iframe path in `static/index.html`; the iframe is sandboxed, has a restrictive CSP, and its console is relayed as text. TypeScript is transpiled locally before entering that same frame. The same approach keeps HTML/CSS/JS low-latency and avoids queueing small browser runs.

Swift is gated to the Linux `swift:6.0.3` runner. It supports Swift programs compatible with that Linux toolchain; macOS and iOS SDKs, Apple frameworks, simulator/device builds, and code signing are not available. Route those workloads to a separately managed macOS runner or leave them disabled.

## Production hardening checklist

- Put the runner on a dedicated, disposable VM or isolated node pool. The Compose worker has access to `/var/run/docker.sock`, which is effectively host-root access; do not deploy this worker beside sensitive workloads.
- Place the API behind TLS, set exact `ALLOWED_ORIGINS`, configure API keys or authenticated principals, and tune the shared Redis rate limit for the expected traffic.
- Use a private Redis with authentication/TLS, persistence and eviction policy appropriate to queued jobs, network ACLs, memory limits, and monitoring. Never publish Redis or the Docker socket.
- Use gVisor, Kata Containers, Firecracker, or a managed sandbox runner if the threat model includes deliberate container escapes. Docker containers share the host kernel.
- Pin images by digest after reviewing updates; pre-pull and smoke-test them. Keep network disabled for run containers and ensure build tools do not require downloads.
- Add queue depth/admission limits, per-user quotas, audit events without source contents, worker concurrency limits, alerting, and automated cleanup for abandoned volumes/containers.
- Review compiler-specific cache/temp behavior, CPU/memory/PID/time/output limits, image CVEs, and denial-of-service behavior before turning on each language.
- Terminate TLS at a trusted edge. Do not trust arbitrary `X-Forwarded-For`; this starter rate-limits by the direct peer address.

Each RQ worker processes one job at a time. Scale the worker service horizontally for more queue throughput, while accounting for compiler memory and CPU costs on the runner host. This sample is not a hardened public multi-tenant service until the isolation boundary, identity, operational controls, and runner host are designed for that deployment.

## API tests

From this folder, install `requirements.txt` in a Python environment and run:

```sh
python -m unittest discover -s tests -v
```

These tests use mocked Redis and RQ objects. They cover API behavior without starting Docker; execution inside the runner containers still needs a Docker-enabled integration environment.
