---
sessionId: session-261225-144930-gkkh
---

# Requirements

### Overview & Goals
Reconcile the requested Code Lab behavior with the implementation already present, address reproducible runtime reliability gaps, add browser-local TypeScript to both Code Lab experiences, investigate the remaining legacy language cards, and improve the legacy editor's usable height. Keep `/code-lab` as the canonical IDE and `programs.html` as its compatibility experience; do not duplicate or rebuild completed functionality.

### Scope
- Verify the existing Monaco editor, browser-local execution, line input, output/error reporting, Stop/watchdog behavior, source persistence, and responsive layout.
- Preserve the canonical Next.js Python/JavaScript/TypeScript support matrix. Evaluate all 18 legacy `programs.html` cards and extend its matrix only with genuinely browser-local runtimes, keeping Python, JavaScript, TypeScript, in-memory SQLite, and sandboxed HTML preview intact; improve the editor's visible height without breaking responsive layout.
- Keep unsupported entries clearly unavailable; TypeScript transpilation and any additional language runtimes must remain local to the browser and never transmit source/input to a compiler service or backend.
- Investigate the historical intermittent Python `LOADING PYTHON` test stall against the project-aware server. If reproducible, make initialization failures and timeouts visible and recoverable rather than leaving a run stuck.
- Retest required programs for every enabled runtime and report unavailable language entries as unavailable, not as passing execution tests; do not imply all cards execute if no compatible tested local runtime exists.

### Scope Boundaries
- No external compiler, backend execution endpoint, native process, or container runner. A language may be enabled in the legacy page only if it can run with a pinned, locally served browser runtime in the existing sandbox architecture and passes real input/error/termination tests; otherwise it stays unavailable.
- TypeScript is transpiled locally in the existing sandboxed runner and executed by its JavaScript Worker; it does not introduce a remote execution service.
- Browser Workers and sandboxed frames improve separation but cannot guarantee a hard memory cap or provide an OS-level hostile-code sandbox. Do not represent these as strong isolation or server-side execution.
- Do not add a remote compiler, backend execution endpoint, native process, or container runner. Only pinned, locally served browser runtimes that pass real execution/input/error/termination tests may be enabled. Windows prerequisites are the existing Node.js/npm frontend setup, a browser with Web Workers and WebAssembly, and the project-aware server for legacy cross-origin-isolated stdin; Docker is not required for these browser-local modes.

# Technical Design

### Current Implementation
- `frontend/components/site-header.tsx` links to `/code-lab`; `frontend/app/code-lab/page.tsx` renders `CodeLabWorkspace` in `frontend/components/code-lab-workspace.tsx`. `docs/CODE_LAB.md` identifies `programs.html` as a compatibility page.
- The Next.js workspace uses Monaco and `frontend/lib/language-catalog.ts` lists 154 languages; Python (Pyodide), JavaScript, and TypeScript are the only runnable entries. `frontend/lib/code-lab-tasks.ts` practice checks inspect source/state and are not a compiler; actual execution is handled separately by the isolated runner protocol and worker assets.
- Next.js execution uses the sandboxed runner route under `frontend/app/code-lab/runner/`, local assets under `frontend/public/code-lab/runner/`, and versioned local Monaco/Pyodide routes. The UI provides line input, output streams, errors, elapsed time, limits, and worker termination.
- The legacy `programs.html` page uses `code-lab-legacy.js` and `code-lab-worker.js`: Python, JavaScript, TypeScript, and SQLite run in fresh browser Workers; HTML uses a sandboxed preview. Of its 18 language cards, 5 local modes run and 13 are marked unavailable. Interactive stdin depends on cross-origin isolation headers from the project-aware server. Monaco replaces the source textarea and its height is set by the legacy page styles.
- A historical E2E run at port `18010` remained at `LOADING PYTHON`; the same targeted legacy test later passed at port `18001` when served by `serve.py`. This suggests a server/asset-header or runtime-load mismatch, but the original failure cause is not proven. `frontend/e2e/code-lab.spec.ts` and `frontend/e2e/site-and-admin.spec.ts` contain the runtime scenarios.

