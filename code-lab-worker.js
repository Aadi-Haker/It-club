"use strict";

const MAX_OUTPUT_CHARACTERS = 10_000_000;
const MAX_OUTPUT_MESSAGE_CHARACTERS = 16_384;
const STDIN_HEADER_BYTES = 16;
let started = false;

function send(runId, message) {
  self.postMessage({ runId, ...message });
}

function createOutputWriter(runId) {
  const state = { length: 0, limitSent: false };
  const write = (value) => {
    const text = String(value);
    const remaining = Math.max(0, MAX_OUTPUT_CHARACTERS - state.length);
    const bounded = text.slice(0, remaining);
    for (let offset = 0; offset < bounded.length; offset += MAX_OUTPUT_MESSAGE_CHARACTERS) {
      send(runId, { kind: "output", text: bounded.slice(offset, offset + MAX_OUTPUT_MESSAGE_CHARACTERS) });
    }
    state.length += bounded.length;
    if (bounded.length < text.length || state.length >= MAX_OUTPUT_CHARACTERS) {
      if (!state.limitSent) {
        state.limitSent = true;
        send(runId, { kind: "output-limit" });
      }
    }
    return text.length;
  };
  return { write, state };
}

function createTerminalInput(runId, buffer) {
  if (typeof SharedArrayBuffer === "undefined" || !(buffer instanceof SharedArrayBuffer)) {
    throw new Error("Interactive input requires a cross-origin-isolated browser page.");
  }
  const header = new Int32Array(buffer, 0, STDIN_HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT);
  const bytes = new Uint8Array(buffer, STDIN_HEADER_BYTES);
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = new Uint8Array(0);
  let offset = 0;
  let ended = false;

  return (target) => {
    while (offset >= pending.length) {
      if (ended) return 0;
      send(runId, { kind: "stdin-wait" });
      while (Atomics.load(header, 0) === 0) Atomics.wait(header, 0, 0, 100);
      const state = Atomics.load(header, 0);
      const length = Atomics.load(header, 1);
      if (state === 2) {
        ended = true;
        Atomics.store(header, 1, 0);
        Atomics.store(header, 0, 0);
        Atomics.notify(header, 0);
        return 0;
      }
      const line = decoder.decode(new Uint8Array(bytes.subarray(0, length)));
      Atomics.store(header, 1, 0);
      Atomics.store(header, 0, 0);
      Atomics.notify(header, 0);
      pending = encoder.encode(`${line}\n`);
      offset = 0;
    }
    const count = Math.min(target.length, pending.length - offset);
    target.set(pending.subarray(offset, offset + count));
    offset += count;
    return count;
  };
}

async function runPython(data) {
  const { write, state } = createOutputWriter(data.runId);
  importScripts(new URL("pyodide.js", data.pyodideBaseUrl).href);
  const pyodide = await loadPyodide({ indexURL: data.pyodideBaseUrl });
  send(data.runId, { kind: "runtime-ready" });
  let terminalReader = null;
  const read = (buffer) => {
    terminalReader ||= createTerminalInput(data.runId, data.stdinBuffer);
    return terminalReader(buffer);
  };
  const flush = () => undefined;
  pyodide.globals.set("__itclub_write_stdout", write);
  pyodide.globals.set("__itclub_write_stderr", write);
  pyodide.globals.set("__itclub_flush_stdout", flush);
  pyodide.globals.set("__itclub_flush_stderr", flush);
  pyodide.runPython("import sys\nclass _ITClubTextStream:\n def __init__(self, write, flush): self._write, self._flush = write, flush\n def write(self, text): return self._write(text)\n def flush(self): self._flush()\n def isatty(self): return True\n @property\n def encoding(self): return 'utf-8'\nsys.stdout = _ITClubTextStream(__itclub_write_stdout, __itclub_flush_stdout)\nsys.stderr = _ITClubTextStream(__itclub_write_stderr, __itclub_flush_stderr)");
  pyodide.setStdin({ read, isatty: true });
  await pyodide.runPythonAsync(data.code);
  if (state.length < MAX_OUTPUT_CHARACTERS) send(data.runId, { kind: "complete" });
}

