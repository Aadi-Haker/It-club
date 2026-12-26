# Code Lab

The Next.js Code Lab is available at `/code-lab`. The original `programs.html` remains available as a compatibility page.

## Current functionality

- Search and filter the requested language catalog by category.
- View each entry's identifier, file extensions, highlighting identifier, runtime status, security boundary, and documentation link.
- Edit snippets using the self-hosted Monaco editor with paired delimiters, bracket-pair colors, indentation, line numbers, autocomplete, error markers, find/replace, formatting actions, and a dark theme. Local formatting providers are available for JavaScript/TypeScript, HTML, CSS, and JSON; a Python formatter is not configured. Monaco uses same-origin package assets; its required inline style-element and style-attribute permissions are scoped to `/code-lab` and do not permit inline scripts or external origins.
- The legacy `programs.html` page uses the local Monaco editor when its pinned assets load, with a basic textarea fallback; the page keeps source when switching between Editor and Output tabs.
- Copy or download the current snippet, or save/load one snippet in the current browser's local storage.
- Follow the three numbered practice tasks, reveal hints, check completion status, and reset the editor to the selected language's starter. Task checks inspect source text and save/download state only; they do not compile or execute code. Progress is kept in the current page session.

## Execution and privacy

The Next.js Code Lab supports browser-local Python through the pinned Pyodide `0.29.3` runtime, JavaScript through a dedicated browser Worker, and TypeScript through the pinned TypeScript `5.9.3` transpiler loaded from a same-origin route. TypeScript is transpiled and run inside a fresh JavaScript Worker; this performs syntax transpilation only, not semantic type-checking, and does not resolve imported modules. These are the only three executable catalog entries; the other 151 languages remain selectable for editing/highlighting but are explicitly unavailable to run. No server-side runner or remote compiler receives source code or program input.

The isolated runner frame uses `sandbox="allow-scripts"` without `allow-same-origin`; JavaScript and TypeScript run in fresh Workers, while Python keeps a dedicated Pyodide Worker warm after normal completion to avoid repeatedly loading the WebAssembly runtime. Each Python run still receives a fresh stdin queue and globals dictionary; Stop, timeout, output-limit, and runtime-load failure terminate the worker. The runner forwards line-based input, separates stdout/stderr, and reports TypeScript transpilation diagnostics with line numbers, runtime errors, and elapsed time. Pyodide `0.29.3` files and the pinned TypeScript `5.9.3` compiler are served from local npm packages through versioned same-origin routes; no CDN fallback is used. Source is limited to 100,000 UTF-8 bytes, input to 32,000 bytes, combined output to 100,000 characters, and a run is stopped after 20 seconds. A one-second per-tab cooldown is an accidental-repeat guard only and can be bypassed; it is not an abuse/rate-limit boundary.

Workers can be terminated but browser memory usage cannot be reliably hard-capped. These controls do not make arbitrary hostile code safe and do not provide an operating-system sandbox. The legacy page CSP limits Worker connections to same-origin worker/runtime assets; missing Pyodide assets produce a visible load failure instead of fabricated output. Do not enter credentials or sensitive data.

Local save stores one JSON snippet under `itclub-code-lab-snippet-v1` in the current browser profile. It is not account-synced or sent to the backend. Users can use **Download source** to keep a portable copy. The editor does not provide multi-file projects, courses, quizzes, or public sharing yet.

## Legacy `programs.html` runner

The legacy `/programs.html` page has five local modes: Python, JavaScript, TypeScript, SQLite, and an HTML preview. Python, JavaScript, TypeScript, and SQL execute in a fresh Blob Worker created from locally fetched `code-lab-worker.js`; the page-scoped CSP limits Worker connections to that script, local Pyodide/SQLite assets, and the public footer settings projection. TypeScript uses the locally served TypeScript `5.9.3` transpiler and runs the emitted JavaScript in the same Worker; this performs syntax transpilation only, without semantic type-checking or module imports. Interactive Python `input()` and the JavaScript/TypeScript `input()` helper read lines typed in xterm.js and submitted with Enter. Blank lines are input; Ctrl+D on an empty line signals EOF; Stop or Ctrl+C terminates the worker. The active-execution watchdog pauses while waiting for input and resumes after a line arrives; a separate five-minute input-idle timeout cancels a run abandoned at a prompt. The HTML preview uses a separate sandboxed frame. SQL uses a fresh in-memory SQLite database per run through pinned `sql.js` `1.17.0`; there is no persistence between runs. Java, C, C++, C#, PHP, Swift, Kotlin, Go, Rust, Scala, Dart, R, and Ruby are selectable for editing but clearly unavailable to execute. No Docker runner, remote compiler, or backend code-execution endpoint is configured, and the page does not send snippets or stdin to an external compiler.

The legacy runner accepts source up to 1,000,000 UTF-8 bytes, stdin up to 1,000,000 UTF-8 bytes per run, each interactive input line up to 16,384 bytes, and captures at most 10,000,000 output characters. Active execution is limited to 60 seconds, excluding time spent waiting for input; input idle is limited to five minutes. Pyodide `0.29.3`, Monaco `0.58.0`, xterm.js `6.0.0`, `sql.js` `1.17.0`, and TypeScript `5.9.3` are served from pinned local npm package assets; no CDN fallback is used by this page. SharedArrayBuffer-based synchronous input requires `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on the top-level `programs.html` page. The page-scoped CSP permits `unsafe-eval` only on `/programs.html` for the Worker-hosted language runtime and limits connections to the worker source, local runtime asset paths, and public footer-settings endpoint; Monaco's inline style and data-font exceptions are also scoped to this route. Source maps are not publicly served. Each execution gets a fresh worker and SQLite database; Stop and timeout terminate the worker, and cancellation ignores stale results. Browser workers have no reliable hard memory quota and are not an OS-level hostile-code sandbox; do not enter credentials or sensitive data.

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