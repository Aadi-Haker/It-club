"use client";

import dynamic from "next/dynamic";
import { loader } from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getStarterCode, languageCatalog, languageCategories } from "@/lib/language-catalog";
import { getCodeDraft, updateCodeDraft, type CodeDrafts } from "@/lib/code-lab-drafts";
import {
  appendBoundedOutput,
  claimCodeLabRun,
  CODE_LAB_LIMITS,
  CODE_LAB_RUNNER_PROTOCOL_VERSION,
  createRunRequestId,
  executionClockNow,
  isCodeLabRunnerEvent,
  MONACO_EDITOR_VERSION,
  PYODIDE_RUNTIME_VERSION,
  TYPESCRIPT_RUNTIME_VERSION,
  pythonTracebackLine,
  RunGeneration,
  validateCodeLabRunRequest,
} from "@/lib/code-lab-runtime";
import { getCodeLabTasks } from "@/lib/code-lab-tasks";

const savedSnippetKey = "itclub-code-lab-snippet-v1";
const maxSavedCodeLength = 500_000;
const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => <div className="monaco-loading" role="status">Loading Monaco editor…</div>,
});

loader.config({ paths: { vs: `/monaco/${MONACO_EDITOR_VERSION}/vs` } });

type MonacoApi = typeof import("monaco-editor");
type RunError = { message: string; line?: number; category?: "transpile" };
type RunState = "idle" | "starting" | "running" | "completed" | "failed" | "cancelled" | "timed-out" | "limited";

const monacoLanguageIds = new Set([
  "javascript", "typescript", "python", "html", "css", "json", "sql", "c", "cpp", "csharp", "java", "go", "rust",
  "ruby", "php", "kotlin", "swift", "scala", "dart", "shell", "powershell", "yaml", "markdown", "xml", "scss",
  "less", "graphql", "dockerfile", "lua", "perl", "r", "julia", "fsharp", "elixir", "haskell", "clojure", "scheme",
]);
const formatterLanguageIds = new Set(["javascript", "typescript", "html", "css", "json"]);

function monacoLanguageId(languageId: string, editorMode: string): string {
  if (languageId === "jsx") return "javascript";
  if (languageId === "tsx") return "typescript";
  if (monacoLanguageIds.has(languageId)) return languageId;
  return editorMode === "plain" ? "plaintext" : editorMode;
}

