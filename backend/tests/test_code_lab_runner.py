import ast
import json
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
HOST_SCRIPT_SOURCE = (PROJECT_ROOT / "script.js").read_text(encoding="utf-8")
RUNNER_SOURCE = (PROJECT_ROOT / "code-lab-legacy.js").read_text(encoding="utf-8")
WORKER_SOURCE = (PROJECT_ROOT / "code-lab-worker.js").read_text(encoding="utf-8")
PROGRAMS_SOURCE = (PROJECT_ROOT / "programs.html").read_text(encoding="utf-8")
EDITOR_STYLES = (PROJECT_ROOT / "styles.css").read_text(encoding="utf-8")
EXECUTION_SOURCE = (PROJECT_ROOT / "backend/app/code_lab_execution.py").read_text(encoding="utf-8")
SECURITY_HEADERS = (PROJECT_ROOT / "backend/app/security_headers.py").read_text(encoding="utf-8")


def test_clang_asset_package_is_exactly_locked_and_backend_routes_parse():
    package = json.loads((PROJECT_ROOT / "frontend/package.json").read_text(encoding="utf-8"))
    lock = json.loads((PROJECT_ROOT / "frontend/package-lock.json").read_text(encoding="utf-8"))
    locked_clang = lock["packages"]["node_modules/@yowasp/clang"]
    assert package["dependencies"]["@yowasp/clang"] == "21.1.4-3"
    assert locked_clang["version"] == "21.1.4-3"
    assert locked_clang["integrity"] == "sha512-xeAA7iFvDZ/C32d/h/BDSpmxEZePnorpi+EfaORDWwJN3c9rFXHvUVoHb+alo8U8jNaxJMWBLLGecT55D/YQKA=="
    ast.parse((PROJECT_ROOT / "backend/app/main.py").read_text(encoding="utf-8"))


def test_legacy_code_lab_has_line_gutter_and_run_controls():
    assert '"code-line-numbers"' in RUNNER_SOURCE
    assert '"codeRunCancel"' in RUNNER_SOURCE
    assert '"codeOutputClear"' in RUNNER_SOURCE
    assert 'addEventListener("scroll"' in RUNNER_SOURCE
    assert 'addEventListener("input"' in RUNNER_SOURCE


def test_legacy_runtime_checks_are_deferred_until_relevant_language_selection():
    selection_source = RUNNER_SOURCE.split("function selectLanguage(nextLanguage) {", 1)[1].split("function showWorkspace", 1)[0]
    page_initialization = RUNNER_SOURCE.split("const initialLanguage = languageFromUrl();", 1)[1]

    assert 'if (containerLanguages.has(language) && language !== "C") void refreshContainerLanguageStatus();' in selection_source
    assert 'if (language === "C") void checkCCompilerRuntime();' in selection_source
    assert 'if (language === "Java") void checkJavaCompilerRuntime();' in selection_source
    assert "checkCCompilerRuntime" not in page_initialization
    assert "checkJavaCompilerRuntime" not in page_initialization
    assert "refreshContainerLanguageStatus" not in page_initialization
    assert 'document.body.classList.contains("code-lab-workspace-mode") && containerLanguages.has(language)' in RUNNER_SOURCE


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


