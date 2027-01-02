import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";

const legacyScript = readFileSync(fileURLToPath(new URL("../../code-lab-legacy.js", import.meta.url)), "utf8");
const localWorkerScript = readFileSync(fileURLToPath(new URL("../../code-lab-worker.js", import.meta.url)), "utf8");
const legacyPage = readFileSync(fileURLToPath(new URL("../../programs.html", import.meta.url)), "utf8");
const editorStyles = readFileSync(fileURLToPath(new URL("../../styles.css", import.meta.url)), "utf8");
const executionErrorFormatter = [
  legacyScript.match(/function serializeExecutionError\(error, seen = new WeakSet\(\)\) \{[\s\S]*?\n  \}/)?.[0],
  legacyScript.match(/function formatExecutionError\(error, runnerLanguage\) \{[\s\S]*?\n  \}/)?.[0],
].filter(Boolean).join("\n");

function makeInputBuffer(line: string, eof = false) {
  const buffer = new SharedArrayBuffer(16 + 1_000_000);
  const bytes = new TextEncoder().encode(line);
  new Uint8Array(buffer, 16, bytes.byteLength).set(bytes);
  const header = new Int32Array(buffer, 0, 4);
  Atomics.store(header, 1, bytes.byteLength);
  Atomics.store(header, 0, eof ? 2 : 1);
  return buffer;
}

function createWorker(options: {
  onPythonRun?: (context: {
    stdin: { read: (buffer: Uint8Array) => number; isatty: boolean } | undefined;
    globals: Map<string, (text?: string) => number | void>;
  }) => void | Promise<void>;
  sqlResults?: Array<{ columns: string[]; values: unknown[][] }>;
} = {}) {
  const messages: Array<{ kind: string; text?: string; runId?: number; line?: number }> = [];
  let stdin: { read: (buffer: Uint8Array) => number; isatty: boolean } | undefined;
  const globals = new Map<string, (text?: string) => number | void>();
  const pyodide = {
    setStdin: vi.fn((value: typeof stdin) => { stdin = value; }),
    globals: { set: vi.fn((name: string, value: (text?: string) => number | void) => globals.set(name, value)) },
    runPython: vi.fn(),
    runPythonAsync: vi.fn(async () => options.onPythonRun?.({ stdin, globals })),
  };
  const database = { create_function: vi.fn(), exec: vi.fn(() => options.sqlResults || []), close: vi.fn() };
  const sqlRuntime = { Database: vi.fn(function () { return database; }) };
  const self = {
    postMessage: (message: { kind: string; text?: string; runId?: number; line?: number }) => messages.push(message),
  };
  const importScripts = vi.fn();
  const loadPyodide = vi.fn(async () => pyodide);
  const initSqlJs = vi.fn(async () => sqlRuntime);
  new Function("self", "importScripts", "loadPyodide", "initSqlJs", localWorkerScript)(self, importScripts, loadPyodide, initSqlJs);
  return {
    self: self as typeof self & { onmessage: (event: { data: Record<string, unknown> }) => Promise<void> },
    messages,
    pyodide,
    database,
    importScripts,
    loadPyodide,
  };
}

