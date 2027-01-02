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
  codeLabRunTimeLimit,
  CODE_LAB_LIMITS,
  CODE_LAB_RUNNER_PROTOCOL_VERSION,
  createRunRequestId,
  executionClockNow,
  isCodeLabRunnerEvent,
  MONACO_EDITOR_VERSION,
  PYODIDE_RUNTIME_VERSION,
  SQLJS_RUNTIME_VERSION,
  TYPESCRIPT_RUNTIME_VERSION,
  pythonTracebackLine,
  RunGeneration,
  validateCodeLabRunRequest,
} from "@/lib/code-lab-runtime";
import { getCodeLabTasks } from "@/lib/code-lab-tasks";

const savedSnippetKey = "itclub-code-lab-snippet-v1";
const maxSavedCodeLength = 500_000;
const backendOnlyLanguageIds = new Set(["c", "cpp", "csharp", "go", "rust"]);
const runnableLanguages = languageCatalog.filter(({ executionSupported }) => executionSupported);
const featuredCatalogLanguageIds = [
  "python", "javascript", "sql", "java", "html", "c", "cpp", "csharp", "php", "swift", "kotlin", "typescript",
  "go", "rust", "scala", "dart", "r", "ruby", "css",
];
const editorLanguageIds = new Set(["python", "javascript", "html", "css", "sql", "php", "r"]);
const languageGlyphs: Readonly<Record<string, string>> = {
  python: "Py", javascript: "JS", typescript: "TS", java: "J", html: "5", css: "#", sql: "▤", c: "C",
  cpp: "C++", csharp: "C#", php: "php", swift: "S", kotlin: "K", go: "Go", rust: "R", scala: "≡", dart: "D", r: "R", ruby: "Rb",
};
const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => <div className="monaco-loading" role="status">Loading Monaco editor…</div>,
});

loader.config({ paths: { vs: `/monaco/${MONACO_EDITOR_VERSION}/vs` } });

type MonacoApi = typeof import("monaco-editor");
type RunError = { message: string; line?: number; category?: "transpile" | "compile" | "runtime" };
type RunState = "idle" | "starting" | "queued" | "running" | "completed" | "failed" | "cancelled" | "timed-out" | "limited";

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

function buildCodeLabPreviewDocument(languageId: string, source: string): string {
  const previewCsp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';";
  const previewContent = languageId === "css"
    ? `<style>${source}</style><main><h1>CSS preview</h1><p>Styles render in this sandboxed preview.</p><button>Example button</button></main>`
    : source;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${previewCsp}"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${previewContent}</body></html>`;
}