### Catalog Inventory
The 154 Next.js catalog entries are: **Web:** HTML, CSS, JavaScript, TypeScript, JSX, TSX, SCSS, Sass, Less, Stylus, XHTML, SVG, MathML, XML; **Web frameworks/functional:** Astro, Dart, Clojure, ClojureScript, PureScript, Elm, Reason, ReScript; **General-purpose:** Python, Java, C, C++, C#, C#.NET, PHP, Ruby, Go, Rust, Kotlin, Scala, Swift, Elixir, Erlang, Perl, Lua, R, F#, Groovy, Haskell, OCaml, Crystal, Nim, Zig, D, Julia; **Additional:** V, Odin, Pony, Ballerina, Vala, Hack, Q#, Solidity, Move, Assembly, Fortran, COBOL, Ada, Pascal, Delphi, Object Pascal, Smalltalk, Scheme, Common Lisp, Racket, Forth; **Database/query:** SQL, PL/SQL, T-SQL, PL/pgSQL, SQL/PSM, GraphQL SDL, SPARQL, Cypher, Gremlin, Datalog, PartiQL, N1QL, AQL, SurrealQL, CQL, InfluxQL, Flux, PromQL, KQL, SPL; **Shell:** Bash, Shell Script, PowerShell, Zsh, Fish Shell, AWK, Tcl; **Configuration:** YAML, JSON, JSON5, JSONC, TOML, HCL, Nix, Starlark, Dhall, CUE, Jsonnet; **Markup/docs:** Markdown, MDX, Pug, Haml, Slim, Gherkin, Protocol Buffers, Web IDL, ASN.1, XSD, DTD, Relax NG; **Security/policy:** Rego, YARA, Sigma, Suricata Rules, XPath, XQuery; **Graphics/compute:** GLSL, WGSL, HLSL, OpenCL C, Processing, WebAssembly Text (WAT), G-code; **Data science:** MATLAB, SAS, Stata, DAX, MDX (Multidimensional Expressions), SPSS Syntax; **Data transformation:** JSONata, jq, JMESPath; **Templates:** Liquid, Handlebars, EJS, ERB, Twig, Jinja, Mustache, Velocity, FreeMarker; **Publishing:** XSLT, PostScript, LaTeX.

### Error Diagnosis
- The original Next.js page was an editing workspace; its practice-task checker inspected source text instead of executing a program. That could make a trivial sample appear accepted while a real input-dependent program had no runtime behind it.
- The current Next.js page has actual Python/JavaScript workers. If the largest-of-three program still errors, capture the selected route, run status, and runtime request/response; the previous `18010` loading stall was not reproduced when the same legacy E2E ran through `serve.py` at `18001`.
- The old legacy Python EOF symptom came from its earlier preloaded-input workflow. Current `programs.html` uses interactive terminal input; cards for other languages are intentionally non-runnable, not compiler errors.

### Key Decisions
- Retain the current split: Next.js `/code-lab` is the canonical IDE and static `programs.html` remains a compatibility route; do not merge the two implementations.
- Reuse the existing browser-local runner architecture and pinned same-origin assets. Keep Python/JavaScript execution away from FastAPI and external compiler services; preserve the legacy page's local SQLite and sandboxed HTML modes.
- Keep capability metadata truthful: Python, JavaScript, and TypeScript execute locally on Next.js; the legacy page has five local modes including browser-local TypeScript, and any newly supported legacy card needs an equivalent tested runtime; remaining cards stay unavailable.
- TypeScript compilation stays inside the isolated Code Lab runner and its generated JavaScript is passed to the existing JavaScript Worker; preserve input, output, cancellation, and watchdog limits.
- Diagnose the Python startup stall by checking runtime asset responses, project-aware isolation/CSP headers, Worker errors, and watchdog transitions. Change runtime code only if the failure is reproducible; do not mask it as a successful run.
- Treat browser limits as best-effort bounds, not hard memory/resource isolation or strong protection from hostile code.

