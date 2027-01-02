"use strict";

const MAX_OUTPUT_CHARACTERS = 10_000_000;
const MAX_OUTPUT_MESSAGE_CHARACTERS = 16_384;
const STDIN_HEADER_BYTES = 16;
let started = false;
let activeRunId = null;
let activeStdinHandler = null;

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

function createTerminalInput(runId, buffer, initialInput) {
  if (typeof initialInput === "string") {
    const bytes = new TextEncoder().encode(initialInput);
    let offset = 0;
    return (target) => {
      const count = Math.min(target.length, bytes.length - offset);
      if (count > 0) target.set(bytes.subarray(offset, offset + count));
      offset += count;
      return count;
    };
  }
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

async function runJava(data) {
  const { write, state } = createOutputWriter(data.runId);
  const workerUrl = new URL("worker-java.js", data.javaBaseUrl).href;
  const javaWorker = new Worker(workerUrl, { name: `itclub-java-${data.runId}` });
  try {
    await new Promise((resolve, reject) => {
      let initialized = false;
      javaWorker.onmessage = ({ data: message }) => {
        if (message?.type === "progress") {
          send(data.runId, { kind: "runtime-loading" });
          return;
        }
        if (message?.type === "init-error") {
          reject(new Error(String(message.error || "Java runtime failed to initialize.")));
          return;
        }
        if (message?.type === "initialized" && !initialized) {
          initialized = true;
          resolve();
        }
      };
      javaWorker.onerror = (event) => reject(new Error(event.message || "The Java WebAssembly runtime failed."));
      javaWorker.postMessage({
        cmd: "init",
        baseUrl: data.javaTeavmBaseUrl,
        persistFiles: false,
        platform: "posix",
      });
    });
    send(data.runId, { kind: "runtime-ready" });
    const result = await new Promise((resolve, reject) => {
      javaWorker.onmessage = ({ data: message }) => {
        if (message?.type === "progress") return;
        if (message?.type === "result") resolve(message);
        else if (message?.type === "init-error") reject(new Error(String(message.error || "Java execution failed.")));
      };
      javaWorker.onerror = (event) => reject(new Error(event.message || "The Java WebAssembly runtime failed."));
      javaWorker.postMessage({
        cmd: "run",
        source: data.code,
        input: "",
        mainClass: "Main",
        platform: "posix",
      });
    });
    if (!result.ok) {
      const detail = String(result.stderr || result.error || "Java compilation or execution failed.");
      const diagnostic = Array.isArray(result.diagnostics) && result.diagnostics.length
        ? result.diagnostics.join("\n")
        : "";
      send(data.runId, { kind: "error", text: [detail, diagnostic].filter(Boolean).join("\n") });
      return;
    }
    if (result.stdout) write(result.stdout);
    if (result.stderr) write(result.stderr);
    if (state.length < MAX_OUTPUT_CHARACTERS) send(data.runId, { kind: "complete" });
  } finally {
    javaWorker.terminate();
  }
}

async function runPython(data) {
  const { write, state } = createOutputWriter(data.runId);
  importScripts(new URL("pyodide.js", data.pyodideBaseUrl).href);
  const pyodide = await loadPyodide({ indexURL: data.pyodideBaseUrl });
  send(data.runId, { kind: "runtime-ready" });
  let terminalReader = null;
  const read = (buffer) => {
    terminalReader ||= createTerminalInput(data.runId, data.stdinBuffer, data.stdin);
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
    terminalReader ||= createTerminalInput(data.runId, data.stdinBuffer, data.stdin);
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
  const ts = globalThis.ts;
  if (!ts) throw new Error("The local TypeScript compiler did not load.");
  const sourceFile = ts.createSourceFile("snippet.ts", data.code, ts.ScriptTarget.Latest, true);
  if (ts.isExternalModule(sourceFile)) {
    send(data.runId, { kind: "error", text: "TypeScript module imports and exports are unavailable in this local runner." });
    return;
  }
  const result = ts.transpileModule(data.code, {
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.None,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const diagnostics = (result.diagnostics || []).filter((item) => item.category === ts.DiagnosticCategory.Error);
  if (diagnostics.length) {
    const first = diagnostics[0];
    const firstLine = first.file && Number.isInteger(first.start)
      ? first.file.getLineAndCharacterOfPosition(first.start).line + 1
      : undefined;
    const details = diagnostics.map((item) => {
      const location = item.file && Number.isInteger(item.start)
        ? `line ${item.file.getLineAndCharacterOfPosition(item.start).line + 1}: `
        : "";
      return `${location}${ts.flattenDiagnosticMessageText(item.messageText, "\n")}`;
    }).join("\n");
    send(data.runId, { kind: "error", text: `TypeScript transpilation failed:\n${details}`, line: firstLine });
    return;
  }
  await runJavaScript({ ...data, code: result.outputText });
}

async function runRuby(data) {
  const { write, state } = createOutputWriter(data.runId);
  const [rubyModule, wasiShim, response] = await Promise.all([
    import(new URL("dist/esm/index.js", data.rubyWasiBaseUrl).href),
    import(new URL("dist/index.js", data.wasiShimBaseUrl).href),
    fetch(new URL("ruby+stdlib.wasm", data.rubyBaseUrl)),
  ]);
  if (!response.ok) throw new Error("The local Ruby WebAssembly runtime could not be loaded.");
  const compiledModule = await WebAssembly.compile(await response.arrayBuffer());
  const { WASI, OpenFile, File, PreopenDirectory, ConsoleStdout } = wasiShim;
  let terminalReader = null;
  const stdin = new OpenFile(new File([]));
  stdin.fd_read = (size) => {
    terminalReader ||= createTerminalInput(data.runId, data.stdinBuffer, data.stdin);
    const buffer = new Uint8Array(size);
    const count = terminalReader(buffer);
    return { ret: 0, data: buffer.subarray(0, count) };
  };
  const decoder = new TextDecoder();
  const writeBytes = (buffer) => write(decoder.decode(buffer, { stream: true }));
  const stdout = new ConsoleStdout(writeBytes);
  const stderr = new ConsoleStdout(writeBytes);
  const wasi = new WASI([], [], [stdin, stdout, stderr, new PreopenDirectory("/", new Map())]);
  const { vm } = await rubyModule.RubyVM.instantiateModule({ module: compiledModule, wasip1: wasi });
  send(data.runId, { kind: "runtime-ready" });
  vm.eval(data.code);
  if (state.length < MAX_OUTPUT_CHARACTERS) send(data.runId, { kind: "complete" });
}

async function runPhp(data) {
  const { write, state } = createOutputWriter(data.runId);
  const { PhpCliWeb } = await import(new URL("PhpCliWeb.mjs", data.phpBaseUrl).href);
  const code = data.code.replace(/^\s*<\?php\b/i, "").replace(/\?>\s*$/, "");
  let terminalReader = null;
  let php;
  const readStdinByte = () => {
    php?.flush();
    terminalReader ||= createTerminalInput(data.runId, data.stdinBuffer, data.stdin);
    const buffer = new Uint8Array(1);
    return terminalReader(buffer) ? buffer[0] : null;
  };
  php = new PhpCliWeb({ version: "8.4", code, stdin: readStdinByte });
  const outputText = (event) => {
    const value = Array.isArray(event.detail) ? event.detail.join("") : event.detail;
    if (value) write(value);
  };
  php.addEventListener("output", outputText);
  php.addEventListener("error", outputText);
  try {
    await php.binary;
    send(data.runId, { kind: "runtime-ready" });
    const exitCode = await php.run();
    if (exitCode !== 0) throw new Error(`PHP exited with code ${exitCode}.`);
    if (state.length < MAX_OUTPUT_CHARACTERS) send(data.runId, { kind: "complete" });
  } finally {
    activeStdinHandler = null;
  }
}

async function runR(data) {
  globalThis.__dirname = new URL(".", data.webrBaseUrl).pathname;
  const { Console } = await import(new URL("webr.js", data.webrBaseUrl).href);
  const { write } = createOutputWriter(data.runId);
  const sourcePath = `/home/web_user/itclub-code-${data.runId}.R`;
  const completionMarker = `__ITCLUB_R_DONE_${data.runId}__`;
  const errorMarker = `__ITCLUB_R_ERROR_${data.runId}__`;
  let commandSent = false;
  let runFinished = false;
  const inputLines = String(data.stdin ?? "").length ? String(data.stdin).split(/\r\n|\n|\r/) : [];
  if (/(?:\r\n|\r|\n)$/.test(String(data.stdin ?? ""))) inputLines.pop();
  let inputIndex = 0;
  let resolveRun;
  const finished = new Promise((resolve) => { resolveRun = resolve; });
  let consoleClient;
  const finish = (error) => {
    if (runFinished) return;
    runFinished = true;
    activeStdinHandler = null;
    if (error) send(data.runId, { kind: "error", text: error });
    else send(data.runId, { kind: "complete" });
    resolveRun();
  };
  consoleClient = new Console({
    stdout: (line) => {
      const text = String(line);
      const errorIndex = text.indexOf(errorMarker);
      if (errorIndex !== -1) {
        finish(`R error: ${text.slice(errorIndex + errorMarker.length).trim()}`);
        return;
      }
      const completionIndex = text.indexOf(completionMarker);
      if (completionIndex !== -1) {
        const output = `${text.slice(0, completionIndex)}${text.slice(completionIndex + completionMarker.length)}`;
        if (output) write(output);
        finish();
        return;
      }
      write(text);
    },
    stderr: write,
    prompt: (prompt) => {
      if (!commandSent) {
        commandSent = true;
        send(data.runId, { kind: "runtime-ready" });
        consoleClient.stdin(`tryCatch(source("${sourcePath}", echo=FALSE), error=function(e) cat("\\n${errorMarker}", conditionMessage(e), "\\n")); cat("\\n${completionMarker}\\n")`);
        return;
      }
      if (inputIndex < inputLines.length) {
        consoleClient.stdin(inputLines[inputIndex++]);
        return;
      }
      finish("This R program needs more input. Add one value per line in the input box and run again.");
      return;
    },
  }, {
    baseUrl: data.webrBaseUrl,
    repoUrl: data.webrBaseUrl,
  });
  await consoleClient.webR.init();
  await consoleClient.webR.FS.writeFile(sourcePath, new TextEncoder().encode(data.code));
  activeStdinHandler = ({ text, eof }) => consoleClient.stdin(eof ? "" : text);
  consoleClient.run();
  try {
    await finished;
  } finally {
    activeStdinHandler = null;
    consoleClient.webR.close();
  }
}

async function runSql(data) {
  const { write, state } = createOutputWriter(data.runId);
  let terminalReader = null;
  const readLine = () => {
    terminalReader ||= createTerminalInput(data.runId, data.stdinBuffer, data.stdin);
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
  importScripts(new URL("sql-wasm.js", data.sqljsBaseUrl).href);
  const SQL = await initSqlJs({ locateFile: (file) => new URL(file, data.sqljsBaseUrl).href });
  const database = new SQL.Database();
  database.create_function("input", (prompt) => {
    if (prompt) write(`${prompt} `);
    return readLine();
  });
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

async function provideInput(data) {
  if ((data?.kind === "stdin" || data?.kind === "stdin-eof") && data.runId === activeRunId && activeStdinHandler) {
    try {
      await activeStdinHandler({ text: data.text || "", eof: data.kind === "stdin-eof" });
    } catch (error) {
      send(data.runId, { kind: "error", text: String(error) });
    }
    return true;
  }
  return false;
}

self.onmessage = async ({ data }) => {
  if (await provideInput(data)) return;
  if (data?.kind !== "run" || started) return;
  started = true;
  activeRunId = data.runId;
  try {
    if (data.language === "python") await runPython(data);
    else if (data.language === "javascript") await runJavaScript(data);
    else if (data.language === "sql") await runSql(data);
    else if (data.language === "typescript") await runTypeScript(data);
    else if (data.language === "java") await runJava(data);
    else if (data.language === "php") await runPhp(data);
    else if (data.language === "r") await runR(data);
    else if (data.language === "ruby") await runRuby(data);
    else throw new Error("This local worker does not support the selected language.");
  } catch (error) {
    send(data.runId, { kind: "error", text: String(error) });
  }
};
