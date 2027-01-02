# Code Lab

The Next.js Code Lab is available at `/code-lab`. The original `programs.html` remains available as a compatibility page.

## Current functionality

- Search and filter the requested language catalog by category.
- View each entry's identifier, file extensions, highlighting identifier, runtime status, security boundary, and documentation link.
- Edit snippets using the self-hosted Monaco editor with paired delimiters, bracket-pair colors, indentation, line numbers, autocomplete, error markers, find/replace, formatting actions, and a dark theme. Starter examples are available for the 18 languages shown on the legacy `programs.html` page; the broader catalog remains editable, with blank starters where none are configured. Local formatting providers are available for JavaScript/TypeScript, HTML, CSS, and JSON; a Python formatter is not configured. Monaco uses same-origin package assets; its required inline style-element and style-attribute permissions are scoped to `/code-lab` and do not permit inline scripts or external origins.
- The legacy `programs.html` page uses the local Monaco editor when its pinned assets load, with a basic textarea fallback; its editor area is at least 600 px tall on desktop and adapts to a 480 px minimum on narrow screens. The page keeps source when switching between Editor and Output tabs.
- Copy or download the current snippet, or save/load one snippet in the current browser's local storage.
- Follow the three numbered practice tasks, reveal hints, check completion status, and reset the editor to the selected language's starter. Task checks inspect source text and save/download state only; they do not compile or execute code. Progress is kept in the current page session.

## Execution and privacy

HTML, CSS, JavaScript, TypeScript, and SQL (SQLite WASM) run in the browser. HTML and CSS previews use a frame with `sandbox="allow-scripts"` and a restrictive content security policy that blocks network requests and access to the Code Lab page. JavaScript and transpiled TypeScript use the existing isolated browser runner. SQLite creates a fresh in-memory database for each run. TypeScript transpilation does not provide semantic type-checking or module resolution.

When configured, Python, C, C++, C#, PHP, Go, Rust, Ruby, R, Kotlin, Scala, Dart, and Swift use same-origin Next.js proxy routes to reach the Flask execution service. The browser never receives the Flask API key. Redis/RQ queues each run, and the worker executes it in a disposable Docker container with network disabled, a read-only root filesystem, a non-root user, and CPU, memory, PID, output, compile, and execution limits. Syntax/compile phases are capped at 120 seconds, runs at 60 seconds, and the entire container at 180 seconds. The Code Lab reports queue position, stdout, stderr, compile errors, runtime errors, exit code, and elapsed time; Stop requests job cancellation. If Flask is offline, browser fallbacks remain available where the local runtime supports them. C, C++, C#, Go, and Rust require the Flask sandbox in this workspace.

Set `CODE_LAB_EXECUTION_API_URL` on the Next.js server and, when the Flask service requires a key, set server-only `CODE_LAB_EXECUTION_API_KEY` to a key listed in the service's `API_KEYS`. Keep the Flask service on a private address reachable from the Next.js server and worker. See [`../execution-platform/README.md`](../execution-platform/README.md) for Compose setup, image preloading, API limits, Swift limitations, and production hardening.

Swift uses the Linux Swift 6 container. macOS/iOS SDKs, Apple frameworks, simulator/device builds, and code signing need a dedicated macOS runner. Browser execution cannot reliably hard-limit memory. Do not enter secrets into programs.

Local save stores one JSON snippet under `itclub-code-lab-snippet-v1` in the current browser profile. It is not account-synced or sent to the backend. Users can use **Download source** to keep a portable copy. The Next.js `/code-lab` editor does not provide multi-file projects, courses, quizzes, or public sharing yet; the legacy C workspace has separate multi-file support.

## Legacy `programs.html` runner

The legacy `/programs.html` page has nine browser-local execution runtimes (Python, JavaScript, SQL, Java, C, TypeScript, PHP, R, and Ruby) plus a sandboxed HTML preview. They execute in a fresh Worker created from locally fetched `code-lab-worker.js`; the page-scoped CSP limits Worker connections to that script and pinned same-origin runtime assets. Interactive input is available through xterm.js; lines are submitted with Enter, blank lines are input, Ctrl+D on an empty line signals EOF, and Stop or Ctrl+C terminates the worker. The active-execution watchdog pauses while waiting for input and resumes after a line arrives; a separate five-minute input-idle timeout cancels a run abandoned at a prompt. SQL uses a fresh in-memory SQLite database per run through pinned `sql.js` `1.17.0`; there is no persistence between runs. The legacy page's optional local Docker runner is separate from the queued Flask service used by the Next.js `/code-lab` page.

Java runs exclusively in the browser using the self-hosted Java WebAssembly compiler/runtime; it detects public class names for the source filename and accepts `Scanner` input inline in the Output console, including space-separated tokens. C++, C#, Swift, Kotlin, Go, Rust, Scala, and Dart use version-pinned local Docker images after the same-origin API verifies the Docker daemon, image, and real Hello World/input smoke tests. C is primary browser-local: self-hosted `@yowasp/clang` 21.1.4-3 compiles C17 to WASI WebAssembly, and the local browser worker runs it with a virtual filesystem, standard WASI libc/math support, interactive stdin, 120-second active execution timeout, and Stop cancellation. The C workspace can load flat-named `.c`/`.h` project files; files are stored in this browser profile and compiled together with `main.c`, with a 1 MB aggregate source limit. The pinned GCC Docker runner remains an optional single-file fallback only when its image passes the existing smoke checks. Source and input stay on the local page/worker or same-origin local API. No remote compiler receives source or input. See [`code-lab-docker.md`](code-lab-docker.md) for optional Docker image setup.

The legacy browser runner accepts source up to 1,000,000 UTF-8 bytes, stdin up to 1,000,000 bytes per run, each interactive input line up to 65,536 bytes, and captures at most 10,000,000 output characters. Active execution is limited to 120 seconds, excluding time waiting for input; input idle is limited to five minutes. Pyodide `0.29.3`, YoWASP Clang `21.1.4-3`, TypeScript `5.9.3`, PHP 8.4 via `php-cli-wasm` `0.2.0`, WebR `0.6.1`, Ruby 3.4 WASI `2.11.1`, Monaco `0.58.0`, xterm.js `6.0.0`, and `sql.js` `1.17.0` are pinned npm package assets served from the same origin; no CDN fallback is used. Install once with `npm --prefix frontend ci`; the C compiler bundle and WASM are then served from `/assets/vendor/yowasp-clang/21.1.4-3/` for local/offline use. SharedArrayBuffer stdin requires `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on `programs.html`. Docker-backed runs accept source and stdin up to 1 MB, output up to 10 MB, and run for at most 120 seconds with no more than two active containers. Docker execution is a local development feature, not a production or multi-tenant service. Browser workers have no reliable hard memory quota; do not enter credentials or sensitive data.

## Validation

From the repository root, install the pinned legacy assets once and run the focused checks:

```powershell
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend test -- lib/legacy-python-runner.test.ts
npm --prefix frontend run lint
npm --prefix frontend run typecheck
npm --prefix frontend run build
.\backend\.venv\Scripts\python.exe -m pytest -q backend\tests\test_code_lab_runner.py backend\tests\test_static_site_server.py
```
