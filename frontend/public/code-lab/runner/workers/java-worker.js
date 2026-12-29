"use strict";

let started = false;
let activeRunId = null;

async function runJava(data, port) {
  const javaBaseUrl = data.javaBaseUrl;
  const teavmBaseUrl = new URL("teavm/", javaBaseUrl).href;
  const workerUrl = new URL("worker-java.js", javaBaseUrl).href;
  const javaWorker = new Worker(workerUrl, { name: `itclub-java-${data.requestId}` });

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (message) => {
      if (settled) return;
      settled = true;
      javaWorker.terminate();
      resolve(message);
    };

    javaWorker.onmessage = ({ data: message }) => {
      if (message?.type === "progress") {
        port.postMessage({ requestId: data.requestId, kind: "runtime-loading" });
        return;
      }
      if (message?.type === "init-error") {
        javaWorker.terminate();
        settled = true;
        reject(new Error(String(message.error || "Java runtime failed to initialize.")));
        return;
      }
      if (message?.type === "initialized") {
        port.postMessage({ requestId: data.requestId, kind: "runtime-ready" });
        javaWorker.postMessage({
          cmd: "run",
          source: data.code,
          input: data.stdin,
          mainClass: "Main",
          platform: "posix",
        });
        return;
      }
      if (message?.type === "result") finish(message);
    };
    javaWorker.onerror = (event) => {
      javaWorker.terminate();
      settled = true;
      reject(new Error(event.message || "The Java WebAssembly runtime failed."));
    };
    javaWorker.postMessage({
      cmd: "init",
      baseUrl: teavmBaseUrl,
      persistFiles: false,
      platform: "posix",
    });
  });
}

self.addEventListener("message", async ({ data, ports }) => {
  if (data?.kind !== "run" || ports.length !== 1 || started) return;
  const port = ports[0];
  port.start();
  const send = (message) => port.postMessage({ requestId: data.requestId, ...message });
  started = true;
  activeRunId = data.requestId;
  try {
    const result = await runJava(data, port);
    if (!result.ok) {
      const detail = String(result.stderr || result.error || "Java compilation or execution failed.");
      const diagnostic = Array.isArray(result.diagnostics) && result.diagnostics.length
        ? result.diagnostics.join("\n")
        : "";
      send({
        kind: "error",
        category: "runtime",
        message: [detail, diagnostic].filter(Boolean).join("\n").slice(0, 8000),
      });
      return;
    }
    if (result.stdout) {
      send({ kind: "output", stream: "stdout", text: result.stdout });
    }
    if (result.stderr) {
      send({ kind: "output", stream: "stderr", text: result.stderr });
    }
    send({ kind: "completed" });
  } catch (error) {
    send({
      kind: "error",
      category: "runtime-load",
      message: error instanceof Error ? error.message : String(error),
    });
  }
});
