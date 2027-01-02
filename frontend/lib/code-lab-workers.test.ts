import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

interface WorkerInput {
  kind: string;
  requestId: string;
  languageId?: string;
  code: string;
  stdin: string;
  pyodideBaseUrl?: string;
}

interface WorkerMessagePort {
  messages: Record<string, unknown>[];
  closed: boolean;
  start: () => void;
  postMessage: (message: Record<string, unknown>) => void;
  close: () => void;
}

type WorkerHandler = (event: { data: WorkerInput; ports: WorkerMessagePort[] }) => Promise<void> | void;

const workerDirectory = fileURLToPath(new URL("../public/code-lab/runner/workers/", import.meta.url));
const runnerPath = fileURLToPath(new URL("../public/code-lab/runner/runner.js", import.meta.url));

function makePort(): WorkerMessagePort {
  const port: WorkerMessagePort = {
    messages: [],
    closed: false,
    start() {},
    postMessage(message) { port.messages.push(message); },
    close() { port.closed = true; },
  };
  return port;
}

function loadWorker(
  fileName: string,
  dependencies: { importScripts?: ReturnType<typeof vi.fn>; loadPyodide?: ReturnType<typeof vi.fn> } = {},
) {
  const source = readFileSync(`${workerDirectory}${fileName}`, "utf8");
  let handler: WorkerHandler | undefined;
  const self = {
    addEventListener(type: string, callback: WorkerHandler) {
      if (type === "message") handler = callback;
    },
  };
  const importScripts = dependencies.importScripts ?? vi.fn();
  const loadPyodide = dependencies.loadPyodide ?? vi.fn();
  const initialize = new Function("self", "performance", "URL", "importScripts", "loadPyodide", source);
  initialize(self, performance, URL, importScripts, loadPyodide);

  return {
    importScripts,
    loadPyodide,
    async run(data: WorkerInput) {
      if (!handler) throw new Error("The Worker did not register a message handler.");
      const port = makePort();
      await handler({ data, ports: [port] });
      return port;
    },
  };
}

function pythonRequest(requestId: string, code: string, stdin: string): WorkerInput {
  return {
    kind: "run",
    requestId,
    languageId: "python",
    code,
    stdin,
    pyodideBaseUrl: "http://127.0.0.1:3000/pyodide/0.29.3/",
  };
}

