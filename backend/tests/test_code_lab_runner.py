from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
HOST_SCRIPT_SOURCE = (PROJECT_ROOT / "script.js").read_text(encoding="utf-8")
RUNNER_SOURCE = (PROJECT_ROOT / "code-lab-legacy.js").read_text(encoding="utf-8")
WORKER_SOURCE = (PROJECT_ROOT / "code-lab-worker.js").read_text(encoding="utf-8")
PROGRAMS_SOURCE = (PROJECT_ROOT / "programs.html").read_text(encoding="utf-8")
EDITOR_STYLES = (PROJECT_ROOT / "styles.css").read_text(encoding="utf-8")
EXECUTION_SOURCE = (PROJECT_ROOT / "backend/app/code_lab_execution.py").read_text(encoding="utf-8")
SECURITY_HEADERS = (PROJECT_ROOT / "backend/app/security_headers.py").read_text(encoding="utf-8")


def test_legacy_code_lab_has_line_gutter_and_run_controls():
    assert '"code-line-numbers"' in RUNNER_SOURCE
    assert '"codeRunCancel"' in RUNNER_SOURCE
    assert '"codeOutputClear"' in RUNNER_SOURCE
    assert 'addEventListener("scroll"' in RUNNER_SOURCE
    assert 'addEventListener("input"' in RUNNER_SOURCE


def test_line_gutter_and_editor_share_typography_and_padding():
    editor_rule = next(line for line in EDITOR_STYLES.splitlines() if ".code-editor-shell #codeEditor" in line)
    gutter_rule = next(line for line in EDITOR_STYLES.splitlines() if line.startswith(".code-line-numbers "))
    assert "font:.98rem/1.75" in editor_rule
    assert "font:.98rem/1.75" in gutter_rule
    assert "padding:16px 14px" in editor_rule
    assert "padding:0 8px" in gutter_rule
    assert "topPadding + ((index - 1) * lineHeight) - editor.scrollTop" in RUNNER_SOURCE
    assert "function countLines(value, end)" in RUNNER_SOURCE
    assert "visibleLineCount" in RUNNER_SOURCE
    assert "new ResizeObserver(fitTerminal)" in RUNNER_SOURCE
    assert "gutter.style.flexBasis" in RUNNER_SOURCE


def test_runner_bounds_local_payloads_and_marks_truncated_output():
    assert "MAX_SOURCE_BYTES = 1_000_000" in RUNNER_SOURCE
    assert "MAX_OUTPUT_CHARACTERS = 10_000_000" in RUNNER_SOURCE
    assert "MAX_OUTPUT_MESSAGE_CHARACTERS = 16_384" in WORKER_SOURCE
    assert "MAX_STDIN_BYTES = 1_000_000" in RUNNER_SOURCE
    assert "OUTPUT_TRUNCATION_NOTICE" in RUNNER_SOURCE


