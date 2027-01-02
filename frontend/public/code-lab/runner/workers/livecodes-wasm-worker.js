"use strict";

let loadedLanguage = "";
let runtimePromise = null;
let busy = false;

function send(requestId, message) {
  self.postMessage({ requestId, ...message });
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

async function loadRuntime(languageId, data) {
  if (loadedLanguage && loadedLanguage !== languageId) {
    throw new Error("This WebAssembly worker is already assigned to another language.");
  }
  loadedLanguage = languageId;
  if (runtimePromise) return runtimePromise;

  runtimePromise = (async () => {
    if (languageId === "kotlin") {
      const packageBase = new URL(data.kotlinBaseUrl);
      importScripts(new URL("dist/kotlin-wasm.global.js", packageBase).href);
      if (!self.kotlinWasm?.createCompiler) throw new Error("The local Kotlin WebAssembly API did not load.");
      return self.kotlinWasm.createCompiler({ baseUrl: new URL("assets/", packageBase).href });
    }
    throw new Error(`No browser WebAssembly runtime is configured for ${languageId}.`);
  })();

  try {
    return await runtimePromise;
  } catch (error) {
    runtimePromise = null;
    loadedLanguage = "";
    throw error;
  }
}

async function run(data) {
  if (busy || data?.kind !== "run" || typeof data.requestId !== "string") return;
  busy = true;
  const requestId = data.requestId;
  send(requestId, { kind: "runtime-loading" });

  try {
    const runtime = await loadRuntime(data.languageId, data);
    let result;
    if (data.languageId === "swift") {
      result = await runtime.run(data.code, { input: data.stdin });
    } else if (data.languageId === "kotlin") {
      result = await runtime.run(data.code, data.stdin);
    } else {
      result = await runtime.run(data.code, { input: data.stdin });
    }

    const stdout = typeof result?.stdout === "string" ? result.stdout : typeof result?.output === "string" ? result.output : "";
    const stderr = typeof result?.stderr === "string" ? result.stderr : typeof result?.error === "string" ? result.error : "";
    if (stdout) send(requestId, { kind: "output", stream: "stdout", text: stdout });
    if (stderr) send(requestId, { kind: "output", stream: "stderr", text: stderr });

    const diagnostics = messageText(result?.errors?.length ? result.errors : result?.diagnostics);
    const failed = result?.ok === false || (Number.isInteger(result?.exitCode) && result.exitCode !== 0) ||
      result?.exitCode === null || Boolean(diagnostics);
    if (failed) {
      const compileFailure = result?.exitCode === null;
      const message = diagnostics || stderr || (compileFailure ? "The program did not compile." : "The program failed while running.");
      send(requestId, {
        kind: "error",
        category: compileFailure ? "syntax" : "runtime",
        message: message.slice(0, 8_000),
      });
    } else {
      send(requestId, { kind: "complete", exitCode: Number.isInteger(result?.exitCode) ? result.exitCode : 0 });
    }
  } catch (error) {
    send(requestId, {
      kind: "error",
      category: "runtime-load",
      message: error instanceof Error ? error.message.slice(0, 8_000) : String(error).slice(0, 8_000),
    });
  } finally {
    busy = false;
  }
}

self.addEventListener("message", ({ data }) => {
  void run(data);
});