def test_browser_wasm_c_runtime_and_optional_docker_fallback_are_routed_separately():
    assert 'code-lab-legacy.js?v=code-lab-clang-wasi-import-v6' in HOST_SCRIPT_SOURCE
    assert 'const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"])' in RUNNER_SOURCE
    assert '"Browser Local"' in RUNNER_SOURCE
    assert 'const state = ready ? "Ready"' in RUNNER_SOURCE
    assert '`Docker Local · ${ready ? "Ready" : "Unavailable"}`' in RUNNER_SOURCE
    assert "verifiedContainerLanguages.has(language)" in RUNNER_SOURCE
    assert 'fetch("/api/local/code-lab/status"' in RUNNER_SOURCE
    assert 'new WebSocket(endpoint)' in RUNNER_SOURCE
    assert "MAX_SOURCE_BYTES = 1_000_000" in RUNNER_SOURCE
    assert 'card.classList.add("language-unavailable")' in RUNNER_SOURCE
    assert "Docker Local is unavailable:" in RUNNER_SOURCE
    assert 'document.querySelector(".editor-note")?.remove()' in RUNNER_SOURCE
    assert 'document.getElementById("codeLabPrivacyNotice")?.remove()' in RUNNER_SOURCE
    assert "runRemoteCompiler" not in RUNNER_SOURCE
    assert "runWandbox" not in RUNNER_SOURCE
    assert "https://emkc.org" not in RUNNER_SOURCE
    assert "https://wandbox.org" not in RUNNER_SOURCE
    assert 'frame.sandbox = "allow-scripts"' in RUNNER_SOURCE
    assert 'previewDocument.createElement("meta")' in RUNNER_SOURCE
    assert "connect-src 'none'" in RUNNER_SOURCE
    assert "form-action 'none'" in RUNNER_SOURCE
    assert 'data-language="Java"' in PROGRAMS_SOURCE
    assert 'Java: "Java Compiler"' in RUNNER_SOURCE
    assert '"Java": _runtime(' not in EXECUTION_SOURCE
    assert 'if language == "Java"' not in EXECUTION_SOURCE
    assert "eclipse-temurin:21.0.6_7-jdk-alpine" not in EXECUTION_SOURCE
    assert "No remote compiler receives source or input." in Path(PROJECT_ROOT / "docs" / "CODE_LAB.md").read_text(encoding="utf-8")
    assert 'f"{base_origin}/api/local/code-lab/status"' in SECURITY_HEADERS
    assert 'f"{base_origin}/api/local/code-lab/terminal"' in SECURITY_HEADERS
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
    assert 'runtimeBadge.className = "code-lab-runtime-status"' in RUNNER_SOURCE
    assert 'new URL("sql-wasm.js", data.sqljsBaseUrl)' in WORKER_SOURCE
    assert "new SQL.Database()" in WORKER_SOURCE
    assert 'database.create_function("input"' in WORKER_SOURCE
    assert 'new URL("/code-lab-worker.js?v=worker-11"' in RUNNER_SOURCE
    assert 'new Worker(workerUrl' in RUNNER_SOURCE
    assert "https://emkc.org" not in SECURITY_HEADERS
    assert "https://wandbox.org" not in SECURITY_HEADERS
    assert 'script_sources.append("blob:")' in SECURITY_HEADERS
    assert "*websocket_sources" in SECURITY_HEADERS
    assert "https://cdn.jsdelivr.net" in SECURITY_HEADERS
    assert '"@yowasp/clang": "21.1.4-3"' in (PROJECT_ROOT / "frontend/package.json").read_text(encoding="utf-8")
    assert 'new URL("gen/bundle.js", data.clangBaseUrl)' in WORKER_SOURCE
    assert '"-std=c17"' in WORKER_SOURCE
    assert '"-Wl,--export=fflush"' in WORKER_SOURCE
    assert 'cProjectFiles: runnerLanguage === "c" ? { ...cProjectFiles } : undefined' in RUNNER_SOURCE
    assert 'const sourceFiles = ["main.c"' in WORKER_SOURCE
    assert 'projectFiles[name] = source' in WORKER_SOURCE
    assert 'Loaded: ${names.join(", ")}' in RUNNER_SOURCE
    assert 'new URL("dist/index.js", data.wasiShimBaseUrl)' in WORKER_SOURCE
    assert 'new PreopenDirectory(".", new Map())' in WORKER_SOURCE
    assert 'instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport })' in WORKER_SOURCE
    assert 'instance.exports.fflush(0)' in WORKER_SOURCE
    assert 'cBrowserRuntimeKnown ? "Unavailable" : "Checking"' in RUNNER_SOURCE
    assert 'kind: "runtime-loading", language: "C"' in WORKER_SOURCE
    assert 'f"{base_origin}/assets/vendor/yowasp-clang/21.1.4-3/"' in SECURITY_HEADERS
    assert 'f"{parsed.scheme}://{authority}/assets/vendor/yowasp-clang/21.1.4-3/"' in SECURITY_HEADERS


def test_additional_wasm_runtimes_are_routed_to_browser_without_docker():
    assert 'const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"])' in RUNNER_SOURCE
    assert 'else if (language === "Java")' in RUNNER_SOURCE
    assert 'if (browserLanguages.has(language))' in RUNNER_SOURCE
    assert 'result = await runInSandbox(code, language.toLowerCase(), controller.signal, runState)' in RUNNER_SOURCE
    assert 'else if (containerLanguages.has(language))' in RUNNER_SOURCE