### Components & Contracts
- `frontend/components/code-lab-workspace.tsx` and `frontend/app/code-lab/runner/route.ts`: inspect runner-ready/run-timeout transitions and ensure a failed runtime startup terminates with clear status and permits retry.
- `frontend/public/code-lab/runner/runner.js`, its worker assets, and `frontend/lib/code-lab-runtime.ts`: retain the validated message protocol, fresh input, bounded output, cancellation, and watchdog contracts; adjust only a reproduced defect.
- `frontend/lib/language-catalog.ts`, `frontend/public/code-lab/runner/runner.js`, and its worker assets: add local TypeScript transpilation to `/code-lab` while preserving the runner protocol. `code-lab-legacy.js`, `code-lab-worker.js`, `programs.html`, and the local asset routes are the scope for any approved browser-local expansion of legacy language runtimes.
- `frontend/e2e/code-lab.spec.ts`, `frontend/e2e/site-and-admin.spec.ts`, `backend/tests/test_code_lab_runner.py`, and `backend/tests/test_static_site_server.py`: cover runtime cases, static asset/header delivery, and the Python loading failure if reproducible.
- `docs/CODE_LAB.md` and `README.md`: keep setup steps, canonical-vs-legacy route description, supported languages, and browser isolation limits aligned with current behavior.

### Architecture Diagram
```mermaid
graph LR
 U[Student browser] --> N[Next CodeLabWorkspace]
 N --> F[Sandboxed runner frame]
 F --> T[Local TypeScript transpilation]
 T --> J[JavaScript worker]
 F --> P[Pyodide worker]
 P --> R[Locally served Pyodide assets]
 J --> O[Bounded output and status]
 P --> O
```

### Risks
- Pyodide/WASM startup is browser- and asset-delivery-dependent; the historical stall may reflect an incorrect preview server or blocked/missing runtime resource. Verify the actual response headers and asset requests before attributing a code defect.
- Cross-origin isolation is required for synchronous terminal input on legacy `programs.html`; a generic static server can omit required headers and make the interactive runner fail.
- Browser Workers cannot enforce a reliable hard memory ceiling and are not an OS-level sandbox for hostile code.
- Most catalog languages remain intentionally unavailable; do not imply that editor syntax support means the code can be executed. Browser-local transpilation does not provide hard memory limits or an OS-level sandbox.

# Testing

### Validation Approach
- Re-run frontend lint, typecheck, unit tests, production build, and focused Playwright tests for both Code Lab routes; run the backend static/CSP regression tests.
- Use the project-aware local server for `programs.html` so cross-origin isolation and scoped CSP headers are present. Do not use a generic preview server as evidence that interactive stdin works.

### Key Scenarios
- Next.js `/code-lab`: Python, JavaScript, and TypeScript Hello World, largest-of-three with input, loops, functions, arrays, syntax/runtime errors, and watchdog/Stop for an infinite loop; verify TypeScript input and transpilation errors.
- Legacy `/programs.html`: Python, JavaScript, and TypeScript typed stdin, blank lines, EOF, Stop, errors and watchdog; SQLite query/error; sandboxed HTML preview. Confirm the other 13 disabled cards remain clearly unavailable.
- Confirm fresh input across runs, stdout/stderr and status reporting, asset-load errors and retries, no source/input requests leave the browser, and no CSP errors.
- Recheck Monaco shortcuts and responsive layout, plus unaffected public routes; confirm only Python, JavaScript, and TypeScript are executable in Next.js.

