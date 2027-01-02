"use strict";

(() => {
  const MAX_SOURCE_BYTES = 100_000;
  const MAX_INPUT_BYTES = 32_000;
  const MAX_OUTPUT_CHARACTERS = 100_000;
  const DEFAULT_RUN_TIME_MS = 20_000;
  const RUN_TIME_MS_BY_LANGUAGE = {
    c: 120_000,
    cpp: 120_000,
    csharp: 120_000,
    go: 120_000,
    rust: 120_000,
    swift: 180_000,
    kotlin: 180_000,
    scala: 180_000,
    dart: 180_000,
  };
  const STATUS = document.getElementById("runner-status");
  const RUNNER_MAIN = document.querySelector("main");
  const PYODIDE_VERSION = RUNNER_MAIN?.dataset.pyodideVersion;
  const TYPESCRIPT_VERSION = RUNNER_MAIN?.dataset.typescriptVersion;
  const CODE_PLAYPAD_VERSION = RUNNER_MAIN?.dataset.codePlaypadVersion;
  const GO_TOOLCHAIN_VERSION = RUNNER_MAIN?.dataset.goToolchainVersion;
  const SWIFT_RUNTIME_VERSION = RUNNER_MAIN?.dataset.swiftRuntimeVersion;
  const KOTLIN_RUNTIME_VERSION = RUNNER_MAIN?.dataset.kotlinRuntimeVersion;
  const SCALA_RUNTIME_VERSION = RUNNER_MAIN?.dataset.scalaRuntimeVersion;
  const DART_RUNTIME_VERSION = RUNNER_MAIN?.dataset.dartRuntimeVersion;
  const CODE_PLAYPAD_LANGUAGES = ["c", "cpp", "csharp", "go", "rust"];
  const WASM_WORKER_LANGUAGES = ["kotlin"];
  const PAGE_WASM_LANGUAGES = ["swift", "scala"];
  const parentOrigin = new URL(window.location.href).origin;
  let port = null;
  let generation = 0;
  let activeRun = null;
  let warmPythonWorker = null;
  let warmPythonWorkerUrl = "";
  let warmWasmWorker = null;
  let warmWasmLanguageId = "";
  let swiftRuntimePromise = null;
  let warmSwiftRuntime = null;
  let scalaRuntimePromise = null;
  let warmScalaRuntime = null;
  const pageRuntimeScriptPromises = new Map();
  let codePlayPadModulePromise = null;
  let dartpadPromise = null;
  let warmDartpad = null;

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
    const keepWasmRuntime = WASM_WORKER_LANGUAGES.includes(run.languageId) &&
      (finalKind === "completed" || (finalKind === "error" && extra.category !== "runtime-load"));
    if (run.runtimeElement) {
      try { run.runtimeElement.stop?.(); } catch {}
      run.runtimeElement.remove?.();
      run.runtimeElement = null;
    }
    const disposeDartpad = finalKind === "cancelled" || finalKind === "timeout" || finalKind === "output-limit" ||
      (finalKind === "error" && extra.category === "runtime-load");
    const disposePageRuntime = disposeDartpad;
    if (run.pageRuntime || run.pageRuntimePromise) {
      const runtime = run.pageRuntime || (run.languageId === "swift" ? warmSwiftRuntime : warmScalaRuntime);
      if (disposePageRuntime && runtime) {
        runtime.destroy?.();
        if (run.languageId === "swift" && warmSwiftRuntime === runtime) warmSwiftRuntime = null;
        if (run.languageId === "scala" && warmScalaRuntime === runtime) warmScalaRuntime = null;
      } else if (disposePageRuntime && run.pageRuntimePromise) {
        void run.pageRuntimePromise.then((pendingRuntime) => {
          pendingRuntime?.destroy?.();
          if (warmSwiftRuntime === pendingRuntime) warmSwiftRuntime = null;
          if (warmScalaRuntime === pendingRuntime) warmScalaRuntime = null;
        }).catch(() => {});
      }
      if (run.languageId === "swift" && swiftRuntimePromise === run.pageRuntimePromise) swiftRuntimePromise = null;
      if (run.languageId === "scala" && scalaRuntimePromise === run.pageRuntimePromise) scalaRuntimePromise = null;
      run.pageRuntime = null;
      run.pageRuntimePromise = null;
    }
    if (run.dartpad || run.dartpadPromise) {
      const pad = run.dartpad || warmDartpad;
      if (disposeDartpad && pad) {
        void pad.dispose?.();
        if (warmDartpad === pad) warmDartpad = null;
      } else if (disposeDartpad && run.dartpadPromise) {
        void run.dartpadPromise.then((pendingPad) => {
          pendingPad?.dispose?.();
          if (warmDartpad === pendingPad) warmDartpad = null;
        }).catch(() => {});
      }
      if (dartpadPromise === run.dartpadPromise) dartpadPromise = null;
      run.dartpad = null;
      run.dartpadPromise = null;
    }
    if (run.worker && !keepPythonRuntime && !keepWasmRuntime) {
      run.worker.terminate();
      if (run.workerUrl) URL.revokeObjectURL(run.workerUrl);
      if (warmPythonWorker === run.worker) {
        warmPythonWorker = null;
        warmPythonWorkerUrl = "";
      }
      if (warmWasmWorker === run.worker) {
        warmWasmWorker = null;
        warmWasmLanguageId = "";
      }
    } else if (run.worker && keepWasmRuntime) {
      warmWasmWorker = run.worker;
      warmWasmLanguageId = run.languageId;
    }
    if (finalKind) {
      send({ kind: finalKind, requestId: run.requestId, elapsedMs: Math.max(0, performance.now() - run.startedAt), ...extra });
    }
  }

  function isRunRequest(value) {
    if (!value || typeof value !== "object") return false;
    if (value.kind !== "run" || typeof value.requestId !== "string" || !value.requestId || value.requestId.length > 128) return false;
    if (!["python", "javascript", "typescript", "java", "sql", "php", "r", "ruby", "c", "cpp", "csharp", "swift", "kotlin", "go", "rust", "scala", "dart"].includes(value.languageId)) return false;
    if (typeof value.code !== "string" || typeof value.stdin !== "string") return false;
    const encoder = new TextEncoder();
    return encoder.encode(value.code).byteLength <= MAX_SOURCE_BYTES && encoder.encode(value.stdin).byteLength <= MAX_INPUT_BYTES;
  }

  function sendProtocolError(requestId, message) {
    send({ kind: "error", requestId: typeof requestId === "string" ? requestId.slice(0, 128) : "invalid", category: "protocol", message });
  }

  async function loadCodePlayPad() {
    if (!codePlayPadModulePromise) {
      const packageBase = new URL(`/assets/vendor/code-playpad/${CODE_PLAYPAD_VERSION}/`, window.location.href);
      const moduleUrl = new URL("dist/standalone.js", packageBase).href;
      codePlayPadModulePromise = import(moduleUrl).then((module) => {
        module.defineCodePlayPad();
        module.configureGo({
          indexURL: new URL(`/assets/vendor/go-toolchain/${GO_TOOLCHAIN_VERSION}/`, window.location.href).href,
        });
        return module;
      }).catch((error) => {
        codePlayPadModulePromise = null;
        throw error;
      });
    }
    return codePlayPadModulePromise;
  }

  function appendRuntimeOutput(runState, requestId, stream, value) {
    if (typeof value !== "string" || !value) return false;
    const result = appendOutput(runState, stream, value);
    if (result.text) send({ kind: "output", requestId, stream, text: result.text });
    return result.truncated;
  }

  function messageText(value) {
    if (typeof value === "string") return value;
    if (!Array.isArray(value)) return value == null ? "" : String(value);
    return value.map((item) => {
      if (typeof item === "string") return item;
      if (!item || typeof item !== "object") return String(item);
      const fields = [item.file, item.line, item.column].filter((part) => part !== undefined && part !== null && part !== "");
      const location = fields.length ? `${fields.join(":")}: ` : "";
      return `${location}${item.message || item.error || JSON.stringify(item)}`;
    }).join("\n");
  }

  async function runCodePlayPad(request, runState, runGeneration) {
    send({ kind: "runtime-loading", requestId: request.requestId });
    try {
      await loadCodePlayPad();
      if (activeRun !== runState || runGeneration !== generation) return;
      const pad = document.createElement("code-playpad");
      pad.language = request.languageId;
      pad.code = request.code;
      pad.stdin = request.stdin;
      document.body.append(pad);
      runState.runtimeElement = pad;
      const result = await pad.run();
      if (activeRun !== runState || runGeneration !== generation) return;
      if (!result) throw new Error("The browser runtime returned no result.");
      const outputTruncated = appendRuntimeOutput(runState, request.requestId, "stdout", result.stdout || "") ||
        appendRuntimeOutput(runState, request.requestId, "stderr", result.stderr || "");
      if (outputTruncated) {
        stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
      } else if (result.failed) {
        stopActive("error", {
          exitCode: 1,
          category: "runtime",
          message: String(result.stderr || result.hint || `${request.languageId} compilation or execution failed.`).slice(0, 8_000),
        });
      } else {
        stopActive("completed", { exitCode: 0 });
      }
    } catch (error) {
      if (activeRun !== runState || runGeneration !== generation) return;
      stopActive("error", {
        exitCode: 1,
        category: "runtime-load",
        message: error instanceof Error ? error.message.slice(0, 8_000) : "The browser WebAssembly runtime could not start.",
      });
    }
  }

  async function loadDartpad(runState) {
    if (warmDartpad) return warmDartpad;
    if (!dartpadPromise) {
      const packageBase = new URL(`/assets/vendor/dart-wasm/${DART_RUNTIME_VERSION}/`, window.location.href);
      dartpadPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL("dart-wasm.iife.js", packageBase).href;
        script.onload = () => {
          try {
            if (!globalThis.DartWasm?.createDartpad) throw new Error("The local Dart WebAssembly API did not load.");
            resolve(globalThis.DartWasm.createDartpad({
              baseUrl: packageBase.href,
              container: document.body,
              onConsole: ({ level, message }) => {
                const current = activeRun;
                if (!current || current.languageId !== "dart") return;
                if (appendRuntimeOutput(current, current.requestId, level === "error" ? "stderr" : "stdout", String(message))) {
                  stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
                }
              },
              onError: ({ message }) => {
                const current = activeRun;
                if (current?.languageId === "dart") {
                  current.runtimeError = String(message || "The Dart program failed.").slice(0, 8_000);
                  appendRuntimeOutput(current, current.requestId, "stderr", `${current.runtimeError}\n`);
                }
              },
            }));
          } catch (error) {
            reject(error);
          }
        };
        script.onerror = () => reject(new Error("The local Dart WebAssembly bundle could not be loaded."));
        document.head.append(script);
      }).then((pad) => {
        warmDartpad = pad;
        return pad;
      }).catch((error) => {
        dartpadPromise = null;
        throw error;
      });
    }
    runState.dartpadPromise = dartpadPromise;
    const pad = await dartpadPromise;
    if (activeRun !== runState) {
      await pad.dispose?.();
      if (warmDartpad === pad) warmDartpad = null;
      return null;
    }
    runState.dartpad = pad;
    return pad;
  }

  async function runDart(request, runState, runGeneration) {
    send({ kind: "runtime-loading", requestId: request.requestId });
    try {
      const pad = await loadDartpad(runState);
      if (!pad || activeRun !== runState || runGeneration !== generation) return;
      runState.dartpad = pad;
      const result = await pad.run(request.code);
      if (activeRun !== runState || runGeneration !== generation) return;
      if (result?.log?.trim() && !result.modules?.length) {
        appendRuntimeOutput(runState, request.requestId, "stderr", `${result.log.trim()}\n`);
        stopActive("error", { exitCode: 1, category: "syntax", message: result.log.trim().slice(0, 8_000) });
      } else if (runState.runtimeError) {
        stopActive("error", { exitCode: 1, category: "runtime", message: runState.runtimeError });
      } else {
        stopActive("completed", { exitCode: 0 });
      }
    } catch (error) {
      if (activeRun !== runState || runGeneration !== generation) return;
      stopActive("error", {
        exitCode: 1,
        category: "runtime-load",
        message: error instanceof Error ? error.message.slice(0, 8_000) : "The Dart WebAssembly runtime could not start.",
      });
    }
  }

  function attachWasmWorker(request, runState, runGeneration) {
    if (warmWasmWorker && warmWasmLanguageId !== request.languageId) {
      warmWasmWorker.terminate();
      warmWasmWorker = null;
      warmWasmLanguageId = "";
    }
    runState.worker = warmWasmWorker || new Worker("/code-lab/runner/workers/livecodes-wasm-worker.js", {
      name: `itclub-code-lab-${request.languageId}`,
    });
    runState.worker.onmessage = ({ data }) => {
      if (activeRun !== runState || runGeneration !== generation || !data || typeof data !== "object") return;
      if (data.kind === "output" && (data.stream === "stdout" || data.stream === "stderr") && typeof data.text === "string") {
        if (appendRuntimeOutput(runState, request.requestId, data.stream, data.text)) {
          stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
        }
      } else if (data.kind === "runtime-loading") {
        send({ kind: "runtime-loading", requestId: request.requestId });
      } else if (data.kind === "error") {
        stopActive("error", {
          exitCode: 1,
          category: data.category === "syntax" ? "syntax" : data.category === "runtime-load" ? "runtime-load" : "runtime",
          message: String(data.message || "The browser WebAssembly runtime failed.").slice(0, 8_000),
        });
      } else if (data.kind === "complete") {
        stopActive("completed", { exitCode: Number.isInteger(data.exitCode) ? data.exitCode : 0 });
      }
    };
    runState.worker.onerror = (event) => {
      event.preventDefault();
      if (activeRun === runState) {
        stopActive("error", { exitCode: 1, category: "runtime-load", message: event.message || "The local WebAssembly worker failed." });
      }
    };
    runState.worker.postMessage({
      kind: "run",
      requestId: request.requestId,
      languageId: request.languageId,
      code: request.code,
      stdin: request.stdin,
      swiftBaseUrl: new URL(`/assets/vendor/swift-wasm/${SWIFT_RUNTIME_VERSION}/`, window.location.href).href,
      kotlinBaseUrl: new URL(`/assets/vendor/kotlin-wasm/${KOTLIN_RUNTIME_VERSION}/`, window.location.href).href,
      scalaBaseUrl: new URL(`/assets/vendor/scala-wasm/${SCALA_RUNTIME_VERSION}/`, window.location.href).href,
    });
  }

  function loadPageRuntimeScript(url) {
    const cached = pageRuntimeScriptPromises.get(url);
    if (cached) return cached;
    const pending = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("The local WebAssembly runtime bundle could not be loaded."));
      document.head.append(script);
    });
    pageRuntimeScriptPromises.set(url, pending);
    pending.catch(() => pageRuntimeScriptPromises.delete(url));
    return pending;
  }

  function loadPageWasmRuntime(languageId) {
    const existing = languageId === "swift" ? warmSwiftRuntime : warmScalaRuntime;
    if (existing) return Promise.resolve(existing);
    const pending = (async () => {
      if (languageId === "swift") {
        const packageBase = new URL(`/assets/vendor/swift-wasm/${SWIFT_RUNTIME_VERSION}/`, window.location.href);
        await loadPageRuntimeScript(new URL("dist/swift-wasm.iife.js", packageBase).href);
        if (!globalThis.SwiftWasm?.createRuntime) throw new Error("The local Swift WebAssembly API did not load.");
        const runtime = await globalThis.SwiftWasm.createRuntime({
          baseUrl: new URL("toolchain/", packageBase).href,
          onProgress: () => {
            if (activeRun?.languageId === "swift") send({ kind: "runtime-loading", requestId: activeRun.requestId });
          },
        });
        await runtime.warmUp?.();
        warmSwiftRuntime = runtime;
        return runtime;
      }
      const packageBase = new URL(`/assets/vendor/scala-wasm/${SCALA_RUNTIME_VERSION}/dist/`, window.location.href);
      await loadPageRuntimeScript(new URL("scala-wasm.iife.js", packageBase).href);
      if (!globalThis.ScalaWasm?.createRuntime) throw new Error("The local Scala WebAssembly API did not load.");
      const runtime = await globalThis.ScalaWasm.createRuntime({
        baseUrl: packageBase.href,
        onProgress: () => {
          if (activeRun?.languageId === "scala") send({ kind: "runtime-loading", requestId: activeRun.requestId });
        },
      });
      await runtime.warmUp?.();
      warmScalaRuntime = runtime;
      return runtime;
    })();
    if (languageId === "swift") swiftRuntimePromise = pending;
    else scalaRuntimePromise = pending;
    pending.catch(() => {
      if (languageId === "swift" && swiftRuntimePromise === pending) swiftRuntimePromise = null;
      if (languageId === "scala" && scalaRuntimePromise === pending) scalaRuntimePromise = null;
    });
    return pending;
  }

  async function runPageWasm(request, runState, runGeneration) {
    send({ kind: "runtime-loading", requestId: request.requestId });
    try {
      const promise = request.languageId === "swift"
        ? warmSwiftRuntime ? Promise.resolve(warmSwiftRuntime) : (swiftRuntimePromise || loadPageWasmRuntime("swift"))
        : warmScalaRuntime ? Promise.resolve(warmScalaRuntime) : (scalaRuntimePromise || loadPageWasmRuntime("scala"));
      runState.pageRuntimePromise = promise;
      const runtime = await promise;
      if (activeRun !== runState || runGeneration !== generation) {
        runtime.destroy?.();
        return;
      }
      runState.pageRuntime = runtime;
      const result = await runtime.run(request.code, { input: request.stdin });
      if (activeRun !== runState || runGeneration !== generation) return;
      const stdout = typeof result?.stdout === "string" ? result.stdout : typeof result?.output === "string" ? result.output : "";
      const stderr = typeof result?.stderr === "string" ? result.stderr : typeof result?.error === "string" ? result.error : "";
      const outputTruncated = appendRuntimeOutput(runState, request.requestId, "stdout", stdout) ||
        appendRuntimeOutput(runState, request.requestId, "stderr", stderr);
      if (outputTruncated) {
        stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
        return;
      }
      const diagnostics = messageText(result?.diagnostics);
      const compileFailure = result?.exitCode === null;
      const failed = result?.ok === false || compileFailure ||
        (Number.isInteger(result?.exitCode) && result.exitCode !== 0);
      if (failed) {
        stopActive("error", {
          exitCode: Number.isInteger(result?.exitCode) ? result.exitCode : 1,
          category: compileFailure ? "syntax" : "runtime",
          message: String(diagnostics || stderr || "The program failed to compile or run.").slice(0, 8_000),
        });
      } else {
        stopActive("completed", { exitCode: Number.isInteger(result?.exitCode) ? result.exitCode : 0 });
      }
    } catch (error) {
      if (activeRun !== runState || runGeneration !== generation) return;
      stopActive("error", {
        exitCode: 1,
        category: "runtime-load",
        message: error instanceof Error ? error.message.slice(0, 8_000) : "The browser WebAssembly runtime could not start.",
      });
    }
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
    const runState = {
      requestId: request.requestId,
      languageId: request.languageId,
      startedAt,
      worker: null,
      workerPort: null,
      workerUrl: "",
      runtimeElement: null,
      pageRuntime: null,
      pageRuntimePromise: null,
      dartpad: null,
      dartpadPromise: null,
      runtimeError: "",
      watchdog: 0,
      outputCharacters: 0,
    };
    activeRun = runState;
    notify(`Starting ${request.languageId} in the local browser runtime.`);
    send({ kind: "started", requestId: request.requestId });
    const maxRunTimeMs = RUN_TIME_MS_BY_LANGUAGE[request.languageId] || DEFAULT_RUN_TIME_MS;
    runState.watchdog = window.setTimeout(() => {
      if (activeRun === runState) {
        stopActive("timeout", { exitCode: 124, message: `The browser watchdog stopped this run after ${Math.round(maxRunTimeMs / 1_000)} seconds.` });
      }
    }, maxRunTimeMs);

    if (CODE_PLAYPAD_LANGUAGES.includes(request.languageId)) {
      void runCodePlayPad(request, runState, runGeneration);
      return;
    }
    if (WASM_WORKER_LANGUAGES.includes(request.languageId)) {
      attachWasmWorker(request, runState, runGeneration);
      return;
    }
    if (PAGE_WASM_LANGUAGES.includes(request.languageId)) {
      void runPageWasm(request, runState, runGeneration);
      return;
    }
    if (request.languageId === "dart") {
      void runDart(request, runState, runGeneration);
      return;
    }

    try {
      if (request.languageId === "python" && warmPythonWorker) {
        runState.worker = warmPythonWorker;
        runState.workerUrl = warmPythonWorkerUrl;
      } else if (["sql", "php", "r", "ruby"].includes(request.languageId)) {
        runState.worker = new Worker("/code-lab/runner/workers/legacy-browser-worker.js", {
          name: `itclub-code-lab-${request.languageId}`,
        });
        runState.worker.onmessage = ({ data }) => {
          if (activeRun !== runState || runGeneration !== generation || !data || typeof data !== "object") return;
          if (data.kind === "output" && typeof data.text === "string") {
            const result = appendOutput(runState, data.text);
            if (result.text) send({ kind: "output", requestId: request.requestId, stream: "stdout", text: result.text });
            if (result.truncated) stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
          } else if (data.kind === "runtime-loading") {
            send({ kind: "runtime-loading", requestId: request.requestId });
          } else if (data.kind === "error") {
            stopActive("error", { exitCode: 1, category: "runtime", message: String(data.text || "Program failed.").slice(0, 8_000) });
          } else if (data.kind === "output-limit") {
            stopActive("output-limit", { exitCode: 125, message: "Output was stopped at the browser limit." });
          } else if (data.kind === "complete") {
            stopActive("completed", { exitCode: 0 });
          }
        };
        runState.worker.onerror = (event) => {
          event.preventDefault();
          if (activeRun === runState) {
            stopActive("error", {
              exitCode: 1,
              category: "runtime-load",
              message: event.message || "The local WebAssembly worker failed.",
            });
          }
        };
        runState.worker.postMessage({
          kind: "run",
          runId: request.requestId,
          language: request.languageId,
          code: request.code,
          stdin: request.stdin,
          sqljsBaseUrl: new URL("/assets/vendor/sqljs/", window.location.href).href,
          phpBaseUrl: new URL("/assets/vendor/php-cli-wasm/0.2.0/", window.location.href).href,
          webrBaseUrl: new URL("/assets/vendor/webr/0.6.1/dist/", window.location.href).href,
          rubyBaseUrl: new URL("/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/dist/", window.location.href).href,
          rubyWasiBaseUrl: new URL("/assets/vendor/ruby/wasm-wasi/2.11.1/", window.location.href).href,
          wasiShimBaseUrl: new URL("/assets/vendor/browser-wasi-shim/0.4.2/", window.location.href).href,
        });
        return;
      } else {
        runState.worker = new Worker(workerPath, { name: `itclub-code-lab-${request.languageId}` });
        if (request.languageId === "python") {
          warmPythonWorker = runState.worker;
          warmPythonWorkerUrl = "";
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
          notify("Loading the locally served browser runtime.");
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
