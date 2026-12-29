"use strict";

self.addEventListener("message", async ({ data, ports }) => {
  if (data?.kind !== "run" || ports.length !== 1) return;
  const port = ports[0];
  port.start();
  let outputLength = 0;
  const maxOutputCharacters = 100_000;
  const requestId = typeof data.requestId === "string" ? data.requestId : "invalid";
  const send = (message) => port.postMessage({ requestId, ...message });
  let outputLimitSent = false;
  const write = (stream, values, appendNewline = true) => {
    if (outputLength >= maxOutputCharacters) {
      if (!outputLimitSent) {
        outputLimitSent = true;
        send({ kind: "output-limit" });
      }
      return;
    }
    let text;
    try {
      text = values.map((value) => typeof value === "string" ? value : String(value)).join(" ") + (appendNewline ? "\n" : "");
    } catch {
      text = appendNewline ? "[unprintable output]\n" : "[unprintable output]";
    }
    const remaining = maxOutputCharacters - outputLength;
    const boundedText = text.slice(0, remaining);
    outputLength += boundedText.length;
    if (boundedText) send({ kind: "output", stream, text: boundedText });
    if (boundedText.length < text.length && !outputLimitSent) {
      outputLimitSent = true;
      send({ kind: "output-limit" });
    }
  };

  const lines = data.stdin.length === 0 ? [] : data.stdin.split(/\r\n|\n|\r/);
  if (/(?:\r\n|\r|\n)$/.test(data.stdin)) lines.pop();
  let inputIndex = 0;
  const inputErrorMessage = "This program needs more input. Add one value per line in the input box and run again.";
  const input = (prompt = "") => {
    if (prompt !== "") write("stdout", [prompt], false);
    if (inputIndex >= lines.length) {
      const error = new Error(inputErrorMessage);
      error.name = "InputError";
      throw error;
    }
    return lines[inputIndex++];
  };
  const capturedConsole = {
    log: (...values) => write("stdout", values),
    info: (...values) => write("stdout", values),
    debug: (...values) => write("stdout", values),
    warn: (...values) => write("stderr", values),
    error: (...values) => write("stderr", values),
  };
  const startedAt = performance.now();

  function transpileTypeScript(source, compilerUrl) {
    if (typeof compilerUrl !== "string") throw new Error("The local TypeScript compiler URL is missing.");
    try {
      importScripts(compilerUrl);
    } catch (cause) {
      const details = cause instanceof Error ? ` ${cause.message}` : "";
      const error = new Error(`The locally served TypeScript compiler could not be loaded.${details}`);
      error.name = "TypeScriptRuntimeLoadError";
      throw error;
    }

    const compiler = self.ts;
    if (!compiler || typeof compiler.transpileModule !== "function") {
      const error = new Error("The local TypeScript compiler did not initialize.");
      error.name = "TypeScriptRuntimeLoadError";
      throw error;
    }

    const result = compiler.transpileModule(source, {
      compilerOptions: {
        module: compiler.ModuleKind.None,
        target: compiler.ScriptTarget.ES2022,
      },
      fileName: "code-lab.ts",
      reportDiagnostics: true,
    });
    const diagnostics = (result.diagnostics ?? [])
      .filter((diagnostic) => diagnostic.category === compiler.DiagnosticCategory.Error)
      .slice(0, 20);
    if (diagnostics.length) {
      const first = diagnostics[0];
      const firstPosition = first.file && typeof first.start === "number"
        ? first.file.getLineAndCharacterOfPosition(first.start)
        : null;
      const details = diagnostics.map((diagnostic) => {
        const position = diagnostic.file && typeof diagnostic.start === "number"
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
          : null;
        const line = position ? `line ${position.line + 1}: ` : "";
        const message = compiler.flattenDiagnosticMessageText(diagnostic.messageText, " ");
        return `${line}TS${diagnostic.code}: ${message}`;
      });
      const error = new Error(`TypeScript transpilation failed:\n${details.join("\n")}`);
      error.name = "TypeScriptTranspileError";
      error.line = firstPosition ? firstPosition.line + 1 : undefined;
      throw error;
    }
    return result.outputText;
  }

  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const source = data.languageId === "typescript" ? transpileTypeScript(data.code, data.typescriptUrl) : data.code;
    const sourceUrl = data.languageId === "typescript" ? "code-lab.ts" : "code-lab.js";
    const program = new AsyncFunction("input", "console", `"use strict";\n${source}\n//# sourceURL=${sourceUrl}`);
    await program(input, capturedConsole);
    send({ kind: "completed", elapsedMs: Math.max(0, performance.now() - startedAt) });
  } catch (error) {
    const needsInput = error instanceof Error && error.name === "InputError";
    const runtimeLoadFailure = error instanceof Error && error.name === "TypeScriptRuntimeLoadError";
    const transpileFailure = error instanceof Error && error.name === "TypeScriptTranspileError";
    const message = needsInput ? inputErrorMessage : error instanceof Error ? error.stack || error.message : String(error);
    const lineMatch = String(message).match(/code-lab\.(?:js|ts):(\d+)(?::\d+)?/);
    const reportedLine = error && typeof error === "object" && Number.isInteger(error.line) ? error.line : undefined;
    send({
      kind: "error",
      category: needsInput ? "input" : runtimeLoadFailure ? "runtime-load" : transpileFailure ? "transpile" : error instanceof SyntaxError ? "syntax" : "runtime",
      message: String(message).slice(0, 8_000),
      ...(reportedLine ? { line: reportedLine } : lineMatch ? { line: Math.max(1, Number(lineMatch[1]) - 1) } : {}),
    });
  } finally {
    port.close();
  }
});