function registerPythonLanguage(monaco: MonacoApi) {
  if (monaco.languages.getLanguages().some(({ id }) => id === "python")) return;
  monaco.languages.register({ id: "python", extensions: [".py"], aliases: ["Python", "python"] });
  monaco.languages.setMonarchTokensProvider("python", {
    keywords: ["and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except", "False", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass", "raise", "return", "True", "try", "while", "with", "yield"],
    tokenizer: {
      root: [
        [/[a-zA-Z_]\w*/, { cases: { "@keywords": "keyword", "@default": "identifier" } }],
        { include: "@whitespace" },
        [/[{}()[\]]/, "@brackets"],
        [/[=><!~?:&|+\-*\/%^]+/, "operator"],
        [/\d+(\.\d+)?([eE][\-+]?\d+)?/, "number"],
        [/"([^"\\]|\\.)*$/, "string.invalid"],
        [/"/, "string", "@doubleString"],
        [/'([^'\\]|\\.)*$/, "string.invalid"],
        [/'/, "string", "@singleString"],
      ],
      whitespace: [[/[ \t\r\n]+/, "white"], [/#.*$/, "comment"]],
      doubleString: [[/[^\\"]+/, "string"], [/\\./, "string.escape"], [/"/, "string", "@pop"]],
      singleString: [[/[^\\']+/, "string"], [/\\./, "string.escape"], [/'/, "string", "@pop"]],
    },
  });
}

export function CodeLabWorkspace({ nonce }: { nonce: string }) {
  const [selectedLanguageId, setSelectedLanguageId] = useState("python");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All categories");
  const [code, setCode] = useState(() => getStarterCode("python"));
  const [codeDrafts, setCodeDrafts] = useState<CodeDrafts>(() => ({ python: getStarterCode("python") }));
  const [status, setStatus] = useState("Ready. Python, JavaScript, TypeScript, and Java execute locally in your browser.");
  const [snippetSaved, setSnippetSaved] = useState(false);
  const [visibleHintId, setVisibleHintId] = useState<string | null>(null);
  const [stdin, setStdin] = useState("");
  const [stdout, setStdout] = useState("");
  const [stderr, setStderr] = useState("");
  const [runError, setRunError] = useState<RunError | null>(null);
  const [runState, setRunState] = useState<RunState>("idle");
  const [runnerReady, setRunnerReady] = useState(false);
  const [runnerFrameKey, setRunnerFrameKey] = useState(0);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const portRef = useRef<MessagePort | null>(null);
  const activeRequestRef = useRef<string | null>(null);
  const activeGenerationRef = useRef(0);
  const generationRef = useRef(new RunGeneration());
  const runnerReadyRef = useRef(false);
  const handleRunnerEventRef = useRef<(value: unknown) => void>(() => undefined);
  const runWatchdogRef = useRef<number | null>(null);
  const runStartedAtRef = useRef<number | null>(null);
  const outputLengthRef = useRef(0);
  const requestCounterRef = useRef(0);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);

  const selectedLanguage = languageCatalog.find(({ id }) => id === selectedLanguageId) ?? languageCatalog[0];
  const selectedEditorLanguage = monacoLanguageId(selectedLanguage.id, selectedLanguage.editorMode);
  const tasks = useMemo(() => getCodeLabTasks(code, snippetSaved), [code, snippetSaved]);
  const completedTasks = tasks.filter(({ status: taskStatus }) => taskStatus === "completed").length;
  const visibleLanguages = useMemo(() => {
    const query = search.trim().toLowerCase();
    return languageCatalog.filter((language) => {
      const matchesCategory = category === "All categories" || language.category === category;
      const matchesQuery =
        !query ||
        language.displayName.toLowerCase().includes(query) ||
        language.id.includes(query) ||
        language.category.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });
  }, [category, search]);


  function clearMarkers() {
    const model = editorRef.current?.getModel();
    const monaco = monacoRef.current;
    if (model && monaco) monaco.editor.setModelMarkers(model, "code-lab", []);
  }

  function setMarkers(error: RunError | null) {
    const model = editorRef.current?.getModel();
    const monaco = monacoRef.current;
    if (!model || !monaco) return;
    if (!error?.line) {
      monaco.editor.setModelMarkers(model, "code-lab", []);
      return;
    }
    const lineNumber = Math.max(1, Math.min(error.line, model.getLineCount()));
    monaco.editor.setModelMarkers(model, "code-lab", [{
      severity: monaco.MarkerSeverity.Error,
      message: error.message,
      startLineNumber: lineNumber,
      endLineNumber: lineNumber,
      startColumn: 1,
      endColumn: model.getLineMaxColumn(lineNumber),
    }]);
  }

  function finishRun(
    nextState: RunState,
    message: string,
    nextExitCode: number,
    reportedElapsedMs?: number,
    nextError: RunError | null = null,
  ) {
    if (runWatchdogRef.current !== null) window.clearTimeout(runWatchdogRef.current);
    runWatchdogRef.current = null;
    const startedAt = runStartedAtRef.current;
    const duration = typeof reportedElapsedMs === "number" && Number.isFinite(reportedElapsedMs)
      ? reportedElapsedMs
      : startedAt === null ? null : Math.max(0, executionClockNow() - startedAt);
    runStartedAtRef.current = null;
    activeRequestRef.current = null;
    setRunState(nextState);
    setExitCode(nextExitCode);
    setElapsedMs(duration);
    setRunError(nextError);
    setMarkers(nextError);
    setStatus(message);
  }

  function handleRunnerEvent(value: unknown) {
    if (!isCodeLabRunnerEvent(value)) return;
    if (value.kind === "ready") {
      if (value.protocolVersion !== CODE_LAB_RUNNER_PROTOCOL_VERSION) return;
      runnerReadyRef.current = true;
      setRunnerReady(true);
      setStatus("Local browser runner ready.");
      return;
    }

    const requestId = activeRequestRef.current;
    if (!requestId || value.requestId !== requestId || !generationRef.current.isCurrent(activeGenerationRef.current)) return;

    if (value.kind === "started") {
      setRunState("running");
      setStatus("Program running in a browser Worker on this device.");
      return;
    }
    if (value.kind === "runtime-loading") {
      setRunState("starting");
      setStatus("Loading the locally served Pyodide runtime…");
      return;
    }
    if (value.kind === "output" && (value.stream === "stdout" || value.stream === "stderr") && typeof value.text === "string") {
      const bounded = appendBoundedOutput(outputLengthRef.current, value.text);
      outputLengthRef.current = bounded.nextLength;
      if (value.stream === "stdout") setStdout((current) => current + bounded.text);
      else setStderr((current) => current + bounded.text);
      if (bounded.truncated) {
        portRef.current?.postMessage({ kind: "cancel", requestId });
        finishRun("limited", "Output reached the browser limit; the worker was stopped.", 125, undefined, { message: "Combined output was limited to 100,000 characters." });
      }
      return;
    }

    const elapsed = typeof value.elapsedMs === "number" ? value.elapsedMs : undefined;
    if (value.kind === "completed") {
      finishRun("completed", "Program completed.", typeof value.exitCode === "number" ? value.exitCode : 0, elapsed);
    } else if (value.kind === "timeout") {
      const error = { message: typeof value.message === "string" ? value.message : "The browser watchdog stopped this run." };
      finishRun("timed-out", error.message, 124, elapsed, error);
    } else if (value.kind === "output-limit") {
      const error = { message: typeof value.message === "string" ? value.message : "Output was stopped at the browser limit." };
      finishRun("limited", error.message, 125, elapsed, error);
    } else if (value.kind === "cancelled") {
      finishRun("cancelled", "Program stopped.", 130, elapsed);
    } else if (value.kind === "error" && typeof value.message === "string") {
      const line = typeof value.line === "number" ? value.line : pythonTracebackLine(value.message);
      const error = {
        message: value.message,
        ...(line ? { line } : {}),
        ...(value.category === "transpile" ? { category: "transpile" as const } : {}),
      };
      const loadFailure = value.category === "runtime-load";
      const transpileFailure = value.category === "transpile";
      finishRun(
        "failed",
        loadFailure ? `Local runtime failed to load: ${value.message}` : transpileFailure ? "TypeScript transpilation failed." : "Program failed.",
        1,
        elapsed,
        error,
      );
    }
  }

  useEffect(() => {
    handleRunnerEventRef.current = handleRunnerEvent;
  });

  const connectRunnerFrame = useCallback((replacePort = false) => {
    if (runnerReadyRef.current || (portRef.current && !replacePort)) return;
    const frameWindow = iframeRef.current?.contentWindow;
    if (!frameWindow) {
      setStatus("The isolated browser runner could not be reached.");
      return;
    }
    portRef.current?.close();
    portRef.current = null;
    runnerReadyRef.current = false;
    setRunnerReady(false);
    setStatus("Isolated runner frame loaded; establishing its message channel.");
    const channel = new MessageChannel();
    portRef.current = channel.port1;
    channel.port1.onmessage = (event) => handleRunnerEventRef.current(event.data);
    channel.port1.onmessageerror = () => setStatus("The isolated runner returned an unreadable message.");
    channel.port1.start();
    frameWindow.postMessage({ kind: "init", protocolVersion: CODE_LAB_RUNNER_PROTOCOL_VERSION }, "*", [channel.port2]);
  }, []);

  useEffect(() => {
    const generation = generationRef.current;
    function onRunnerLoaded(event: MessageEvent) {
      if (
        event.source === iframeRef.current?.contentWindow &&
        event.origin === "null" &&
        event.data?.kind === "runner-loaded" &&
        event.data?.protocolVersion === CODE_LAB_RUNNER_PROTOCOL_VERSION
      ) {
        connectRunnerFrame(true);
      }
    }

    window.addEventListener("message", onRunnerLoaded);
    const initializationTimer = window.setTimeout(() => connectRunnerFrame(), 100);
    return () => {
      window.removeEventListener("message", onRunnerLoaded);
      window.clearTimeout(initializationTimer);
      if (activeRequestRef.current) portRef.current?.postMessage({ kind: "cancel", requestId: activeRequestRef.current });
      if (runWatchdogRef.current !== null) window.clearTimeout(runWatchdogRef.current);
      runWatchdogRef.current = null;
      portRef.current?.close();
      portRef.current = null;
      runnerReadyRef.current = false;
      generation.cancel();
    };
  }, [runnerFrameKey, connectRunnerFrame]);

  function stopRun() {
    const requestId = activeRequestRef.current;
    if (!requestId) return;
    portRef.current?.postMessage({ kind: "cancel", requestId });
    const elapsed = runStartedAtRef.current === null ? null : Math.max(0, executionClockNow() - runStartedAtRef.current);
    if (runWatchdogRef.current !== null) window.clearTimeout(runWatchdogRef.current);
    runWatchdogRef.current = null;
    runStartedAtRef.current = null;
    activeRequestRef.current = null;
    generationRef.current.cancel();
    portRef.current?.close();
    portRef.current = null;
    runnerReadyRef.current = false;
    setRunnerReady(false);
    setRunnerFrameKey((current) => current + 1);
    setRunState("cancelled");
    setExitCode(130);
    setElapsedMs(elapsed);
    setRunError(null);
    clearMarkers();
    setStatus("Stopped. The isolated runner frame was replaced to terminate its worker.");
  }

  function runCode() {
    if (!selectedLanguage.executionSupported) {
      setStatus(`Execution is unavailable for ${selectedLanguage.displayName}.`);
      return;
    }
    if (!runnerReady || !portRef.current) {
      setStatus("The local browser runner is still starting. Try Run again when it is ready.");
      return;
    }
    if (activeRequestRef.current) {
      setStatus("A program is already running. Stop it before starting another run.");
      return;
    }

    let cadence: ReturnType<typeof claimCodeLabRun>;
    try {
      cadence = claimCodeLabRun(window.sessionStorage);
    } catch {
      cadence = { allowed: true as const };
    }
    if (!cadence.allowed) {
      setStatus(`Please wait ${(cadence.retryAfterMs / 1000).toFixed(1)} seconds before running again.`);
      return;
    }

    const requestId = createRunRequestId(++requestCounterRef.current);
    let request: ReturnType<typeof validateCodeLabRunRequest>;
    try {
      request = validateCodeLabRunRequest({ kind: "run", requestId, languageId: selectedLanguage.id, code, stdin });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The run request is invalid.";
      setRunState("failed");
      setExitCode(1);
      setElapsedMs(null);
      setRunError({ message });
      setStatus(message);
      return;
    }

    const runGeneration = generationRef.current.start();
    activeGenerationRef.current = runGeneration;
    activeRequestRef.current = requestId;
    runStartedAtRef.current = executionClockNow();
    outputLengthRef.current = 0;
    setStdout("");
    setStderr("");
    setRunError(null);
    setMarkers(null);
    setRunState("starting");
    setExitCode(null);
    setElapsedMs(null);
    setStatus("Starting the isolated browser Worker with a fresh input queue.");
    try {
      portRef.current.postMessage(request);
    } catch {
      finishRun("failed", "The local runner connection was lost.", 1, undefined, { message: "The local runner connection was lost." });
      setRunnerReady(false);
      return;
    }

    runWatchdogRef.current = window.setTimeout(() => {
      if (activeRequestRef.current !== requestId) return;
      portRef.current?.postMessage({ kind: "cancel", requestId });
      portRef.current?.close();
      portRef.current = null;
      runnerReadyRef.current = false;
      setRunnerReady(false);
      setRunnerFrameKey((current) => current + 1);
      finishRun("timed-out", "The runner stopped responding; its frame and worker were terminated.", 124, undefined, { message: "No completion arrived before the runner watchdog deadline." });
    }, CODE_LAB_LIMITS.runTimeMs + 5_000);
  }

  function handleEditorMount(instance: editor.IStandaloneCodeEditor, monaco: MonacoApi) {
    editorRef.current = instance;
    monacoRef.current = monaco;
    registerPythonLanguage(monaco);
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => document.getElementById("run-code-button")?.click());
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => document.getElementById("save-snippet-button")?.click());
  }

  function selectLanguage(languageId: string) {
    stopRun();
    setSelectedLanguageId(languageId);
    setCode(getCodeDraft(codeDrafts, languageId, getStarterCode(languageId)));
    setSnippetSaved(false);
    setVisibleHintId(null);
    setStdin("");
    setStdout("");
    setStderr("");
    setRunError(null);
    setRunState("idle");
    setExitCode(null);
    setElapsedMs(null);
    clearMarkers();
    setStatus("Starter loaded. Supported browser runtimes run locally in your browser.");
  }

  function updateCode(value: string) {
    if (activeRequestRef.current) stopRun();
    setCode(value);
    setSnippetSaved(false);
    setCodeDrafts((drafts) => updateCodeDraft(drafts, selectedLanguageId, value));
    setStdout("");
    setStderr("");
    setRunState("idle");
    setExitCode(null);
    setElapsedMs(null);
    setRunError(null);
    clearMarkers();
  }

  function updateStdin(value: string) {
    setStdin(value);
    setStdout("");
    setStderr("");
    setRunState("idle");
    setExitCode(null);
    setElapsedMs(null);
    setRunError(null);
    clearMarkers();
  }

  function resetStarter() {
    stopRun();
    const starterCode = getStarterCode(selectedLanguage.id);
    setCode(starterCode);
    setCodeDrafts((drafts) => updateCodeDraft(drafts, selectedLanguage.id, starterCode));
    setSnippetSaved(false);
    setRunError(null);
    clearMarkers();
    setStatus("Starter restored. Your task progress has been recalculated.");
  }

  function checkTasks() {
    setStatus(`${completedTasks} of ${tasks.length} practice steps complete. Use Run to execute supported Python or JavaScript.`);
  }

  function openFind() {
    editorRef.current?.getAction("actions.find")?.run();
  }

  function openFindReplace() {
    editorRef.current?.getAction("editor.action.startFindReplaceAction")?.run();
  }

  function formatCode() {
    if (!formatterLanguageIds.has(selectedEditorLanguage)) {
      setStatus(`No local formatter is configured for ${selectedLanguage.displayName}.`);
      return;
    }
    const action = editorRef.current?.getAction("editor.action.formatDocument");
    if (!action) {
      setStatus(`No local formatter is available for ${selectedLanguage.displayName}.`);
      return;
    }
    void action.run().then(
      () => setStatus(`Applied the local Monaco formatter for ${selectedLanguage.displayName}.`),
      () => setStatus(`Formatting is unavailable for ${selectedLanguage.displayName}.`),
    );
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("Code copied to the clipboard.");
    } catch {
      setStatus("Clipboard access is unavailable in this browser.");
    }
  }

  function saveSnippet() {
    if (code.length > maxSavedCodeLength) {
      setStatus("This snippet is too large to save in browser storage.");
      return;
    }

    try {
      window.localStorage.setItem(savedSnippetKey, JSON.stringify({ languageId: selectedLanguage.id, code }));
      setSnippetSaved(true);
      setStatus("Snippet saved in this browser only.");
    } catch {
      setStatus("Browser storage is unavailable or full; download the source instead.");
    }
  }

  function loadSnippet() {
    try {
      const stored = window.localStorage.getItem(savedSnippetKey);
      if (!stored) {
        setStatus("No locally saved snippet was found.");
        return;
      }

      const parsed: unknown = JSON.parse(stored);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        !("languageId" in parsed) ||
        !("code" in parsed) ||
        typeof parsed.languageId !== "string" ||
        typeof parsed.code !== "string" ||
        parsed.code.length > maxSavedCodeLength ||
        !languageCatalog.some(({ id }) => id === parsed.languageId)
      ) {
        setStatus("The locally saved snippet is invalid and was not loaded.");
        return;
      }

      const languageId = parsed.languageId;
      const savedCode = parsed.code;
      stopRun();
      setSelectedLanguageId(languageId);
      setCode(savedCode);
      setCodeDrafts((drafts) => updateCodeDraft(drafts, languageId, savedCode));
      setSnippetSaved(true);
      setRunError(null);
      clearMarkers();
      setStatus("Snippet loaded from this browser.");
    } catch {
      setStatus("The locally saved snippet could not be read.");
    }
  }

  function downloadCode() {
    const extension = selectedLanguage.fileExtensions[0] ?? ".txt";
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selectedLanguage.id}${extension}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSnippetSaved(true);
    setStatus(`Downloaded ${link.download}.`);
  }

  return (
    <main className="code-lab-page" id="main-content">
      <section aria-labelledby="code-lab-title" className="container code-lab-intro">
        <p className="eyebrow">IT Club developer tools</p>
        <h1 id="code-lab-title">Code Lab</h1>
        <p className="hero-copy">
          Explore the language catalog, edit a snippet, and run supported Python, JavaScript, TypeScript, and Java locally in your browser.
        </p>
        <div className="code-lab-notice" role="note">
          <strong>Browser execution limits:</strong> code and input stay on this device. Python, JavaScript, TypeScript, and Java run;
          browser workers cannot provide a reliable hard memory limit and are not a hostile-code sandbox.
        </div>
      </section>

      <section aria-label="Code editing workspace" className="container code-lab-layout">
        <aside aria-label="Language catalog" className="language-catalog-panel">
          <div className="catalog-heading">
            <div>
              <p className="eyebrow">Browse</p>
              <h2>Languages</h2>
            </div>
            <span className="catalog-count">{languageCatalog.length}</span>
          </div>

          <label className="field-label" htmlFor="language-search">Search languages</label>
          <input
            autoComplete="off"
            className="code-lab-input"
            id="language-search"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Try Python or SQL"
            type="search"
            value={search}
          />

          <label className="field-label" htmlFor="language-category">Category</label>
          <select
            className="code-lab-input"
            id="language-category"
            onChange={(event) => setCategory(event.target.value)}
            value={category}
          >
            <option>All categories</option>
            {languageCategories.map((languageCategory) => (
              <option key={languageCategory}>{languageCategory}</option>
            ))}
          </select>

          <p className="catalog-result-count" aria-live="polite">
            {visibleLanguages.length} of {languageCatalog.length} languages
          </p>
          {visibleLanguages.length === 0 ? (
            <p className="catalog-empty">No languages match those filters.</p>
          ) : (
            <ul className="language-list">
              {visibleLanguages.map((language) => (
                <li key={language.id}>
                  <button
                    aria-current={language.id === selectedLanguage.id ? "true" : undefined}
                    className={`language-option${language.id === selectedLanguage.id ? " is-selected" : ""}`}
                    onClick={() => selectLanguage(language.id)}
                    type="button"
                  >
                    <span>{language.displayName}</span>
                    <span className={`language-option-tag${language.executionSupported ? " is-runnable" : ""}`}>
                      {language.executionSupported ? "Runnable" : "Unavailable"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section aria-label={`${selectedLanguage.displayName} editor`} className="editor-panel">
          <div className="editor-panel-heading">
            <div>
              <p className="eyebrow">Local browser IDE</p>
              <h2>{selectedLanguage.displayName}</h2>
            </div>
            <span className={`execution-badge${selectedLanguage.executionSupported ? " is-supported" : ""}`}>
              {selectedLanguage.executionSupported ? "Runs locally" : "Execution unavailable"}
            </span>
          </div>

          <div aria-label="Snippet actions" className="editor-toolbar">
            <button className="editor-button" onClick={() => void copyCode()} type="button">Copy</button>
            <button className="editor-button" id="save-snippet-button" onClick={saveSnippet} type="button">Save locally</button>
            <button className="editor-button" onClick={loadSnippet} type="button">
              Load saved
            </button>
            <button className="editor-button" onClick={openFind} type="button">Find</button>
            <button className="editor-button" onClick={openFindReplace} type="button">Replace</button>
            <button className="editor-button" onClick={formatCode} type="button">Format</button>
            <button className="editor-button" disabled={code === getStarterCode(selectedLanguage.id)} onClick={resetStarter} type="button">
              Reset starter
            </button>
            <button className="editor-button editor-button-primary" onClick={downloadCode} type="button">
              Download source
            </button>
          </div>

          <div className="code-editor-frame">
            <MonacoEditor
              defaultLanguage={selectedEditorLanguage}
              height="clamp(480px, 65vh, 620px)"
              language={selectedEditorLanguage}
              loading={<div className="monaco-loading" role="status">Loading Monaco editor…</div>}
              onChange={(value) => updateCode(value ?? "")}
              onMount={handleEditorMount}
              options={{
                ariaLabel: "Code editor with line numbers",
                autoClosingBrackets: "always",
                autoClosingQuotes: "always",
                autoIndent: "full",
                automaticLayout: true,
                bracketPairColorization: { enabled: true, independentColorPoolPerBracketType: true },
                editContext: false,
                formatOnPaste: true,
                formatOnType: true,
                guides: { bracketPairs: true, indentation: true },
                lineNumbers: "on",
                minimap: { enabled: false },
                padding: { top: 14, bottom: 14 },
                quickSuggestions: { other: true, comments: false, strings: false },
                scrollBeyondLastLine: false,
                suggestOnTriggerCharacters: true,
                tabSize: selectedLanguage.id === "python" ? 4 : 2,
                wordWrap: "on",
              }}
              theme="vs-dark"
              value={code}
              wrapperProps={{ "data-csp-nonce": nonce }}
            />
          </div>

          <section aria-label="Program input and execution" className="code-lab-run-panel">
            <div className="run-panel-heading">
              <div>
                <p className="eyebrow">Run locally</p>
                <h3>Program input</h3>
              </div>
              <span className={`runner-connection${runnerReady ? " is-ready" : ""}`}>
                {runnerReady ? "Runner ready" : "Preparing runner…"}
              </span>
            </div>
            <label className="field-label" htmlFor="program-input">Program input (one line per input() call)</label>
            <textarea
              className="code-lab-input program-input"
              disabled={!selectedLanguage.executionSupported}
              id="program-input"
              onChange={(event) => updateStdin(event.target.value)}
              placeholder="Enter one input value per line"
              value={stdin}
            />
            <p className="run-help">
              Python reads these lines with <code>input()</code>. JavaScript uses the provided <code>input()</code> helper.
              Blank lines are preserved; input is reset when you change languages.
            </p>
            {!selectedLanguage.executionSupported ? (
              <p className="unavailable-notice" role="note">
                Execution is unavailable for {selectedLanguage.displayName}; its editor and language metadata remain available.
              </p>
            ) : null}
            <div className="run-controls">
              <button
                className="editor-button editor-button-primary"
                disabled={!selectedLanguage.executionSupported || !runnerReady || runState === "starting" || runState === "running"}
                id="run-code-button"
                onClick={runCode}
                type="button"
              >
                Run <span className="shortcut-hint">Ctrl+Enter</span>
              </button>
              <button
                className="editor-button"
                disabled={runState !== "starting" && runState !== "running"}
                id="stop-run-button"
                onClick={stopRun}
                type="button"
              >
                Stop
              </button>
            </div>
            <p className="execution-status" aria-live="polite" role="status">{status}</p>
            <div className="run-result-summary" aria-label="Program completion details">
              <span>Status: {runState}</span>
              <span>Application exit status: {exitCode ?? "—"}</span>
              <span>Elapsed: {elapsedMs === null ? "—" : `${elapsedMs.toFixed(1)} ms`}</span>
            </div>
            <div className="execution-output-grid">
              <section aria-labelledby="stdout-title" className="execution-output-block">
                <h4 id="stdout-title">stdout</h4>
                <pre aria-live="off" className="execution-output">{stdout || "No standard output yet."}</pre>
              </section>
              <section aria-labelledby="stderr-title" className="execution-output-block">
                <h4 id="stderr-title">stderr</h4>
                <pre aria-live="off" className="execution-output">{stderr || "No standard error yet."}</pre>
              </section>
            </div>
            {runError ? (
              <section aria-labelledby="run-error-title" className="execution-error" role="alert">
                <h4 id="run-error-title">{runError.line ? `Error on line ${runError.line}` : runError.category === "transpile" ? "TypeScript transpilation error" : "Execution error"}</h4>
                <pre>{runError.message}</pre>
              </section>
            ) : null}
            <p className="run-security-note">
              Code and input stay in this browser. Source, input, combined output, and run time are bounded, but browser
              memory cannot be hard-limited and arbitrary hostile code is not safe to run.
            </p>
          </section>

          <section aria-labelledby="task-list-title" className="code-lab-tasks">
            <div className="task-panel-heading">
              <div>
                <p className="eyebrow">Guided practice</p>
                <h3 id="task-list-title">Your steps</h3>
              </div>
              <span className="task-progress">{completedTasks} / {tasks.length} complete</span>
            </div>
            <p className="task-panel-copy">
              These practice checks track source-writing steps only; Run evaluates the actual program for each supported language.
            </p>
            <ol className="task-list">
              {tasks.map((task, index) => (
                <li aria-current={task.status === "active" ? "step" : undefined} className={`task-step is-${task.status}`} key={task.id}>
                  <div className="task-step-topline">
                    <span className="task-step-number">Step {index + 1}</span>
                    <span className={`task-step-status is-${task.status}`}>
                      {task.status === "completed" ? "Completed" : task.status === "active" ? "Active" : "Locked"}
                    </span>
                  </div>
                  <p>{task.title}</p>
                  <button
                    aria-expanded={visibleHintId === task.id}
                    className="task-hint-button"
                    onClick={() => setVisibleHintId(visibleHintId === task.id ? null : task.id)}
                    type="button"
                  >
                    {visibleHintId === task.id ? "Hide hint" : "Show hint"}
                  </button>
                  {visibleHintId === task.id ? <p className="task-hint">{task.hint}</p> : null}
                </li>
              ))}
            </ol>
            <button className="editor-button" onClick={checkTasks} type="button">Check steps</button>
          </section>

          <div className="language-metadata">
            <h3>Language details</h3>
            <dl>
              <div><dt>Category</dt><dd>{selectedLanguage.category}</dd></div>
              <div>
                <dt>File extensions</dt>
                <dd>{selectedLanguage.fileExtensions.length ? selectedLanguage.fileExtensions.join(", ") : "Not listed"}</dd>
              </div>
              <div><dt>Highlighting identifier</dt><dd>{selectedLanguage.syntaxHighlightingId}</dd></div>
              <div><dt>Runtime</dt><dd>{selectedLanguage.executionEngine === "pyodide" ? `Pyodide ${PYODIDE_RUNTIME_VERSION}` : selectedLanguage.executionEngine === "typescript-worker" ? `TypeScript ${TYPESCRIPT_RUNTIME_VERSION} + Browser Worker` : selectedLanguage.id === "java" ? "Java 25 + TeaVM WebAssembly" : selectedLanguage.executionEngine === "browser-worker" ? "Browser Worker" : "Unavailable"}</dd></div>
              <div><dt>Execution</dt><dd>{selectedLanguage.executionSupported ? "Local browser only" : "Unavailable"}</dd></div>
            </dl>
            <p className="language-security-note">{selectedLanguage.securityRestrictions}</p>
            <a href={selectedLanguage.documentationUrl} rel="noopener noreferrer" target="_blank">
              Documentation for {selectedLanguage.displayName} <span aria-hidden="true">↗</span>
            </a>
          </div>
          <p className="local-storage-note">
            Saving stores one snippet in this browser&apos;s local storage. It is not synced to an account or sent to the
            IT Club API.
          </p>
        </section>
      </section>
      <iframe
        aria-hidden="true"
        key={runnerFrameKey}
        onError={() => {
          runnerReadyRef.current = false;
          setRunnerReady(false);
          setStatus("The isolated runner frame failed to load.");
        }}
        onLoad={() => {
          if (!runnerReadyRef.current) connectRunnerFrame(true);
        }}
        ref={iframeRef}
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts"
        src="/code-lab/runner"
        tabIndex={-1}
        title="Isolated Code Lab runner"
        className="code-lab-runner-frame"
      />
    </main>
  );
}