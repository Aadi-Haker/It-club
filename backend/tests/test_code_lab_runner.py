from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
RUNNER_SOURCE = (PROJECT_ROOT / "code-lab-legacy.js").read_text(encoding="utf-8")
WORKER_SOURCE = (PROJECT_ROOT / "code-lab-worker.js").read_text(encoding="utf-8")
PROGRAMS_SOURCE = (PROJECT_ROOT / "programs.html").read_text(encoding="utf-8")
EDITOR_STYLES = (PROJECT_ROOT / "styles.css").read_text(encoding="utf-8")
DOCKERFILE_SOURCE = (PROJECT_ROOT / "backend/Dockerfile").read_text(encoding="utf-8")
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


def test_remote_only_languages_are_unavailable_and_no_compiler_requests_remain():
    assert 'const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL", "TypeScript"])' in RUNNER_SOURCE
    assert 'card.classList.add("language-unavailable")' in RUNNER_SOURCE
    assert "Unavailable: no local runtime" in RUNNER_SOURCE
    assert 'privacyNoticeTemplate.content.textContent.trim()' in RUNNER_SOURCE
    assert "Remote compilers are unavailable" in PROGRAMS_SOURCE
    assert "runRemoteCompiler" not in RUNNER_SOURCE
    assert "runWandbox" not in RUNNER_SOURCE
    assert "https://emkc.org" not in RUNNER_SOURCE
    assert "https://wandbox.org" not in RUNNER_SOURCE
    assert 'frame.sandbox = ""' in RUNNER_SOURCE
    assert 'new URL("sql-wasm.js", data.sqljsBaseUrl)' in WORKER_SOURCE
    assert "new SQL.Database()" in WORKER_SOURCE
    assert 'new URL("typescript.js", data.typescriptBaseUrl)' in WORKER_SOURCE
    assert "compiler.transpileModule(data.code" in WORKER_SOURCE
    assert 'fetch("/code-lab-worker.js?v=worker-2"' in RUNNER_SOURCE
    assert "'typescript@5.9.3'" in DOCKERFILE_SOURCE
    assert "/vendor/node_modules/typescript/lib/typescript.js" in DOCKERFILE_SOURCE
    assert 'new Worker(workerUrl' in RUNNER_SOURCE
    assert "https://emkc.org" not in SECURITY_HEADERS
    assert "https://wandbox.org" not in SECURITY_HEADERS
    assert "https://cdn.jsdelivr.net" in SECURITY_HEADERS


def test_python_runner_uses_interactive_terminal_input_without_a_batch_input_box():
    assert "pyodide.setStdin({ read, isatty: true })" in WORKER_SOURCE
    assert '"stdin-wait"' in WORKER_SOURCE
    assert 'Atomics.wait' in WORKER_SOURCE
    assert 'import("/assets/vendor/xterm/xterm.mjs")' in RUNNER_SOURCE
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