describe("Code Lab browser workers", () => {
  it("uses fresh Python stdin queues and captures stdout and stderr separately", async () => {
    const queues: (string | null)[][] = [];
    const loadedUrls: string[] = [];
    const namespaces: Array<{ destroyCount: number; set: (name: string, value: string) => void; destroy: () => void }> = [];
    const runNamespaces: Array<(typeof namespaces)[number]> = [];
    let stdin = () => null as string | null;
    let writeStdout: (buffer: Uint8Array) => number = () => 0;
    let writeStderr: (buffer: Uint8Array) => number = () => 0;
    const pyodide = {
      globals: {
        get(name: string) {
          if (name !== "dict") throw new Error("Expected a fresh Python globals dictionary.");
          return () => {
            const namespace: (typeof namespaces)[number] = {
              destroyCount: 0,
              set() {},
              destroy() { namespace.destroyCount += 1; },
            };
            namespaces.push(namespace);
            return namespace;
          };
        },
      },
      setStdin: ({ stdin: nextStdin }: { stdin: () => string | null }) => {
        stdin = nextStdin;
        queues.push([]);
      },
      setStdout: ({ write }: { write: (buffer: Uint8Array) => number }) => { writeStdout = write; },
      setStderr: ({ write }: { write: (buffer: Uint8Array) => number }) => { writeStderr = write; },
      runPythonAsync: async (_code: string, options: { globals: (typeof namespaces)[number] }) => {
        runNamespaces.push(options.globals);
        queues.at(-1)?.push(stdin(), stdin(), stdin(), stdin());
        writeStdout(new TextEncoder().encode("python stdout\n"));
        writeStderr(new TextEncoder().encode("python stderr\n"));
      },
    };
    const loadPyodide = vi.fn(async (options: { indexURL: string; stdout: (text: string) => void; stderr: (text: string) => void }) => {
      loadedUrls.push(options.indexURL);
      return pyodide;
    });
    const worker = loadWorker("python-worker.js", { loadPyodide });

    const first = await worker.run(pythonRequest("python-1", "print(input())", "12\n\n42\n"));
    const second = await worker.run(pythonRequest("python-2", "print(input())", "7"));

    expect(worker.importScripts).toHaveBeenCalledTimes(1);
    expect(worker.importScripts).toHaveBeenCalledWith("http://127.0.0.1:3000/pyodide/0.29.3/pyodide.js");
    expect(loadedUrls).toEqual(["http://127.0.0.1:3000/pyodide/0.29.3/"]);
    expect(loadPyodide).toHaveBeenCalledTimes(1);
    expect(queues).toEqual([["12", "", "42", null], ["7", null, null, null]]);
    expect(runNamespaces).toHaveLength(2);
    expect(runNamespaces[0]).not.toBe(runNamespaces[1]);
    expect(namespaces.map(({ destroyCount }) => destroyCount)).toEqual([1, 1]);
    expect(first.messages).toContainEqual({ requestId: "python-1", kind: "output", stream: "stdout", text: "python stdout\n" });
    expect(first.messages).toContainEqual({ requestId: "python-1", kind: "output", stream: "stderr", text: "python stderr\n" });
    expect(first.messages.map(({ kind }) => kind)).toEqual(["runtime-loading", "output", "output", "completed"]);
    expect(second.messages.at(-1)).toMatchObject({ kind: "completed", requestId: "python-2" });
    expect(first.closed).toBe(true);
    expect(second.closed).toBe(true);
  });

  it("preserves Python tracebacks and reports local runtime load failures", async () => {
    const traceback = "Traceback (most recent call last):\n  File \"<exec>\", line 2, in <module>\nSyntaxError: invalid syntax";
    const pyodideError = loadWorker("python-worker.js", {
      loadPyodide: vi.fn(async () => ({
        globals: { get: () => () => ({ set() {}, destroy() {} }) },
        setStdin() {},
        setStdout() {},
        setStderr() {},
        runPythonAsync: async () => { throw new Error(traceback); },
      })),
    });
    const syntax = await pyodideError.run(pythonRequest("syntax", "print(1)\ninvalid", ""));

    expect(syntax.messages.at(-1)).toMatchObject({ kind: "error", category: "syntax", line: 2, message: traceback });
    expect(syntax.messages.at(-1)?.message).not.toContain("at onMessage");

    const emptyInput = loadWorker("python-worker.js", {
      loadPyodide: vi.fn(async () => ({
        globals: { get: () => () => ({ set() {}, destroy() {} }) },
        setStdin() {},
        setStdout() {},
        setStderr() {},
        runPythonAsync: async () => { throw new Error("EOFError: EOF when reading a line"); },
      })),
    });
    const needsInput = await emptyInput.run(pythonRequest("python-eof", "input()", ""));
    expect(needsInput.messages.at(-1)).toMatchObject({
      kind: "error",
      category: "input",
      message: "This program needs more input. Add one value per line in the input box and run again.",
    });

    const loadFailure = loadWorker("python-worker.js", {
      importScripts: vi.fn(() => { throw new Error("local runtime asset unavailable"); }),
    });
    const failed = await loadFailure.run(pythonRequest("load-failure", "print('hello')", ""));
    expect(failed.messages.at(-1)).toMatchObject({ kind: "error", category: "runtime-load" });
    expect(failed.messages.at(-1)?.message).toContain("local runtime asset unavailable");
  });

  it("supports line input, blank lines, stream mapping, and fresh JavaScript input", async () => {
    const worker = loadWorker("javascript-worker.js");
    const first = await worker.run({
      kind: "run",
      requestId: "javascript-1",
      languageId: "javascript",
      code: 'console.log(input("Number? "), input()); console.warn("warning");',
      stdin: "12\n\n",
    });
    const second = await worker.run({
      kind: "run",
      requestId: "javascript-2",
      languageId: "javascript",
      code: "console.log(input());",
      stdin: "42",
    });

    expect(first.messages).toContainEqual({ requestId: "javascript-1", kind: "output", stream: "stdout", text: "Number? " });
    expect(first.messages).toContainEqual({ requestId: "javascript-1", kind: "output", stream: "stdout", text: "12 \n" });
    expect(first.messages).toContainEqual({ requestId: "javascript-1", kind: "output", stream: "stderr", text: "warning\n" });
    expect(first.messages.at(-1)).toMatchObject({ kind: "completed", requestId: "javascript-1" });
    expect(second.messages).toContainEqual({ requestId: "javascript-2", kind: "output", stream: "stdout", text: "42\n" });

    const missingInputWorker = loadWorker("javascript-worker.js");
    const missingInput = await missingInputWorker.run({
      kind: "run",
      requestId: "javascript-eof",
      languageId: "javascript",
      code: "input();",
      stdin: "",
    });
    expect(missingInput.messages.at(-1)).toMatchObject({ kind: "error", category: "input" });
  });

  it("returns JavaScript syntax/runtime diagnostics and stops at the worker output limit", async () => {
    const syntaxWorker = loadWorker("javascript-worker.js");
    const syntax = await syntaxWorker.run({
      kind: "run",
      requestId: "javascript-syntax",
      languageId: "javascript",
      code: "console.log(1);\nconst = 2;",
      stdin: "",
    });
    expect(syntax.messages.at(-1)).toMatchObject({ kind: "error", category: "syntax" });

    const runtimeWorker = loadWorker("javascript-worker.js");
    const runtime = await runtimeWorker.run({
      kind: "run",
      requestId: "javascript-runtime",
      languageId: "javascript",
      code: 'throw new Error("runtime failure");',
      stdin: "",
    });
    expect(runtime.messages.at(-1)).toMatchObject({ kind: "error", category: "runtime" });
    expect(runtime.messages.at(-1)?.message).toContain("runtime failure");

    const outputWorker = loadWorker("javascript-worker.js");
    const output = await outputWorker.run({
      kind: "run",
      requestId: "javascript-output",
      languageId: "javascript",
      code: 'console.log("x".repeat(100_001));',
      stdin: "",
    });
    expect(output.messages).toContainEqual({ requestId: "javascript-output", kind: "output-limit" });
    expect(output.messages.find((message) => message.kind === "output")?.text).toHaveLength(100_000);
  });

  it("keeps worker cancellation, watchdog, and output termination in the runner", () => {
    const runner = readFileSync(runnerPath, "utf8");
    expect(runner).toContain("DEFAULT_RUN_TIME_MS = 20_000");
    expect(runner).toContain("if (run.worker && !keepPythonRuntime && !keepWasmRuntime)");
    expect(runner).toContain('runState.worker = new Worker(workerPath, { name: `itclub-code-lab-${request.languageId}` });');
    expect(runner).not.toContain('fetch(workerPath, { cache: "force-cache"');
    expect(runner).not.toContain("URL.createObjectURL(new Blob([workerSource]");
    expect(runner).toContain("RUN_TIME_MS_BY_LANGUAGE");
    expect(runner).toContain("warmWasmWorker = run.worker");
    expect(runner).toContain("run.worker.terminate()");
    expect(runner).toContain('stopActive("timeout"');
    expect(runner).toContain('stopActive("output-limit"');
    expect(runner).toContain('data.kind === "cancel"');
    expect(runner).toContain('event.data?.kind !== "init"');
    const workspace = readFileSync(fileURLToPath(new URL("../components/code-lab-workspace.tsx", import.meta.url)), "utf8");
    expect(workspace).toContain('kind: "init"');
  });
});