### Test Changes
- Extend `frontend/e2e/code-lab.spec.ts` and `frontend/e2e/site-and-admin.spec.ts` for any reproducible runner initialization/asset failure; retain existing scenario coverage rather than duplicate it.
- Extend `frontend/lib/code-lab-runtime.test.ts`, `frontend/lib/code-lab-workers.test.ts`, `frontend/lib/legacy-python-runner.test.ts`, and backend static tests only where a specific regression is found.
- Keep language capability tests asserting the updated boundaries: Python/JavaScript/TypeScript in Next.js; Python/JavaScript/TypeScript/SQLite/HTML in the legacy page; all other languages unavailable.

# Delivery Steps

### ✓ Step 1: Diagnose and make browser-runtime startup failures recoverable
A failed or stalled Pyodide/Worker startup reports an actionable error instead of leaving the Code Lab in a loading state.
- Reproduce the historical Python loading stall using the project-aware server on the exact route under test.
- Verify local Pyodide asset responses, isolation/CSP headers, Worker startup messages, and timeout transitions in `frontend/components/code-lab-workspace.tsx` and `code-lab-legacy.js`.
- If reproduced, update the relevant runner and focused tests so missing assets, Worker errors, and timeouts terminate cleanly and allow retry; do not modify execution boundaries.

### ✓ Step 2: Revalidate supported Code Lab modes and publish an accurate status matrix
The verified report distinguishes runnable modes from editable-only languages across the canonical and compatibility pages.
- Run the existing Python/JavaScript scenario matrices on `/code-lab` and `programs.html`, including input, blank lines, consecutive runs, errors, Stop, and infinite-loop handling.
- Verify legacy SQLite and sandboxed HTML behavior, and confirm the remaining 14 legacy language cards and 152 Next.js catalog entries are clearly unavailable.
- Run focused frontend/backend regressions and update `docs/CODE_LAB.md` or `README.md` only where actual behavior differs from the documented support matrix.

### ✓ Step 3: Add browser-local TypeScript execution to the canonical Code Lab
TypeScript is locally transpiled within the isolated runner and executed through the existing JavaScript Worker; every other unavailable language stays disabled.
- Inspect the Next.js runner protocol, language capability metadata, bundled dependencies, and focused unit/E2E coverage before implementation.
- Reuse a locally pinned TypeScript transpiler if already available; do not add a remote compiler, backend execution endpoint, container runner, or outbound code request.
- Preserve stdin, bounded output, cancellation, watchdog behavior, and clear transpilation diagnostics; add focused positive and negative tests.
- Run TypeScript Hello World, input-dependent largest-of-three, loops/functions/arrays, syntax/transpile error, runtime error, and infinite-loop Stop/watchdog checks in a browser.
- Run frontend tests, lint, typecheck, and relevant Code Lab E2E; update documentation and accurately list all still-unavailable languages.
- Report each tested local mode as pass/fail and list unavailable languages separately; do not claim container execution or hard memory isolation.

### ! Step 4: Expand browser-local legacy support and improve editor height
TypeScript now runs locally in the legacy page. Evaluate all 18 cards, implement additional genuine browser-local runtimes where feasible, retain truthful unavailable states for the rest, and make the editor visibly taller while preserving mobile behavior.
- Inspect available pinned browser runtimes, existing worker/iframe protocol, and local asset serving before selecting any implementation.
- Dependency installation for browser-local runtimes was approved; do not rely on third-party CDNs or send user code/input off-device.
- Preserve interactive stdin, output bounds, Stop/watchdog and input-idle behavior, and truthful unavailable states for languages without a viable local runtime.
- TypeScript passed browser tests for typed input, transpilation and runtime errors, and Stop. Each additional enabled language requires its own compatible browser runtime and equivalent tests; never count an unimplemented language as passing.
- Increase the Monaco editor's usable height and validate desktop/mobile layout without changing unrelated page content.
- Update the support matrix and user documentation to distinguish implemented runtimes from unavailable languages and describe browser isolation limits.