function runJavaScript(data) {
  const { write, state } = createOutputWriter(data.runId);
  let terminalReader = null;
  const readLine = () => {
    terminalReader ||= createTerminalInput(data.runId, data.stdinBuffer);
    const buffer = new Uint8Array(16_384);
    let length = 0;
    let count;
    while ((count = terminalReader(buffer)) > 0) {
      for (let index = 0; index < count; index += 1) {
        if (buffer[index] === 10) return new TextDecoder().decode(buffer.subarray(0, length));
        if (length < buffer.length) buffer[length++] = buffer[index];
      }
    }
    if (!length) return null;
    return new TextDecoder().decode(buffer.subarray(0, length));
  };
  const format = (value) => {
    if (typeof value === "string") return value;
    try { return JSON.stringify(value); } catch { return String(value); }
  };
  const log = (...values) => write(values.map(format).join(" "));
  const safeConsole = { log, info: log, warn: log, error: log };
  const input = () => {
    const line = readLine();
    if (line === null) throw new Error("End of terminal input.");
    return line;
  };
  try {
    const execute = new Function("console", "input", "readLine", `${data.code}\n//# sourceURL=itclub-user-snippet.js`);
    const result = execute(safeConsole, input, input);
    if (result && typeof result.then === "function") {
      return result.then(() => {
        if (state.length < MAX_OUTPUT_CHARACTERS) send(data.runId, { kind: "complete" });
      });
    }
    if (state.length < MAX_OUTPUT_CHARACTERS) send(data.runId, { kind: "complete" });
  } catch (error) {
    const stack = String(error?.stack || error).replace(/itclub-user-snippet\.js:(\d+):(\d+)/g, (_, line, column) => `itclub-user-snippet.js:${Math.max(1, Number(line) - 2)}:${column}`);
    const match = stack.match(/itclub-user-snippet\.js:(\d+):(\d+)/);
    send(data.runId, { kind: "error", text: stack, line: match ? Number(match[1]) : undefined });
  }
}

async function runTypeScript(data) {
  importScripts(new URL("typescript.js", data.typescriptBaseUrl).href);
  const compiler = self.ts;
  if (!compiler || typeof compiler.transpileModule !== "function") {
    throw new Error("The local TypeScript transpiler did not load correctly.");
  }

  const sourceFile = compiler.createSourceFile("snippet.ts", data.code, compiler.ScriptTarget.Latest, true);
  if (sourceFile.externalModuleIndicator) {
    const position = sourceFile.externalModuleIndicator.pos;
    const line = sourceFile.getLineAndCharacterOfPosition(position).line + 1;
    send(data.runId, {
      kind: "error",
      category: "transpile",
      line,
      text: `TypeScript transpilation error on line ${line}: imports and exports are not supported in this single-file runner.`,
    });
    return;
  }

  const result = compiler.transpileModule(data.code, {
    fileName: "snippet.ts",
    reportDiagnostics: true,
    compilerOptions: {
      module: compiler.ModuleKind.None,
      target: compiler.ScriptTarget.ES2020,
    },
  });
  const diagnostic = (result.diagnostics || []).find((item) => item.category === compiler.DiagnosticCategory.Error);
  if (diagnostic) {
    const line = diagnostic.file && Number.isInteger(diagnostic.start)
      ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1
      : undefined;
    const message = compiler.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    send(data.runId, {
      kind: "error",
      category: "transpile",
      ...(line ? { line } : {}),
      text: `TypeScript transpilation error${line ? ` on line ${line}` : ""}: ${message}`,
    });
    return;
  }

  await runJavaScript({ ...data, code: result.outputText });
}

async function runSql(data) {
  const { write, state } = createOutputWriter(data.runId);
  importScripts(new URL("sql-wasm.js", data.sqljsBaseUrl).href);
  const SQL = await initSqlJs({ locateFile: (file) => new URL(file, data.sqljsBaseUrl).href });
  const database = new SQL.Database();
  try {
    const results = database.exec(data.code);
    if (!results.length) write("Query executed successfully (no result set).\n");
    for (const result of results) {
      if (write(`${result.columns.join("\t")}\n`) >= MAX_OUTPUT_CHARACTERS) break;
      for (const row of result.values) {
        if (state.length >= MAX_OUTPUT_CHARACTERS) break;
        write(`${row.map((value) => value === null ? "NULL" : String(value)).join("\t")}\n`);
      }
    }
  } finally {
    database.close();
  }
  if (state.length < MAX_OUTPUT_CHARACTERS) send(data.runId, { kind: "complete" });
}

self.onmessage = async ({ data }) => {
  if (data?.kind !== "run" || started) return;
  started = true;
  try {
    if (data.language === "python") await runPython(data);
    else if (data.language === "javascript") await runJavaScript(data);
    else if (data.language === "typescript") await runTypeScript(data);
    else if (data.language === "sql") await runSql(data);
    else throw new Error("This local worker does not support the selected language.");
  } catch (error) {
    send(data.runId, { kind: "error", text: String(error) });
  }
};