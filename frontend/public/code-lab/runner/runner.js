"use strict";

(() => {
  const MAX_SOURCE_BYTES = 100_000;
  const MAX_INPUT_BYTES = 32_000;
  const MAX_OUTPUT_CHARACTERS = 100_000;
  const MAX_RUN_TIME_MS = 20_000;
  const STATUS = document.getElementById("runner-status");
  const RUNNER_MAIN = document.querySelector("main");
  const PYODIDE_VERSION = RUNNER_MAIN?.dataset.pyodideVersion;
  const TYPESCRIPT_VERSION = RUNNER_MAIN?.dataset.typescriptVersion;
  const parentOrigin = new URL(window.location.href).origin;
  let port = null;
  let generation = 0;
  let activeRun = null;
  let warmPythonWorker = null;
  let warmPythonWorkerUrl = "";

  function notify(message) {
    if (STATUS) {
      STATUS.textContent = message;
    }
  }

  function send(message) {
    if (port) port.postMessage(message);
  }

  function stopActive(finalKind, extra = {}) {
    if (!activeRun) return;
    const run = activeRun;
    activeRun = null;
    generation += 1;
    clearTimeout(run.watchdog);
    if (run.workerPort) {
      run.workerPort.onmessage = null;
      run.workerPort.close();
    }
    const keepPythonRuntime = run.languageId === "python" &&
      (finalKind === "completed" || (finalKind === "error" && extra.category !== "runtime-load"));
    if (run.worker && !keepPythonRuntime) {
      run.worker.terminate();
      if (run.workerUrl) URL.revokeObjectURL(run.workerUrl);
      if (warmPythonWorker === run.worker) {
        warmPythonWorker = null;
        warmPythonWorkerUrl = "";
      }
    }
    if (finalKind) {
      send({ kind: finalKind, requestId: run.requestId, elapsedMs: Math.max(0, performance.now() - run.startedAt), ...extra });
    }
  }

  function isRunRequest(value) {
    if (!value || typeof value !== "object") return false;
    if (value.kind !== "run" || typeof value.requestId !== "string" || !value.requestId || value.requestId.length > 128) return false;
    if (value.languageId !== "python" && value.languageId !== "javascript" && value.languageId !== "typescript" && value.languageId !== "java") return false;
    if (typeof value.code !== "string" || typeof value.stdin !== "string") return false;
    const encoder = new TextEncoder();
    return encoder.encode(value.code).byteLength <= MAX_SOURCE_BYTES && encoder.encode(value.stdin).byteLength <= MAX_INPUT_BYTES;
  }

  function sendProtocolError(requestId, message) {
    send({ kind: "error", requestId: typeof requestId === "string" ? requestId.slice(0, 128) : "invalid", category: "protocol", message });
  }

  async function run(request) {
    if (!isRunRequest(request)) {
      sendProtocolError(request?.requestId, "The run request is invalid or exceeds the source/input limits.");
      return;
    }

    stopActive("cancelled", { exitCode: 130 });
    const runGeneration = ++generation;
    const startedAt = performance.now();
    const workerPath = request.languageId === "python"
      ? "/code-lab/runner/workers/python-worker.js"
      : request.languageId === "java"
        ? "/code-lab/runner/workers/java-worker.js"
        : "/code-lab/runner/workers/javascript-worker.js";
    const runState = { requestId: request.requestId, languageId: request.languageId, startedAt, worker: null, workerPort: null, workerUrl: "", watchdog: 0, outputCharacters: 0 };
    activeRun = runState;
    notify(`Starting ${request.languageId} in a browser Worker.`);
    send({ kind: "started", requestId: request.requestId });
    runState.watchdog = window.setTimeout(() => {
      if (activeRun === runState) stopActive("timeout", { exitCode: 124, message: "The browser watchdog stopped this run after 20 seconds." });
    }, MAX_RUN_TIME_MS);

    try {
      if (request.languageId === "python" && warmPythonWorker) {
        runState.worker = warmPythonWorker;
        runState.workerUrl = warmPythonWorkerUrl;
      } else if (request.languageId === "java") {
        runState.worker = new Worker(workerPath, { name: `itclub-code-lab-${request.languageId}` });
      } else {
        const response = await fetch(workerPath, { cache: "force-cache", credentials: "omit" });
        if (!response.ok) throw new Error("The local browser worker asset could not be loaded.");
        const workerSource = await response.text();
        if (workerSource.length > 256_000) throw new Error("The local browser worker asset exceeded its size limit.");
        if (activeRun !== runState || runGeneration !== generation) return;

        runState.workerUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
        runState.worker = new Worker(runState.workerUrl, { name: `itclub-code-lab-${request.languageId}` });
        if (request.languageId === "python") {
          warmPythonWorker = runState.worker;
          warmPythonWorkerUrl = runState.workerUrl;
        }
      }
      const channel = new MessageChannel();
      runState.workerPort = channel.port1;
      runState.workerPort.onmessage = ({ data }) => {
        if (activeRun !== runState || runGeneration !== generation || !data || typeof data !== "object") return;
        if (data.kind === "output" && (data.stream === "stdout" || data.stream === "stderr") && typeof data.text === "string") {
          const result = appendOutput(runState, data.stream, data.text);
          if (result.text) send({ kind: "output", requestId: request.requestId, stream: data.stream, text: result.text });
          if (result.truncated) stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
          return;
        }
        if (data.kind === "output-limit") {
          stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
          return;
        }
        if (data.kind === "runtime-loading") {
          notify("Loading the locally served Pyodide runtime.");
          send({ kind: "runtime-loading", requestId: request.requestId });
          return;
        }
        if (data.kind === "error" && typeof data.message === "string") {
          stopActive("error", {
            exitCode: 1,
            category: data.category === "syntax" || data.category === "input"
              ? data.category
              : data.category === "transpile" ? "transpile"
              : data.category === "runtime-load" ? "runtime-load" : "runtime",
            message: data.message.slice(0, 8_000),
            ...(Number.isInteger(data.line) ? { line: data.line } : {}),
          });
          return;
        }
        if (data.kind === "completed") stopActive("completed", { exitCode: 0 });
      };
      runState.workerPort.start();
      runState.worker.onerror = (event) => {
        event.preventDefault();
        if (activeRun === runState) {
          stopActive("error", {
            exitCode: 1,
            category: request.languageId === "python" ? "runtime-load" : "runtime",
            message: "The browser worker failed to execute.",
          });
        } else if (request.languageId === "python" && warmPythonWorker === runState.worker) {
          runState.worker.terminate();
          if (warmPythonWorkerUrl) URL.revokeObjectURL(warmPythonWorkerUrl);
          warmPythonWorker = null;
          warmPythonWorkerUrl = "";
        }
      };
      runState.worker.postMessage({
        kind: "run",
        requestId: request.requestId,
        languageId: request.languageId,
        code: request.code,
        stdin: request.stdin,
        pyodideBaseUrl: new URL(`/pyodide/${PYODIDE_VERSION}/`, window.location.href).href,
        javaBaseUrl: new URL("/code-lab/java-wasm/0.1.0/", window.location.href).href,
        ...(request.languageId === "typescript" ? {
          typescriptUrl: new URL(`/typescript/${TYPESCRIPT_VERSION}/typescript.js`, window.location.href).href,
        } : {}),
        port: channel.port2,
      }, [channel.port2]);
    } catch (error) {
      if (activeRun !== runState || runGeneration !== generation) return;
      stopActive("error", {
        exitCode: 1,
        category: request.languageId === "python" ? "runtime-load" : "runtime",
        message: error instanceof Error ? error.message.slice(0, 8_000) : "The local browser worker could not start.",
      });
    }
  }

  function appendOutput(run, stream, value) {
    const remaining = Math.max(0, MAX_OUTPUT_CHARACTERS - run.outputCharacters);
    const text = value.slice(0, remaining);
    run.outputCharacters += text.length;
    return { text, truncated: text.length < value.length };
  }

  function onPortMessage({ data }) {
    if (!data || typeof data !== "object") return;
    if (data.kind === "run") {
      void run(data);
    } else if (data.kind === "cancel" && activeRun && (!data.requestId || data.requestId === activeRun.requestId)) {
      stopActive("cancelled", { exitCode: 130 });
    }
  }

  function onWindowMessage(event) {
    if (window.parent === window) return;
    if (event.source !== window.parent) {
      notify("Runner rejected an unexpected message source.");
      return;
    }
    if (event.origin !== parentOrigin) {
      notify("Runner rejected a message from a different origin.");
      return;
    }
    if (event.data?.kind !== "init" || event.data?.protocolVersion !== 1 || event.ports.length !== 1) {
      notify("Runner rejected an invalid initialization message.");
      return;
    }
    stopActive("cancelled", { exitCode: 130 });
    port?.close();
    port = event.ports[0];
    port.onmessage = onPortMessage;
    port.start();
    notify("Isolated browser runner is ready.");
    send({ kind: "ready", protocolVersion: 1 });
  }

  window.addEventListener("message", onWindowMessage);
  notify("Runner script loaded; waiting for Code Lab initialization.");
  window.parent.postMessage({ kind: "runner-loaded", protocolVersion: 1 }, "*");
  window.addEventListener("pagehide", () => {
    stopActive();
    warmPythonWorker?.terminate();
    if (warmPythonWorkerUrl) URL.revokeObjectURL(warmPythonWorkerUrl);
    warmPythonWorker = null;
    warmPythonWorkerUrl = "";
    port?.close();
    port = null;
  }, { once: true });
  if (window.parent === window) notify("This route runs only when embedded by the Code Lab.");
})();