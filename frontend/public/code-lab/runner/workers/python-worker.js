"use strict";

let pyodidePromise = null;

self.addEventListener("message", async ({ data, ports }) => {
  if (data?.kind !== "run" || data.languageId !== "python" || ports.length !== 1) return;
  const port = ports[0];
  port.start();
  let outputLength = 0;
  const maxOutputCharacters = 100_000;
  const requestId = typeof data.requestId === "string" ? data.requestId : "invalid";
  const send = (message) => port.postMessage({ requestId, ...message });
  let outputLimitSent = false;
  const write = (stream, text) => {
    if (outputLength >= maxOutputCharacters) {
      if (!outputLimitSent) {
        outputLimitSent = true;
        send({ kind: "output-limit" });
      }
      return;
    }
    const value = String(text);
    const remaining = maxOutputCharacters - outputLength;
    const boundedText = value.slice(0, remaining);
    outputLength += boundedText.length;
    if (boundedText) send({ kind: "output", stream, text: boundedText });
    if (boundedText.length < value.length && !outputLimitSent) {
      outputLimitSent = true;
      send({ kind: "output-limit" });
    }
  };
  const lines = data.stdin.length === 0 ? [] : data.stdin.split(/\r\n|\n|\r/);
  if (/(?:\r\n|\r|\n)$/.test(data.stdin)) lines.pop();
  let inputIndex = 0;
  const stdoutDecoder = new TextDecoder();
  const stderrDecoder = new TextDecoder();
  const writeBytes = (stream, decoder) => ({
    write(buffer) {
      const text = decoder.decode(buffer, { stream: true });
      if (text) write(stream, text);
      return buffer.length;
    },
    isatty: false,
  });
  const flushStreams = () => {
    write("stdout", stdoutDecoder.decode());
    write("stderr", stderrDecoder.decode());
  };

  let phase = pyodidePromise ? "execution" : "runtime-load";
  let pyodideGlobals = null;
  try {
    if (!pyodidePromise) {
      send({ kind: "runtime-loading" });
      importScripts(new URL("pyodide.js", data.pyodideBaseUrl).href);
      pyodidePromise = loadPyodide({
        indexURL: data.pyodideBaseUrl,
        stdout: (text) => write("stdout", text),
        stderr: (text) => write("stderr", text),
      });
    }
    const pyodide = await pyodidePromise;
    phase = "execution";
    pyodide.setStdout(writeBytes("stdout", stdoutDecoder));
    pyodide.setStderr(writeBytes("stderr", stderrDecoder));
    pyodide.setStdin({
      stdin: () => inputIndex < lines.length ? lines[inputIndex++] : null,
      isatty: true,
    });
    pyodideGlobals = pyodide.globals.get("dict")();
    pyodideGlobals.set("__name__", "__main__");
    await pyodide.runPythonAsync(data.code, { globals: pyodideGlobals });
    flushStreams();
    send({ kind: "completed" });
  } catch (error) {
    flushStreams();
    const message = error instanceof Error ? error.message : String(error);
    const lineMatch = message.match(/File ["']<exec>["'], line (\d+)/) ?? message.match(/File ["'][^"']*["'], line (\d+)/);
    const inputExhausted = /EOFError: EOF when reading (?:a line|input)/i.test(message);
    const userMessage = "This program needs more input. Add one value per line in the input box and run again.";
    const category = inputExhausted
      ? "input"
      : phase === "runtime-load"
      ? "runtime-load"
      : /SyntaxError|IndentationError|TabError/.test(message)
        ? "syntax"
        : /wasm|stdlib|404|Failed to fetch/i.test(message)
          ? "runtime-load"
          : "runtime";
    send({
      kind: "error",
      category,
      message: String(inputExhausted ? userMessage : message).slice(0, 8_000),
      ...(lineMatch ? { line: Number(lineMatch[1]) } : {}),
    });
  } finally {
    try {
      pyodideGlobals?.destroy();
    } catch {
      // The worker is discarded for interrupted runs, so a failed proxy cleanup is not reusable state.
    }
    port.close();
  }
});