export function CodeLabWorkspace({ nonce }: { nonce: string }) {
  const [showCatalog, setShowCatalog] = useState(true);
  const [showAllCatalogLanguages, setShowAllCatalogLanguages] = useState(false);
  const [selectedLanguageId, setSelectedLanguageId] = useState("python");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All categories");
  const [code, setCode] = useState(() => getStarterCode("python"));
  const [codeDrafts, setCodeDrafts] = useState<CodeDrafts>(() => ({ python: getStarterCode("python") }));
  const [status, setStatus] = useState("Ready. Python, JavaScript, TypeScript, Java, SQL, PHP, R, and Ruby execute locally in your browser. HTML opens a sandboxed preview.");
  const [snippetSaved, setSnippetSaved] = useState(false);
  const [visibleHintId, setVisibleHintId] = useState<string | null>(null);
  const [stdin, setStdin] = useState("");
  const [stdout, setStdout] = useState("");
  const [stderr, setStderr] = useState("");
  const [runError, setRunError] = useState<RunError | null>(null);
  const [runState, setRunState] = useState<RunState>("idle");
  const [runnerReady, setRunnerReady] = useState(false);
  const [backendApiReady, setBackendApiReady] = useState(false);
  const [runnerFrameKey, setRunnerFrameKey] = useState(0);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [htmlPreviewTab, setHtmlPreviewTab] = useState<"browser" | "console">("browser");
  const [mobilePreviewMode, setMobilePreviewMode] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const portRef = useRef<MessagePort | null>(null);
  const activeRequestRef = useRef<string | null>(null);
  const activeGenerationRef = useRef(0);
  const generationRef = useRef(new RunGeneration());
  const runnerReadyRef = useRef(false);
  const handleRunnerEventRef = useRef<(value: unknown) => void>(() => undefined);
  const runWatchdogRef = useRef<number | null>(null);
  const runStartedAtRef = useRef<number | null>(null);
  const backendRunActiveRef = useRef(false);
  const backendCancelledRef = useRef(false);
  const backendJobIdRef = useRef<string | null>(null);
  const outputLengthRef = useRef(0);
  const requestCounterRef = useRef(0);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);

  const selectedLanguage = languageCatalog.find(({ id }) => id === selectedLanguageId) ?? languageCatalog[0];
  const selectedFileName = selectedLanguage.id === "html" ? "index.html"
    : selectedLanguage.id === "css" ? "style.css"
    : selectedLanguage.id === "javascript" ? "script.js"
    : `main${selectedLanguage.fileExtensions[0] ?? ".txt"}`;
  const selectedEditorLanguage = monacoLanguageId(selectedLanguage.id, selectedLanguage.editorMode);
  const selectedSupportsBackend = selectedLanguage.backendExecutionSupported;
  const selectedUsesBackend = selectedSupportsBackend && backendApiReady;
  const selectedBrowserFallbackAvailable = !backendOnlyLanguageIds.has(selectedLanguage.id);
  const selectedNeedsBrowserRunner = ["browser-worker", "typescript-worker", "pyodide", "browser-wasm"]
    .includes(selectedLanguage.executionEngine ?? "");
  const selectedExecutionReady = !selectedLanguage.executionSupported ? false
    : selectedSupportsBackend ? backendApiReady || (selectedBrowserFallbackAvailable && selectedNeedsBrowserRunner && runnerReady)
    : selectedNeedsBrowserRunner ? runnerReady : true;
  const tasks = useMemo(() => getCodeLabTasks(code, snippetSaved), [code, snippetSaved]);
  const completedTasks = tasks.filter(({ status: taskStatus }) => taskStatus === "completed").length;
  const visibleLanguages = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matches = languageCatalog.filter((language) => {
      const matchesCategory = category === "All categories" || language.category === category;
      const matchesQuery =
        !query ||
        language.displayName.toLowerCase().includes(query) ||
        language.id.includes(query) ||
        language.category.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });
    return [
      ...matches.filter(({ id }) => id === selectedLanguageId),
      ...matches.filter((language) => language.id !== selectedLanguageId && language.executionSupported),
      ...matches.filter((language) => language.id !== selectedLanguageId && !language.executionSupported),
    ];
  }, [category, search, selectedLanguageId]);
  const catalogLanguages = showAllCatalogLanguages || search.trim() || category !== "All categories"
    ? visibleLanguages
    : featuredCatalogLanguageIds.flatMap((languageId) =>
      visibleLanguages.filter((language) => language.id === languageId && language.executionSupported),
    );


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

  useEffect(() => {
    let active = true;
    void fetch("/api/code-lab/languages", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Sandbox API is unavailable.");
        return response.json() as Promise<{ languages?: unknown }>;
      })
      .then((result) => {
        if (active) setBackendApiReady(Array.isArray(result.languages));
      })
      .catch(() => {
        if (active) setBackendApiReady(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    const jobId = backendJobIdRef.current;
    if (backendRunActiveRef.current && jobId) {
      void fetch(`/api/code-lab/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", keepalive: true });
    }
  }, []);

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

  async function runBackendCode() {
    if (backendRunActiveRef.current) {
      setStatus("A sandboxed run is already active. Stop it before starting another run.");
      return;
    }
    const cadence = claimCodeLabRun(window.sessionStorage);
    if (!cadence.allowed) {
      setStatus(`Please wait ${(cadence.retryAfterMs / 1000).toFixed(1)} seconds before running again.`);
      return;
    }

    const requestId = createRunRequestId(++requestCounterRef.current);
    try {
      validateCodeLabRunRequest({ kind: "run", requestId, languageId: selectedLanguage.id, code, stdin });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The run request is invalid.";
      setRunState("failed");
      setExitCode(1);
      setElapsedMs(null);
      setRunError({ message });
      setStatus(message);
      return;
    }

    backendRunActiveRef.current = true;
    backendCancelledRef.current = false;
    backendJobIdRef.current = null;
    runStartedAtRef.current = executionClockNow();
    outputLengthRef.current = 0;
    setStdout("");
    setStderr("");
    setRunError(null);
    setMarkers(null);
    setRunState("starting");
    setExitCode(null);
    setElapsedMs(null);
    setStatus("Submitting code to the Flask sandbox queue.");

    const requestCancellation = (jobId: string) => {
      void fetch(`/api/code-lab/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }).catch(() => undefined);
    };
    const finishBackend = (
      state: RunState,
      message: string,
      exitCode: number,
      elapsed?: number,
      error: RunError | null = null,
    ) => {
      backendRunActiveRef.current = false;
      backendJobIdRef.current = null;
      finishRun(state, message, exitCode, elapsed, error);
    };

    runWatchdogRef.current = window.setTimeout(() => {
      if (!backendRunActiveRef.current) return;
      backendCancelledRef.current = true;
      if (backendJobIdRef.current) requestCancellation(backendJobIdRef.current);
      finishBackend("timed-out", "The sandbox service exceeded its queue and execution deadline.", 124, undefined, {
        message: "No final result arrived before the Code Lab watchdog deadline.",
      });
    }, 215_000);

    try {
      const submission = await fetch("/api/code-lab/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: selectedLanguage.id, code, stdin }),
      });
      const submissionBody: unknown = await submission.json().catch(() => null);
      const submitted = submissionBody && typeof submissionBody === "object"
        ? submissionBody as Record<string, unknown> : {};
      if (backendCancelledRef.current) {
        if (typeof submitted.job_id === "string") requestCancellation(submitted.job_id);
        return;
      }
      if (!submission.ok || typeof submitted.job_id !== "string") {
        const message = typeof submitted.message === "string"
          ? submitted.message
          : typeof submitted.error === "string" ? submitted.error : `Sandbox submission failed (${submission.status}).`;
        finishBackend("failed", message, submission.status || 1, undefined, { message });
        return;
      }

      const jobId = submitted.job_id;
      backendJobIdRef.current = jobId;
      if (backendCancelledRef.current) {
        requestCancellation(jobId);
        return;
      }

      while (backendRunActiveRef.current && !backendCancelledRef.current) {
        const response = await fetch(`/api/code-lab/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        const responseBody: unknown = await response.json().catch(() => null);
        if (backendCancelledRef.current) return;
        const job = responseBody && typeof responseBody === "object"
          ? responseBody as Record<string, unknown> : {};
        if (!response.ok) {
          const message = typeof job.message === "string"
            ? job.message
            : typeof job.error === "string" ? job.error : `Sandbox status request failed (${response.status}).`;
          requestCancellation(jobId);
          finishBackend("failed", message, response.status || 1, undefined, { message });
          return;
        }
        if (job.status === "queued" || job.status === "deferred" || job.status === "scheduled") {
          setRunState("queued");
          const position = typeof job.queue_position === "number" ? ` Position ${job.queue_position + 1}.` : "";
          setStatus(`Queued for an isolated runner.${position}`);
          await new Promise((resolve) => window.setTimeout(resolve, 1_500));
          continue;
        }
        if (job.status === "started") {
          setRunState("running");
          setStatus("Compiling or running in a network-disabled container.");
          await new Promise((resolve) => window.setTimeout(resolve, 1_500));
          continue;
        }

        const result = job.result && typeof job.result === "object"
          ? job.result as Record<string, unknown> : {};
        const resultStdout = typeof result.stdout === "string" ? result.stdout : "";
        const resultStderr = typeof result.stderr === "string" ? result.stderr : "";
        const compileError = typeof result.compile_error === "string" ? result.compile_error : "";
        const runtimeError = typeof result.runtime_error === "string" ? result.runtime_error : "";
        const outputBudget = CODE_LAB_LIMITS.outputCharacters;
        const boundedStdout = resultStdout.slice(0, outputBudget);
        const boundedStderr = resultStderr.slice(0, Math.max(0, outputBudget - boundedStdout.length));
        setStdout(boundedStdout);
        setStderr(boundedStderr || compileError || runtimeError);
        const elapsed = typeof result.execution_time_ms === "number" ? result.execution_time_ms : undefined;
        const exitCode = typeof result.exit_code === "number" ? result.exit_code : job.status === "finished" ? 0 : 1;
        if (job.status === "canceled" || job.status === "stopped") {
          finishBackend("cancelled", "Program stopped.", 130, elapsed);
        } else if (result.timed_out === true) {
          finishBackend("timed-out", "The sandbox runner timed out.", 124, elapsed, { message: runtimeError || "Execution timed out." });
        } else if (result.output_limited === true) {
          finishBackend("limited", "Output reached the sandbox limit.", 125, elapsed, { message: "Combined output was limited to 100,000 characters." });
        } else if (compileError) {
          finishBackend("failed", "Compilation failed in the sandbox.", exitCode, elapsed, { message: compileError, category: "compile" });
        } else if (runtimeError || exitCode !== 0 || job.status === "failed") {
          const message = runtimeError || resultStderr || "The program exited with an error.";
          finishBackend("failed", "Program failed in the sandbox.", exitCode, elapsed, { message, category: "runtime" });
        } else if (job.status === "finished") {
          finishBackend("completed", "Program completed in the sandbox.", exitCode, elapsed);
        } else {
          finishBackend("failed", "The sandbox returned an unknown job state.", 1, elapsed, { message: String(job.status ?? "Unknown status") });
        }
        return;
      }
    } catch {
      if (!backendCancelledRef.current) {
        if (backendJobIdRef.current) requestCancellation(backendJobIdRef.current);
        finishBackend("failed", "The Flask sandbox service connection was lost.", 1, undefined, {
          message: "Could not reach the sandbox API or poll its job status.",
        });
      }
    }
  }

  function stopRun() {
    if (backendRunActiveRef.current) {
      backendCancelledRef.current = true;
      const jobId = backendJobIdRef.current;
      if (jobId) {
        void fetch(`/api/code-lab/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }).catch(() => undefined);
      }
      backendRunActiveRef.current = false;
      backendJobIdRef.current = null;
      const elapsed = runStartedAtRef.current === null ? null : Math.max(0, executionClockNow() - runStartedAtRef.current);
      finishRun("cancelled", "Stop requested; the sandbox container is being cancelled.", 130, elapsed ?? undefined);
      return;
    }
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
    if (selectedLanguage.executionEngine === "html-preview") {
      if (new TextEncoder().encode(code).byteLength > CODE_LAB_LIMITS.sourceBytes) {
        setStatus(`${selectedLanguage.displayName} source exceeds the ${CODE_LAB_LIMITS.sourceBytes.toLocaleString()} byte limit.`);
        return;
      }
      setStdout(`${selectedLanguage.displayName} rendered in the sandboxed browser preview.`);
      setStderr("");
      setRunError(null);
      setRunState("completed");
      setExitCode(0);
      setElapsedMs(0);
      setStatus(`${selectedLanguage.displayName} preview updated locally in a sandboxed frame.`);
      return;
    }
    if (selectedLanguage.backendExecutionSupported && backendApiReady) {
      void runBackendCode();
      return;
    }
    if (selectedLanguage.backendExecutionSupported && backendOnlyLanguageIds.has(selectedLanguage.id)) {
      setStatus(`${selectedLanguage.displayName} requires the Flask sandbox. Configure the execution service to run this language.`);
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

    const cadence = claimCodeLabRun(window.sessionStorage);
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
    setStatus(selectedLanguage.backendExecutionSupported
      ? "Flask sandbox unavailable; using the local browser fallback."
      : "Starting the isolated browser Worker with a fresh input queue.");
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
    }, codeLabRunTimeLimit(selectedLanguage.id) + 5_000);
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
    setHtmlPreviewTab("browser");
    setMobilePreviewMode(false);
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
    const backendSupported = languageCatalog.find(({ id }) => id === languageId)?.backendExecutionSupported;
    setStatus(backendSupported
      ? backendApiReady
        ? "Starter loaded. Runs use the queued, isolated Flask sandbox service."
        : backendOnlyLanguageIds.has(languageId)
          ? `Starter loaded. ${languageCatalog.find(({ id }) => id === languageId)?.displayName ?? languageId} requires the Flask sandbox.`
          : "Starter loaded. The local browser fallback is available while the Flask sandbox is offline."
      : "Starter loaded. Browser runtimes run locally in your browser.");
  }

  function updateCode(value: string) {
    if (activeRequestRef.current || backendRunActiveRef.current) stopRun();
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
    if (backendRunActiveRef.current) stopRun();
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
    setStatus(`${completedTasks} of ${tasks.length} practice steps complete. Browser languages run locally; server languages use the sandbox queue.`);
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

  function clearRunOutput() {
    setStdout("");
    setStderr("");
    setRunError(null);
    clearMarkers();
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
    <main className={`code-lab-page${showCatalog ? " is-catalog" : " is-workspace"}`} id="main-content">
      <header className="code-lab-app-header">
        <div className="code-lab-brand">
          <span aria-hidden="true" className="code-lab-brand-mark">IC</span>
          <div>
            <p className="code-lab-brand-name">IT Club</p>
            <h1 id="code-lab-title">{showCatalog ? "Code Lab" : `${selectedLanguage.displayName} Online ${editorLanguageIds.has(selectedLanguage.id) ? "Editor" : "Compiler"}`}</h1>
          </div>
        </div>
        <div className="code-lab-header-actions">
          <p className="code-lab-header-note"><span aria-hidden="true" className="code-lab-status-dot" /> Local runtimes · secure sandbox runners</p>
          {!showCatalog ? (
            <button className="code-lab-browse-button" onClick={() => setShowCatalog(true)} type="button">All compilers</button>
          ) : null}
        </div>
      </header>

      {showCatalog ? (
        <section aria-label="Available compilers" className="code-lab-catalog-page">
          <div className="catalog-page-heading">
            <div>
              <p className="eyebrow">IT Club · Code Lab</p>
              <h2>Online compilers</h2>
              <p>Choose a language to open its editor. Runnable languages are ready in your browser or the club sandbox.</p>
            </div>
            <span className="catalog-count">{languageCatalog.length} languages</span>
          </div>
          <div className="catalog-page-filters">
            <label className="catalog-search-field">
              <span>Search languages</span>
              <input
                autoComplete="off"
                className="code-lab-input"
                id="language-search"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Try Python or SQL"
                type="search"
                value={search}
              />
            </label>
            <label className="catalog-category-field">
              <span>Category</span>
              <select className="code-lab-input" id="language-category" onChange={(event) => setCategory(event.target.value)} value={category}>
                <option>All categories</option>
                {languageCategories.map((languageCategory) => <option key={languageCategory}>{languageCategory}</option>)}
              </select>
            </label>
            <p className="catalog-result-count" aria-live="polite">{catalogLanguages.length} of {languageCatalog.length} languages</p>
          </div>
          {catalogLanguages.length === 0 ? (
            <p className="catalog-empty">No languages match those filters.</p>
          ) : (
            <ul className="compiler-card-grid">
              {catalogLanguages.map((language) => (
                <li key={language.id}>
                  <button
                    aria-label={`Open ${language.displayName} ${editorLanguageIds.has(language.id) ? "editor" : "compiler"}`}
                    aria-current={language.id === selectedLanguage.id ? "true" : undefined}
                    className={`compiler-card${language.executionSupported ? " is-runnable" : " is-unavailable"}`}
                    onClick={() => { selectLanguage(language.id); setShowCatalog(false); }}
                    title={`${language.displayName} ${editorLanguageIds.has(language.id) ? "editor" : "compiler"}`}
                    type="button"
                  >
                    <span aria-hidden="true" className={`compiler-card-glyph glyph-${language.id}`}>{languageGlyphs[language.id] ?? language.displayName.slice(0, 2).toUpperCase()}</span>
                    <span className="compiler-card-name">{language.displayName} {editorLanguageIds.has(language.id) ? "Editor" : "Compiler"}</span>
                    <span className={`compiler-card-arrow${language.executionSupported ? "" : " is-unavailable"}`} aria-hidden="true">→</span>
                    <span className="compiler-card-status">{language.executionSupported ? language.backendExecutionSupported ? "Browser / sandbox" : "Runs in browser" : "Editor only"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {showAllCatalogLanguages ? (
            <button className="catalog-more-languages" onClick={() => setShowAllCatalogLanguages(false)} type="button">
              Show runnable compilers <span aria-hidden="true">↑</span>
            </button>
          ) : !search.trim() && category === "All categories" ? (
            <button className="catalog-more-languages" onClick={() => setShowAllCatalogLanguages(true)} type="button">
              Browse all {languageCatalog.length} languages <span aria-hidden="true">→</span>
            </button>
          ) : null}
        </section>
      ) : (
      <section aria-label="Code editing workspace" className="code-lab-layout">
        <aside aria-label="Runnable languages" className="language-catalog-panel">
          <button aria-label="Browse all compilers" className="language-rail-browse" onClick={() => setShowCatalog(true)} title="Browse all compilers" type="button">
            <span aria-hidden="true">⌕</span>
          </button>
          <div className="language-rail-divider" />
          <nav aria-label="Runnable languages" className="language-rail-list">
            {runnableLanguages.map((language) => (
              <button
                aria-current={language.id === selectedLanguage.id ? "true" : undefined}
                aria-label={language.displayName}
                className={`language-option${language.id === selectedLanguage.id ? " is-selected" : ""}`}
                key={language.id}
                onClick={() => selectLanguage(language.id)}
                title={language.displayName}
                type="button"
              >
                <span aria-hidden="true" className={`language-rail-glyph glyph-${language.id}`}>{languageGlyphs[language.id] ?? language.displayName.slice(0, 2).toUpperCase()}</span>
              </button>
            ))}
          </nav>
        </aside>

        <section aria-label={`${selectedLanguage.displayName} editor`} className="editor-panel">
          <div className="editor-panel-heading">
            <div className="editor-file-heading">
              <span aria-hidden="true" className="editor-file-icon">{selectedLanguage.fileExtensions[0]?.replace(".", "").slice(0, 2).toUpperCase() ?? "TXT"}</span>
              <div>
                <p className="eyebrow">Editing locally</p>
                <h2>{selectedFileName}</h2>
              </div>
            </div>
            <span className={`execution-badge${selectedLanguage.executionSupported ? " is-supported" : ""}`}>
              {selectedLanguage.displayName}
            </span>
            <span className="editor-language-name">{selectedLanguage.displayName}</span>
          </div>

          <div aria-label="Snippet actions" className="editor-toolbar">
            <details className="editor-tools-menu">
              <summary className="editor-button">Tools</summary>
              <div className="editor-tool-popover">
                <button className="editor-button" onClick={() => void copyCode()} type="button">Copy</button>
                <button className="editor-button" id="save-snippet-button" onClick={saveSnippet} type="button">Save locally</button>
                <button className="editor-button" onClick={loadSnippet} type="button">Load saved</button>
                <button className="editor-button" onClick={openFind} type="button">Find</button>
                <button className="editor-button" onClick={openFindReplace} type="button">Replace</button>
                <button className="editor-button" onClick={formatCode} type="button">Format</button>
                <button className="editor-button" disabled={code === getStarterCode(selectedLanguage.id)} onClick={resetStarter} type="button">Reset starter</button>
                <button className="editor-button editor-button-primary" onClick={downloadCode} type="button">Download source</button>
                <button className="editor-button" onClick={clearRunOutput} type="button">Clear output</button>
              </div>
            </details>
            <div className="editor-run-actions">
              <button
                className="editor-button editor-button-primary code-lab-run-button"
                disabled={!selectedLanguage.executionSupported || !selectedExecutionReady || runState === "starting" || runState === "queued" || runState === "running"}
                id="run-code-button"
                onClick={runCode}
                type="button"
              >
                Run <span className="shortcut-hint">Ctrl+Enter</span>
              </button>
              <button
                className="editor-button code-lab-stop-button"
                disabled={runState !== "starting" && runState !== "queued" && runState !== "running"}
                id="stop-run-button"
                onClick={stopRun}
                type="button"
              >
                Stop
              </button>
            </div>
          </div>

          <div className={`editor-workbench-area${mobilePreviewMode ? " is-preview" : ""}`}>
            {selectedLanguage.executionEngine === "html-preview" ? (
              <div aria-label="Editor view" className="mobile-code-view-tabs" role="tablist">
                <button
                  aria-selected={!mobilePreviewMode}
                  className={`mobile-code-view-tab${!mobilePreviewMode ? " is-active" : ""}`}
                  id="mobile-code-tab"
                  onClick={() => setMobilePreviewMode(false)}
                  role="tab"
                  type="button"
                >Code</button>
                <button
                  aria-selected={mobilePreviewMode}
                  className={`mobile-code-view-tab${mobilePreviewMode ? " is-active" : ""}`}
                  id="mobile-preview-tab"
                  onClick={() => setMobilePreviewMode(true)}
                  role="tab"
                  type="button"
                >Preview</button>
              </div>
            ) : null}
            <div className={`code-editor-frame${mobilePreviewMode ? " is-mobile-preview-hidden" : ""}`}>
            <MonacoEditor
              defaultLanguage={selectedEditorLanguage}
              height="100%"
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
            {selectedLanguage.executionEngine === "html-preview" && mobilePreviewMode ? (
              <iframe
                className="mobile-live-preview"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts"
                srcDoc={buildCodeLabPreviewDocument(selectedLanguage.id, code)}
                title={`Live ${selectedLanguage.displayName} preview`}
              />
            ) : null}
          </div>

          <section
            aria-label={selectedLanguage.executionEngine === "html-preview" ? "HTML preview and console" : "Program input and execution"}
            className={`code-lab-run-panel${selectedLanguage.executionEngine === "html-preview" ? " is-html-preview" : ""}`}
          >
            <div className="run-panel-heading">
              {selectedLanguage.executionEngine === "html-preview" ? (
                <div aria-label="HTML output views" className="output-tabs" role="tablist">
                  <button
                    aria-selected={htmlPreviewTab === "browser"}
                    className={`output-tab${htmlPreviewTab === "browser" ? " is-active" : ""}`}
                    onClick={() => setHtmlPreviewTab("browser")}
                    role="tab"
                    type="button"
                  >Browser</button>
                  <button
                    aria-selected={htmlPreviewTab === "console"}
                    className={`output-tab${htmlPreviewTab === "console" ? " is-active" : ""}`}
                    onClick={() => setHtmlPreviewTab("console")}
                    role="tab"
                    type="button"
                  >Console</button>
                </div>
              ) : (
                <div aria-label="Output views" className="output-tabs">
                  <span aria-current="page" className="output-tab is-active">Output</span>
                  <span aria-disabled="true" className="output-tab is-unavailable" title="Shell access is not available in this workspace">Shell</span>
                </div>
              )}
              <span className={`runner-connection${selectedExecutionReady ? " is-ready" : ""}`}>
                {selectedSupportsBackend
                  ? backendApiReady ? "Sandbox API ready" : selectedBrowserFallbackAvailable && runnerReady ? "Runner ready" : "Sandbox API unavailable"
                  : selectedNeedsBrowserRunner ? runnerReady ? "Browser runner ready" : "Preparing browser runner…"
                  : selectedLanguage.executionSupported ? "Browser preview ready" : "Unavailable"}
              </span>
            </div>
            {selectedLanguage.executionEngine === "html-preview" ? (
              <div className="html-preview-panel">
                {htmlPreviewTab === "browser" ? (
                  <iframe
                    className="html-preview-frame"
                    referrerPolicy="no-referrer"
                    sandbox="allow-scripts"
                    srcDoc={buildCodeLabPreviewDocument(selectedLanguage.id, code)}
                    title="Live HTML preview"
                  />
                ) : (
                  <div className="html-console-panel">
                    <p className="execution-status" aria-live="polite" role="status">{status}</p>
                    <div className="run-result-summary" aria-label="Preview completion details">
                      <span>Status: {runState}</span>
                      <span>Application exit status: {exitCode ?? "—"}</span>
                      <span>Elapsed: {elapsedMs === null ? "—" : `${(elapsedMs / 1000).toFixed(2)} s`}</span>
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
                        <h4 id="run-error-title">Execution error</h4>
                        <pre>{runError.message}</pre>
                      </section>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <>
                <label className="field-label" htmlFor="program-input">Program input <span>(one value per input() call)</span></label>
                <textarea
                  className="code-lab-input program-input"
                  disabled={!selectedLanguage.executionSupported || (selectedLanguage.id === "dart" && !backendApiReady)}
                  id="program-input"
                  onChange={(event) => updateStdin(event.target.value)}
                  placeholder="Enter one input value per line"
                  value={stdin}
                />
                <p className="run-help">
                  Enter one input value per line for programs that read from standard input. Blank lines are preserved;
                  input is reset when you change languages. Browser previews and SQLite queries do not use this input box.
                  {selectedLanguage.id === "dart" && !backendApiReady ? " Dart's browser fallback does not support stdin." : ""}
                </p>
                {!selectedLanguage.executionSupported ? (
                  <p className="unavailable-notice" role="note">
                    Execution is unavailable for {selectedLanguage.displayName}; its editor and language metadata remain available.
                  </p>
                ) : null}
                {selectedSupportsBackend && !backendApiReady ? (
                  <p className="unavailable-notice" role="note">
                    {selectedBrowserFallbackAvailable
                      ? "The Flask sandbox is not connected. Runs use the browser fallback until CODE_LAB_EXECUTION_API_URL is configured and the execution service is started."
                      : "This language requires the Flask sandbox. Configure CODE_LAB_EXECUTION_API_URL and start the execution service to run it."}
                  </p>
                ) : null}
                <p className="execution-status" aria-live="polite" role="status">{status}</p>
                <div className="run-result-summary" aria-label="Program completion details">
                  <span>Status: {runState}</span>
                  <span>Application exit status: {exitCode ?? "—"}</span>
                  <span>Elapsed: {elapsedMs === null ? "—" : `${(elapsedMs / 1000).toFixed(2)} s`}</span>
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
                    <h4 id="run-error-title">{runError.line ? `Error on line ${runError.line}` : runError.category === "transpile" ? "TypeScript transpilation error" : runError.category === "compile" ? "Compilation error" : "Execution error"}</h4>
                    <pre>{runError.message}</pre>
                  </section>
                ) : null}
                <p className="run-security-note">
                  {selectedUsesBackend
                    ? "Backend source and stdin are sent to the configured Flask sandbox service and executed in an isolated container."
                    : selectedSupportsBackend
                      ? selectedBrowserFallbackAvailable
                        ? "The Flask service is unavailable, so this run uses a browser fallback on this device. Browser memory cannot be hard-limited."
                        : "This language only runs in the configured Flask sandbox."
                      : "Browser runs stay on this device. Browser memory cannot be hard-limited, so do not run untrusted code."}
                </p>
              </>
            )}
          </section>

          <details className="code-lab-details">
            <summary>Practice and language details</summary>
            <div className="code-lab-details-content">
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
              <div><dt>Runtime</dt><dd>{selectedUsesBackend ? "Pinned server image · Docker sandbox" : selectedLanguage.executionEngine === "pyodide" ? `Pyodide ${PYODIDE_RUNTIME_VERSION}` : selectedLanguage.executionEngine === "typescript-worker" ? `TypeScript ${TYPESCRIPT_RUNTIME_VERSION} + Browser Worker` : selectedLanguage.id === "sql" ? `SQLite ${SQLJS_RUNTIME_VERSION} + Browser Worker` : selectedLanguage.executionEngine === "html-preview" ? "Sandboxed browser preview" : selectedLanguage.executionEngine === "browser-worker" ? "Browser Worker" : "Unavailable"}</dd></div>
              <div><dt>Execution</dt><dd>{selectedUsesBackend ? "Flask queue · isolated Docker container" : selectedSupportsBackend ? "Local browser fallback" : selectedLanguage.executionSupported ? "Local browser only" : "Unavailable"}</dd></div>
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
            </div>
          </details>
        </section>
      </section>
      )}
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