describe("legacy Code Lab browser worker", () => {
  it("executes user snippets in a dedicated Worker, not on the page", () => {
    expect(legacyScript).toMatch(/new URL\("\/code-lab-worker\.js\?v=worker-\d+"/);
    expect(legacyScript).toContain("new Worker(workerUrl");
    expect(legacyScript).toContain("worker?.terminate()");
    expect(legacyScript).not.toContain("allow-same-origin");
    expect(legacyScript).not.toContain("frame.src = `/code-runner.html");
    expect(localWorkerScript).toContain('new Function("console", "input", "readLine"');
    expect(localWorkerScript).toContain("pyodide.runPythonAsync(data.code)");
    expect(localWorkerScript).toContain("transpileModule");
  });

  it("routes typed Python stdin through setStdin, flushes prompts, and resets per run", async () => {
    const observed: string[] = [];
    const worker = createWorker({
      onPythonRun: ({ stdin, globals }) => {
        globals.get("__itclub_write_stdout")?.("Enter value: ");
        const buffer = new Uint8Array(64);
        const count = stdin?.read(buffer) || 0;
        observed.push(new TextDecoder().decode(buffer.subarray(0, count)));
      },
    });
    await worker.self.onmessage({ data: {
      kind: "run", runId: 1, language: "python", code: "value = input()", stdinBuffer: makeInputBuffer("12.5"),
      pyodideBaseUrl: "http://127.0.0.1:18001/assets/vendor/pyodide/",
    } });
    expect(worker.pyodide.setStdin).toHaveBeenCalledWith(expect.objectContaining({ isatty: true, read: expect.any(Function) }));
    expect(observed).toEqual(["12.5\n"]);
    expect(worker.messages.some(({ kind }) => kind === "stdin-wait")).toBe(true);
    expect(worker.messages.at(-1)?.kind).toBe("complete");
    expect(worker.loadPyodide).toHaveBeenCalledWith({ indexURL: "http://127.0.0.1:18001/assets/vendor/pyodide/" });
  });

  it("preserves blank stdin lines and treats Ctrl+D as EOF", async () => {
    const observed: string[] = [];
    const readOnce = async (buffer: SharedArrayBuffer, runId: number) => {
      const worker = createWorker({ onPythonRun: ({ stdin }) => {
        const bytes = new Uint8Array(16);
        const count = stdin?.read(bytes) ?? -1;
        observed.push(count < 0 ? "invalid" : new TextDecoder().decode(bytes.subarray(0, count)));
      } });
      await worker.self.onmessage({ data: {
        kind: "run", runId, language: "python", code: "pass", stdinBuffer: buffer,
        pyodideBaseUrl: "http://127.0.0.1:18001/assets/vendor/pyodide/",
      } });
    };
    await readOnce(makeInputBuffer(""), 1);
    await readOnce(makeInputBuffer("", true), 2);
    expect(observed).toEqual(["\n", ""]);
  });

  it("routes JavaScript input and output through the worker terminal protocol", async () => {
    const worker = createWorker();
    await worker.self.onmessage({ data: {
      kind: "run", runId: 3, language: "javascript", code: 'const value = Number(input()); console.log(value * 2);',
      stdinBuffer: makeInputBuffer("21"),
    } });
    expect(worker.messages.some(({ kind }) => kind === "stdin-wait")).toBe(true);
    expect(worker.messages.find(({ kind }) => kind === "output")?.text).toBe("42");
    expect(worker.messages.at(-1)?.kind).toBe("complete");
  });

  it("transpiles and executes TypeScript with the pinned local compiler", async () => {
    const globalWithTypeScript = globalThis as typeof globalThis & { ts?: typeof ts };
    const previousTypeScript = globalWithTypeScript.ts;
    globalWithTypeScript.ts = ts;
    try {
      const worker = createWorker();
      await worker.self.onmessage({ data: {
        kind: "run", runId: 7, language: "typescript", code: 'const message: string = "Hello from TypeScript"; console.log(message);',
        typescriptBaseUrl: "http://127.0.0.1:18001/assets/vendor/typescript/5.9.3/",
      } });
      expect(worker.importScripts).toHaveBeenCalledWith("http://127.0.0.1:18001/assets/vendor/typescript/5.9.3/typescript.js");
      expect(worker.messages.find(({ kind }) => kind === "output")?.text).toBe("Hello from TypeScript");
      expect(worker.messages.at(-1)?.kind).toBe("complete");
    } finally {
      if (previousTypeScript) globalWithTypeScript.ts = previousTypeScript;
      else delete globalWithTypeScript.ts;
    }
  });

  it("executes SQL in a fresh in-memory SQLite database and bounds output chunks", async () => {
    const worker = createWorker({ sqlResults: [{ columns: ["name"], values: [["Ada"], ["Grace"]] }] });
    await worker.self.onmessage({ data: {
      kind: "run", runId: 4, language: "sql", code: "CREATE TABLE students(name TEXT); SELECT name FROM students;",
      sqljsBaseUrl: "http://127.0.0.1:18001/assets/vendor/sqljs/",
    } });
    expect(worker.importScripts).toHaveBeenCalledWith("http://127.0.0.1:18001/assets/vendor/sqljs/sql-wasm.js");
    expect(worker.database.create_function).toHaveBeenCalledWith("input", expect.any(Function));
    expect(worker.database.exec).toHaveBeenCalledWith("CREATE TABLE students(name TEXT); SELECT name FROM students;");
    expect(worker.database.close).toHaveBeenCalledOnce();
    expect(worker.messages.filter(({ kind }) => kind === "output").map(({ text }) => text).join("")).toContain("Grace");

    const large = createWorker({ onPythonRun: ({ globals }) => { globals.get("__itclub_write_stdout")?.("x".repeat(40_000)); } });
    await large.self.onmessage({ data: {
      kind: "run", runId: 5, language: "python", code: "pass", stdinBuffer: makeInputBuffer(""),
      pyodideBaseUrl: "http://127.0.0.1:18001/assets/vendor/pyodide/",
    } });
    const chunks = large.messages.filter(({ kind }) => kind === "output").map(({ text }) => text || "");
    expect(chunks.length).toBeGreaterThan(1);
    expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThanOrEqual(16_384);
    expect(chunks.join("")).toBe("x".repeat(40_000));
  });

  it("preserves Python tracebacks and user-facing EOF guidance", async () => {
    const traceback = "Traceback (most recent call last):\n  File \"<exec>\", line 2\nValueError: invalid value";
    const worker = createWorker({ onPythonRun: () => { throw new Error(traceback); } });
    await worker.self.onmessage({ data: {
      kind: "run", runId: 6, language: "python", code: "raise ValueError()", stdinBuffer: makeInputBuffer(""),
      pyodideBaseUrl: "http://127.0.0.1:18001/assets/vendor/pyodide/",
    } });
    expect(worker.messages.at(-1)?.kind).toBe("error");
    expect(worker.messages.at(-1)?.text).toContain(traceback);
    const formatter = new Function(`${executionErrorFormatter}; return formatExecutionError;`)() as (error: unknown, language: string) => string;
    expect(formatter("PythonError: EOFError: EOF when reading a line", "python")).toContain("Input ended in the terminal");
    expect(formatter("ValueError: invalid value", "python")).toBe("ValueError: invalid value");
  });

  it("keeps browser and container runtimes separate and removes the separate input field", () => {
    expect(legacyScript).toContain('const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"])');
    expect(legacyScript).toContain('const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"])');
    expect(legacyScript).toContain('const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"])');
    expect(legacyScript).toContain("verifiedContainerLanguages.has(language)");
    expect(legacyScript).toContain("TYPESCRIPT_BASE_URL");
    expect(legacyScript).toContain("typescriptBaseUrl");
    expect(legacyScript).toContain('runtimeBadge.textContent = usesDocker ? `Docker Local · ${ready ? "Ready" : "Unavailable"}` : "Browser Local · Ready";');
    expect(localWorkerScript).toContain('new PhpCliWeb({ version: "8.4"');
    expect(localWorkerScript).toContain('new URL("webr.js", data.webrBaseUrl)');
    expect(localWorkerScript).toContain('new URL("ruby+stdlib.wasm", data.rubyBaseUrl)');
    expect(legacyScript).toContain('editorTab.textContent = "Editor"');
    expect(legacyScript).toContain('outputTab.textContent = "Output"');
    expect(legacyScript).toContain('switchCodeLabTab("output")');
    expect(legacyScript).not.toContain("stdinPanel");
    expect(legacyScript).not.toContain("Program input");
    expect(legacyScript).toContain('if (currentRun) cancelCurrentRun("Run stopped because output was cleared.", "CANCELLED");');
    expect(legacyPage).toContain("No code or input is sent to a remote compiler.");
    expect(legacyPage).not.toContain("Program input");
    expect(localWorkerScript).not.toMatch(/https?:\/\/(?!127\.0\.0\.1|localhost)/);
    expect(editorStyles).toContain(".code-lab-tabs");
  });

  it("defers optional C, Java, and Docker checks until a matching language is selected", () => {
    const pageInitialization = legacyScript.split("const initialLanguage = languageFromUrl();")[1] || "";
    const selection = legacyScript.split("function selectLanguage(nextLanguage) {")[1].split("function showWorkspace", 1)[0];

    expect(legacyScript).not.toContain('  void refreshContainerLanguageStatus();\n  void checkCCompilerRuntime();\n  void checkJavaCompilerRuntime();');
    expect(pageInitialization).not.toContain("checkCCompilerRuntime");
    expect(pageInitialization).not.toContain("checkJavaCompilerRuntime");
    expect(pageInitialization).not.toContain("refreshContainerLanguageStatus");
    expect(selection).toContain('if (containerLanguages.has(language) && language !== "C") void refreshContainerLanguageStatus();');
    expect(selection).toContain('if (language === "C") void checkCCompilerRuntime();');
    expect(selection).toContain('if (language === "Java") void checkJavaCompilerRuntime();');
    expect(legacyScript).toContain('document.body.classList.contains("code-lab-workspace-mode") && containerLanguages.has(language)');
  });
});