def test_eight_languages_run_in_the_browser_and_nine_use_docker():
    assert 'code-lab-legacy.js?v=code-lab-docker-v3' in HOST_SCRIPT_SOURCE
    assert 'const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL", "Java", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"])' in RUNNER_SOURCE
    assert "Browser runtime included · runs locally" in RUNNER_SOURCE
    assert "Browser runtime included · Unavailable: Docker runtime" not in RUNNER_SOURCE
    assert "verifiedContainerLanguages.has(language)" in RUNNER_SOURCE
    assert 'fetch("/api/local/code-lab/status"' in RUNNER_SOURCE
    assert 'new WebSocket(endpoint)' in RUNNER_SOURCE
    assert "100_000" in RUNNER_SOURCE
    assert 'card.classList.add("language-unavailable")' in RUNNER_SOURCE
    assert "Local only · Docker runtime unavailable" in RUNNER_SOURCE
    assert 'privacyNoticeTemplate.content.textContent.trim()' in RUNNER_SOURCE
    assert "runRemoteCompiler" not in RUNNER_SOURCE
    assert "runWandbox" not in RUNNER_SOURCE
    assert "https://emkc.org" not in RUNNER_SOURCE
    assert "https://wandbox.org" not in RUNNER_SOURCE
    assert 'frame.sandbox = "allow-scripts"' in RUNNER_SOURCE
    assert 'previewDocument.createElement("meta")' in RUNNER_SOURCE
    assert "connect-src 'none'" in RUNNER_SOURCE
    assert "form-action 'none'" in RUNNER_SOURCE
    assert "Python, JavaScript, SQL, Java, TypeScript, PHP, R, and Ruby run locally in isolated browser workers; HTML is shown in a sandboxed preview." in PROGRAMS_SOURCE
    assert "Nine compiled languages require a verified local Docker runtime." in PROGRAMS_SOURCE
    assert "No code or input is sent to a remote compiler." in PROGRAMS_SOURCE
    assert 'f"{base_origin}/api/local/code-lab/status"' in SECURITY_HEADERS
    assert '"denoland/deno:2.2.3"' in EXECUTION_SOURCE
    assert 'TypeScript: \'console.log("Hello, World!")' in RUNNER_SOURCE
    assert 'typescriptBaseUrl: TYPESCRIPT_BASE_URL' in RUNNER_SOURCE
    assert "function runTypeScript" in WORKER_SOURCE
    assert "async function runPhp" in WORKER_SOURCE
    assert "async function runR" in WORKER_SOURCE
    assert "async function runRuby" in WORKER_SOURCE
    assert "new PhpCliWeb({ version: \"8.4\"" in WORKER_SOURCE
    assert 'new URL("ruby+stdlib.wasm", data.rubyBaseUrl)' in WORKER_SOURCE
    assert 'new URL("webr.js", data.webrBaseUrl)' in WORKER_SOURCE
    assert "new Console({" in WORKER_SOURCE
    assert "provideInput" in WORKER_SOURCE
    assert 'kind: "stdin"' in RUNNER_SOURCE
    assert 'Local only ·' in RUNNER_SOURCE
    assert 'new URL("sql-wasm.js", data.sqljsBaseUrl)' in WORKER_SOURCE
    assert "new SQL.Database()" in WORKER_SOURCE
    assert 'database.create_function("input"' in WORKER_SOURCE
    assert 'new URL("/code-lab-worker.js?v=worker-3"' in RUNNER_SOURCE
    assert 'new Worker(workerUrl' in RUNNER_SOURCE
    assert "https://emkc.org" not in SECURITY_HEADERS
    assert "https://wandbox.org" not in SECURITY_HEADERS
    assert 'script_sources.append("blob:")' in SECURITY_HEADERS
    assert "*websocket_sources" in SECURITY_HEADERS
    assert "https://cdn.jsdelivr.net" in SECURITY_HEADERS


def test_additional_wasm_runtimes_are_routed_to_browser_without_docker():
    assert 'const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"])' in RUNNER_SOURCE
    assert 'if (browserLanguages.has(language))' in RUNNER_SOURCE
    assert 'result = await runInSandbox(code, language.toLowerCase(), controller.signal, runState)' in RUNNER_SOURCE
    assert 'else if (containerLanguages.has(language))' in RUNNER_SOURCE


def test_python_runner_uses_interactive_terminal_input_without_a_batch_input_box():
    assert "pyodide.setStdin({ read, isatty: true })" in WORKER_SOURCE
    assert '"stdin-wait"' in WORKER_SOURCE
    assert 'Atomics.wait' in WORKER_SOURCE
    assert 'import("/assets/vendor/xterm/xterm.mjs?v=code-lab-lazy-v1")' in RUNNER_SOURCE
    assert 'Program input' not in RUNNER_SOURCE
    assert 'stdinPanel' not in RUNNER_SOURCE
    assert 'if (currentRun) cancelCurrentRun("Run stopped because output was cleared.", "CANCELLED");' in RUNNER_SOURCE

def test_legacy_code_lab_tabs_and_run_switch_to_output_without_page_scrolling():
    assert 'editorTab.textContent = "Editor"' in RUNNER_SOURCE
    assert 'outputTab.textContent = "Output"' in RUNNER_SOURCE
    assert 'switchCodeLabTab("output")' in RUNNER_SOURCE
    assert 'scrollIntoView' not in RUNNER_SOURCE


def test_runner_abort_and_run_identity_prevent_stale_results():
    assert "new AbortController()" in RUNNER_SOURCE
    assert "currentRunId" in RUNNER_SOURCE
    assert "signal.addEventListener(\"abort\"" in RUNNER_SOURCE
    assert 'String(error?.stack || error)' in WORKER_SOURCE