def test_java_is_browser_only_and_uses_inline_console_stdin():
    assert 'const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"])' in RUNNER_SOURCE
    assert 'const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"])' in RUNNER_SOURCE
    assert "async function checkJavaCompilerRuntime()" in RUNNER_SOURCE
    assert 'else if (language === "Java")' in RUNNER_SOURCE
    assert "verifiedContainerLanguages.has(\"Java\")" not in RUNNER_SOURCE
    assert "eclipse-temurin:21.0.6_7-jdk-alpine" not in RUNNER_SOURCE
    assert "javaStdinPanel" not in RUNNER_SOURCE
    assert "Java program input (stdin)" not in RUNNER_SOURCE
    assert "Run Java with input" not in RUNNER_SOURCE
    assert 'runtimeBadge.textContent = "Browser Local · Ready"' in RUNNER_SOURCE
    assert "javaInput:" not in RUNNER_SOURCE
    assert "javaFileName: javaIdentity?.fileName" in RUNNER_SOURCE
    assert "javaMainClass: javaIdentity?.mainClass" in RUNNER_SOURCE
    assert "data.javaFileName" in WORKER_SOURCE
    assert "data.javaMainClass" in WORKER_SOURCE
    assert "prepareJavaSourceForRuntime(data)" in WORKER_SOURCE
    assert "kind: runtimeInitialized ? \"error\" : \"runtime-unavailable\"" in WORKER_SOURCE
    assert 'new URL("worker-java.js", data.javaBaseUrl)' in WORKER_SOURCE
    assert "function readJavaInputLine" in WORKER_SOURCE
    assert "function isJavaInputExhausted" in WORKER_SOURCE
    assert "Java input ended before Scanner received a value." in WORKER_SOURCE
    assert "output.startsWith(shownOutput)" in WORKER_SOURCE
    assert 'new URL("/code-lab-worker.js?v=worker-11"' in RUNNER_SOURCE


def test_java_runtime_probe_falls_back_to_get_when_head_is_unsupported():
    java_runtime_check = RUNNER_SOURCE.split("async function checkJavaCompilerRuntime()", 1)[1].split(
        "void refreshContainerLanguageStatus()", 1
    )[0]

    assert 'method: "HEAD"' in java_runtime_check
    assert "response.status === 405 || response.status === 501" in java_runtime_check
    assert 'method: "GET"' in java_runtime_check
    assert "await response.body.cancel()" in java_runtime_check


def test_clang_runtime_probe_falls_back_to_get_when_head_is_unsupported():
    clang_runtime_check = RUNNER_SOURCE.split("async function checkCCompilerRuntime()", 1)[1].split(
        "function updateJavaLanguageCard()", 1
    )[0]

    assert 'method: "HEAD"' in clang_runtime_check
    assert "response.status === 405 || response.status === 501" in clang_runtime_check
    assert 'method: "GET"' in clang_runtime_check
    assert "await response.body.cancel()" in clang_runtime_check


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


def test_shell_terminal_is_separate_and_themeable():
    assert 'terminalTab.textContent = "Terminal"' in RUNNER_SOURCE
    assert 'fetch("/api/local/code-lab/terminal"' in RUNNER_SOURCE
    assert 'method: "DELETE"' in RUNNER_SOURCE
    assert 'event.key !== "`"' in RUNNER_SOURCE
    assert 'className = "code-lab-shell-terminal-panel"' in RUNNER_SOURCE
    assert 'className = "code-lab-terminal-banner"' in RUNNER_SOURCE
    assert ".code-lab-shell-terminal .xterm-viewport" in EDITOR_STYLES
    assert "--clab-output-bg" in EDITOR_STYLES
    assert '@_ROUTES.post("/api/local/code-lab/terminal")' in EXECUTION_SOURCE
    assert '"--network", "bridge"' in EXECUTION_SOURCE
    assert "TERMINAL_COMMAND_TIMEOUT_SECONDS = 120" in EXECUTION_SOURCE
    assert 'stream=stream_name' in EXECUTION_SOURCE
    assert 'event.stream === "stderr"' in RUNNER_SOURCE


def test_runner_abort_and_run_identity_prevent_stale_results():
    assert "new AbortController()" in RUNNER_SOURCE
    assert "currentRunId" in RUNNER_SOURCE
    assert "signal.addEventListener(\"abort\"" in RUNNER_SOURCE
    assert 'serializeErrorValue(error?.stack || error)' in WORKER_SOURCE