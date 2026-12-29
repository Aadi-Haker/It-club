"use strict";

(() => {
  const editor = document.getElementById("codeEditor");
  const originalOutput = document.getElementById("codeOutput");
  const status = document.getElementById("runStatus");
  const title = document.getElementById("editorLanguage");
  const run = document.getElementById("runCode");
  const copy = document.getElementById("copyCode");
  const outputHeading = document.querySelector(".output-heading");
  if (!editor || !originalOutput || !status || !title || !run || !outputHeading) return;

  const MAX_SOURCE_BYTES = 1_000_000;
  const MAX_STDIN_BYTES = 1_000_000;
  const MAX_OUTPUT_CHARACTERS = 10_000_000;
  const MAX_TERMINAL_LINE_BYTES = 16_384;
  const STDIN_HEADER_BYTES = 16;
  const RUN_TIMEOUT_MS = 60_000;
  const INPUT_IDLE_TIMEOUT_MS = 300_000;
  const OUTPUT_TRUNCATION_NOTICE = `\r\n[Output truncated at ${MAX_OUTPUT_CHARACTERS.toLocaleString()} characters; execution stopped.]`;
  const PYODIDE_BASE_URL = new URL("/assets/vendor/pyodide/", window.location.href).href;
  const SQLJS_BASE_URL = new URL("/assets/vendor/sqljs/", window.location.href).href;
  const TYPESCRIPT_BASE_URL = new URL("/assets/vendor/typescript/5.9.3/", window.location.href).href;
  const PHP_BASE_URL = new URL("/assets/vendor/php-cli-wasm/0.2.0/", window.location.href).href;
  const WEBR_BASE_URL = new URL("/assets/vendor/webr/0.6.1/dist/", window.location.href).href;
  const RUBY_BASE_URL = new URL("/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/dist/", window.location.href).href;
  const RUBY_WASI_BASE_URL = new URL("/assets/vendor/ruby/wasm-wasi/2.11.1/", window.location.href).href;
  const WASI_SHIM_BASE_URL = new URL("/assets/vendor/browser-wasi-shim/0.4.2/", window.location.href).href;
  const JAVA_BASE_URL = new URL("/assets/vendor/java-wasm/0.1.0/", window.location.href).href;
  const JAVA_TEAVM_BASE_URL = new URL("/assets/vendor/java-wasm/0.1.0/teavm/", window.location.href).href;
  const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL", "Java", "TypeScript", "PHP", "R", "Ruby"]);
  const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "TypeScript", "PHP", "R", "Ruby"]);
  const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"]);
  const verifiedContainerLanguages = new Set();
  let language = "Python";
  let currentRun = null;
  let currentRunId = 0;
  let capturedOutputLength = 0;
  let terminalOutputBuffer = "";
  let hasOutputContent = false;
  let terminal = null;
  let terminalLoadFailed = false;
  let monacoApi = null;
  let monacoEditor = null;
  let waitingForInput = false;
  let typedInput = "";
  let previewScriptUrls = [];
  let terminalLoadPromise = null;
  let monacoLoadPromise = null;

  const output = document.createElement("div");
  output.id = "codeOutput";
  output.className = "code-output code-output-panel";
  output.setAttribute("role", "region");
  output.setAttribute("aria-label", "Program output terminal");
  output.setAttribute("aria-live", "polite");
  originalOutput.replaceWith(output);

  const terminalHost = document.createElement("div");
  terminalHost.className = "code-output-terminal";
  terminalHost.setAttribute("aria-label", "Interactive program terminal");
  const previewHost = document.createElement("div");
  previewHost.className = "code-preview-host";
  previewHost.hidden = true;
  output.append(terminalHost, previewHost);
  terminalOutputBuffer = originalOutput.textContent || "Your output will appear here.\r\n";
  terminalHost.textContent = terminalOutputBuffer;

  const editorShell = document.createElement("div");
  editorShell.className = "code-editor-shell";
  const gutter = document.createElement("pre");
  gutter.className = "code-line-numbers";
  gutter.setAttribute("aria-hidden", "true");
  editor.parentNode.insertBefore(editorShell, editor);
  editorShell.append(gutter, editor);
  editor.classList.add("code-editor-input");
  editor.wrap = "off";

  const monacoHost = document.createElement("div");
  monacoHost.className = "code-monaco-editor";
  monacoHost.setAttribute("aria-label", "Monaco code editor");

  const editorTabList = document.createElement("div");
  editorTabList.className = "code-lab-tabs";
  editorTabList.setAttribute("role", "tablist");
  editorTabList.setAttribute("aria-label", "Code Lab view");
  const editorTab = document.createElement("button");
  editorTab.type = "button";
  editorTab.className = "code-lab-tab";
  editorTab.id = "codeEditorTab";
  editorTab.setAttribute("role", "tab");
  editorTab.setAttribute("aria-controls", "codeEditorPanel");
  editorTab.textContent = "Editor";
  const outputTab = document.createElement("button");
  outputTab.type = "button";
  outputTab.className = "code-lab-tab";
  outputTab.id = "codeOutputTab";
  outputTab.setAttribute("role", "tab");
  outputTab.setAttribute("aria-controls", "codeOutputPanel");
  outputTab.textContent = "Output";
  editorTabList.append(editorTab, outputTab);

  const editorPanel = document.createElement("div");
  editorPanel.id = "codeEditorPanel";
  editorPanel.setAttribute("role", "tabpanel");
  editorPanel.setAttribute("aria-labelledby", editorTab.id);
  editorShell.id = "codeEditorPanelContent";
  editorShell.setAttribute("role", "presentation");
  const outputPanel = document.createElement("div");
  outputPanel.id = "codeOutputPanel";
  outputPanel.setAttribute("role", "tabpanel");
  outputPanel.setAttribute("aria-labelledby", outputTab.id);
  outputPanel.append(outputHeading, output);
  const editorCard = editorShell.parentElement;

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.id = "codeRunCancel";
  cancel.className = "btn btn-dark btn-sm code-run-cancel";
  cancel.textContent = "■ Stop";
  cancel.disabled = true;
  cancel.setAttribute("aria-label", "Stop code execution");
  const format = document.createElement("button");
  format.type = "button";
  format.id = "codeFormat";
  format.className = "btn btn-dark btn-sm code-format";
  format.textContent = "Format";
  run.parentElement.append(cancel, format, editorTabList);

  const clear = document.createElement("button");
  clear.type = "button";
  clear.id = "codeOutputClear";
  clear.className = "code-output-action";
  clear.textContent = "Clear output";
  outputHeading.insertBefore(clear, status);
  editorCard.insertBefore(editorPanel, editorShell);
  editorPanel.append(editorShell);
  editorCard.append(outputPanel);
  editorPanel.hidden = false;
  outputPanel.hidden = true;

  const privacyNotice = document.querySelector(".editor-note");
  const privacyNoticeTemplate = document.getElementById("codeLabPrivacyNotice");
  if (privacyNotice && privacyNoticeTemplate) {
    privacyNotice.textContent = privacyNoticeTemplate.content.textContent.trim();
    const licenseLink = document.createElement("a");
    licenseLink.href = "/assets/vendor/licenses.txt";
    licenseLink.textContent = "Runtime licences and download sizes";
    privacyNotice.append(" ", licenseLink);
    privacyNotice.classList.add("code-lab-local-notice");
  }

  document.querySelectorAll(".language-card").forEach((card) => {
    if (browserLanguages.has(card.dataset.language)) {
      const hint = card.querySelector("span");
      if (hint) hint.textContent = "Browser runtime included · runs locally";
      card.setAttribute("aria-label", `${card.dataset.language} runs locally in your browser; Docker is not required.`);
      return;
    }
    if (localLanguages.has(card.dataset.language)) return;
    card.classList.add("language-unavailable");
    const hint = card.querySelector("span");
    if (hint) hint.textContent = "Local only · Docker runtime unavailable";
    card.setAttribute("aria-label", `${card.dataset.language} is local only and unavailable until its Docker runtime is verified.`);
  });

  function applyContainerLanguageStatus(statusData) {
    const languageStates = statusData?.languages || {};
    const dockerAvailable = statusData?.dockerAvailable === true;
    for (const card of document.querySelectorAll(".language-card")) {
      const cardLanguage = card.dataset.language;
      if (!containerLanguages.has(cardLanguage)) continue;
      const state = languageStates[cardLanguage];
      const ready = dockerAvailable && state?.available === true;
      const unavailableReason = dockerAvailable ? state?.reason : statusData?.message || "Docker execution service is unavailable";
      if (ready) verifiedContainerLanguages.add(cardLanguage);
      else verifiedContainerLanguages.delete(cardLanguage);
      card.classList.toggle("language-unavailable", !ready);
      const hint = card.querySelector("span");
      if (hint) hint.textContent = ready ? "Local only · Docker runtime ready" : "Local only · Docker runtime unavailable";
      card.setAttribute("aria-label", ready
        ? `${cardLanguage} is local only and available in a verified isolated Docker runtime.`
        : `${cardLanguage} is local only and unavailable: ${unavailableReason || "Docker runtime not verified"}`);
    }
  }

  async function refreshContainerLanguageStatus() {
    try {
      const response = await fetch("/api/local/code-lab/status", { credentials: "omit", cache: "no-store" });
      if (!response.ok) throw new Error("The local Docker execution service is unavailable.");
      applyContainerLanguageStatus(await response.json());
    } catch (error) {
      applyContainerLanguageStatus({ message: error instanceof Error ? error.message : "The local Docker execution service is unavailable." });
    } finally {
      window.setTimeout(refreshContainerLanguageStatus, 10_000);
    }
  }

  void refreshContainerLanguageStatus();

  const starters = {
    Python: 'print("Hello, World!")\na = int(input("First number: "))\nb = int(input("Second number: "))\nc = int(input("Third number: "))\nprint("Largest:", max(a, b, c))',
    JavaScript: 'console.log("Hello, World!");\nconsole.log("First number:"); const a = Number(input());\nconsole.log("Second number:"); const b = Number(input());\nconsole.log("Third number:"); const c = Number(input());\nconsole.log("Largest:", Math.max(a, b, c));',
    SQL: "SELECT 'Hello, World!' AS message;\nSELECT MAX(CAST(input('First number: ') AS INTEGER), CAST(input('Second number: ') AS INTEGER), CAST(input('Third number: ') AS INTEGER)) AS largest;",
    HTML: `<!doctype html>
<meta charset="utf-8">
<h1>Hello, World!</h1>
<form id="largest-form">
  <label>First number <input type="number" name="first" required></label>
  <label>Second number <input type="number" name="second" required></label>
  <label>Third number <input type="number" name="third" required></label>
  <button>Find largest</button>
</form>
<p id="largest-result" aria-live="polite"></p>
<script>
document.querySelector("#largest-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const numbers = [...new FormData(event.currentTarget).values()].map(Number);
  document.querySelector("#largest-result").textContent = "Largest: " + Math.max(...numbers);
});
</script>`,
    Java: 'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { Scanner input = new Scanner(System.in); System.out.println("Hello, World!"); int a = input.nextInt(), b = input.nextInt(), c = input.nextInt(); System.out.println("Largest: " + Math.max(a, Math.max(b, c))); } }',
    C: '#include <stdio.h>\nint main(void) { int a, b, c; puts("Hello, World!"); if (scanf("%d%d%d", &a, &b, &c) != 3) return 1; printf("Largest: %d\\n", a > b ? (a > c ? a : c) : (b > c ? b : c)); return 0; }',
    "C++": '#include <algorithm>\n#include <iostream>\nint main() { int a, b, c; std::cout << "Hello, World!\\n"; if (!(std::cin >> a >> b >> c)) return 1; std::cout << "Largest: " << std::max({a, b, c}) << "\\n"; }',
    "C#": 'using System;\nclass Program { static void Main() { Console.WriteLine("Hello, World!"); int a = int.Parse(Console.ReadLine()!); int b = int.Parse(Console.ReadLine()!); int c = int.Parse(Console.ReadLine()!); Console.WriteLine("Largest: " + Math.Max(a, Math.Max(b, c))); } }',
    PHP: '<?php echo "Hello, World!\\n"; echo "First number: "; $a = (int) trim(fgets(STDIN)); echo "Second number: "; $b = (int) trim(fgets(STDIN)); echo "Third number: "; $c = (int) trim(fgets(STDIN)); echo "Largest: ", max($a, $b, $c), "\\n";',
    Swift: 'print("Hello, World!")\nlet a = Int(readLine() ?? "0") ?? 0\nlet b = Int(readLine() ?? "0") ?? 0\nlet c = Int(readLine() ?? "0") ?? 0\nprint("Largest:", max(a, b, c))',
    Kotlin: 'fun main() { println("Hello, World!"); val a = readln().toInt(); val b = readln().toInt(); val c = readln().toInt(); println("Largest: ${maxOf(a, b, c)}") }',
    TypeScript: 'console.log("Hello, World!");\nconsole.log("First number:"); const first: number = Number(input());\nconsole.log("Second number:"); const second: number = Number(input());\nconsole.log("Third number:"); const third: number = Number(input());\nconsole.log("Largest:", Math.max(first, second, third));',
    Go: 'package main\nimport "fmt"\nfunc main() { var a, b, c int; fmt.Println("Hello, World!"); if _, err := fmt.Scan(&a, &b, &c); err != nil { panic(err) }; if b > a { a = b }; if c > a { a = c }; fmt.Println("Largest:", a) }',
    Rust: 'use std::io::{self, BufRead};\nfn main() { println!("Hello, World!"); let stdin = io::stdin(); let values: Vec<i32> = stdin.lock().lines().take(3).map(|line| line.unwrap().trim().parse().unwrap()).collect(); println!("Largest: {}", values.iter().max().unwrap()); }',
    Scala: 'object Main { def main(args: Array[String]): Unit = { println("Hello, World!"); val values = (1 to 3).map(_ => scala.io.StdIn.readInt()); println(s"Largest: ${values.max}") } }',
    Dart: 'import "dart:io";\nvoid main() { print("Hello, World!"); final values = List.generate(3, (_) => int.parse(stdin.readLineSync()!)); print("Largest: ${values.reduce((a, b) => a > b ? a : b)}"); }',
    R: 'cat("Hello, World!\\n"); first <- as.integer(readline("First number: ")); second <- as.integer(readline("Second number: ")); third <- as.integer(readline("Third number: ")); cat("Largest:", max(first, second, third), "\\n")',
    Ruby: 'puts "Hello, World!"\nprint "First number: "\nfirst = Integer(gets)\nprint "Second number: "\nsecond = Integer(gets)\nprint "Third number: "\nthird = Integer(gets)\nputs "Largest: #{[first, second, third].max}"',
  };
  for (const languageName of Object.keys(starters)) {
    const starterCard = document.querySelector(`.language-card[data-language="${languageName}"]`);
    if (starterCard) starterCard.dataset.code = starters[languageName];
  }
  const monacoLanguageIds = {
    Python: "python", JavaScript: "javascript", SQL: "sql", HTML: "html", Java: "java", C: "c", "C++": "cpp",
    "C#": "csharp", PHP: "php", Swift: "swift", Kotlin: "kotlin", TypeScript: "typescript", Go: "go", Rust: "rust",
    Scala: "scala", Dart: "dart", R: "r", Ruby: "ruby",
  };

  function getSource() {
    return monacoEditor ? monacoEditor.getValue() : editor.value;
  }

  function setSource(value) {
    if (monacoEditor) monacoEditor.setValue(value);
    else editor.value = value;
    updateLineNumbers();
  }

  function updateMonacoLanguage() {
    const model = monacoEditor?.getModel();
    if (model && monacoApi) monacoApi.editor.setModelLanguage(model, monacoLanguageIds[language] || "plaintext");
  }

  function saveLocally() {
    try {
      localStorage.setItem(`itclub-programs-code:${language}`, getSource());
      status.textContent = "SAVED LOCALLY";
    } catch {
      status.textContent = "LOCAL SAVE UNAVAILABLE";
    }
  }

  function switchCodeLabTab(view) {
    const showOutput = view === "output";
    editorPanel.hidden = showOutput;
    outputPanel.hidden = !showOutput;
    editorTab.setAttribute("aria-selected", String(!showOutput));
    outputTab.setAttribute("aria-selected", String(showOutput));
    editorTab.tabIndex = showOutput ? -1 : 0;
    outputTab.tabIndex = showOutput ? 0 : -1;
    if (showOutput) {
      window.requestAnimationFrame(() => {
        fitTerminal();
        if (waitingForInput) terminal?.focus();
      });
    } else if (monacoEditor) {
      window.requestAnimationFrame(() => monacoEditor?.layout());
    }
  }

  function fitTerminal() {
    if (!terminal) return;
    const bounds = terminalHost.getBoundingClientRect();
    if (bounds.width < 1 || bounds.height < 1) return;
    const fontSize = Number(terminal.options.fontSize) || 14;
    terminal.resize(Math.max(20, Math.floor(bounds.width / (fontSize * 0.62))), Math.max(6, Math.floor(bounds.height / (fontSize * 1.35))));
  }

  function writeTerminalOutput(text) {
    const value = String(text);
    terminalOutputBuffer = `${terminalOutputBuffer}${value}`.slice(-MAX_OUTPUT_CHARACTERS);
    if (terminal) terminal.write(value);
    else terminalHost.textContent = terminalOutputBuffer;
    hasOutputContent = hasOutputContent || value.length > 0;
  }

  function revokePreviewScripts() {
    for (const url of previewScriptUrls) URL.revokeObjectURL(url);
    previewScriptUrls = [];
  }

  function showTerminalOutput() {
    revokePreviewScripts();
    previewHost.replaceChildren();
    previewHost.hidden = true;
    terminalHost.hidden = false;
    if (terminal) terminal.clear();
    else terminalHost.textContent = "";
    terminalOutputBuffer = "";
    hasOutputContent = false;
    if (!terminal && terminalLoadFailed) terminalHost.textContent = "The local terminal UI could not load; execution output is shown as plain text.\r\n";
  }

  function showPreview(frame) {
    terminalHost.hidden = true;
    previewHost.hidden = false;
    previewHost.replaceChildren(frame);
  }

  function buildHtmlPreview(code) {
    const previewDocument = new DOMParser().parseFromString(code, "text/html");
    for (const originalScript of previewDocument.querySelectorAll("script")) {
      const scriptType = (originalScript.getAttribute("type") || "text/javascript").toLowerCase();
      if (originalScript.hasAttribute("src")) {
        originalScript.remove();
        continue;
      }
      if (!["text/javascript", "application/javascript", "module"].includes(scriptType)) continue;
      const scriptUrl = URL.createObjectURL(new Blob([originalScript.textContent || ""], { type: "text/javascript" }));
      previewScriptUrls.push(scriptUrl);
      const isolatedScript = previewDocument.createElement("script");
      isolatedScript.src = scriptUrl;
      if (scriptType === "module") isolatedScript.type = "module";
      originalScript.replaceWith(isolatedScript);
    }
    const policy = previewDocument.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = "default-src 'none'; script-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
    previewDocument.head.prepend(policy);
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    frame.className = "html-preview";
    frame.title = "HTML snippet preview";
    frame.srcdoc = `<!doctype html>${previewDocument.documentElement.outerHTML}`;
    return frame;
  }

  function createStdinBuffer() {
    if (!window.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") return null;
    return new SharedArrayBuffer(STDIN_HEADER_BYTES + MAX_STDIN_BYTES);
  }

  function deliverTerminalInput(runState, line, eof = false) {
    if (runState.websocket) {
      const bytes = new TextEncoder().encode(line);
      const inputCost = bytes.byteLength + (eof ? 0 : 1);
      if (bytes.byteLength > MAX_TERMINAL_LINE_BYTES || runState.inputBytes + inputCost > 32_000) {
        writeTerminalOutput("\r\n[Input exceeds the 32 KB per-run limit.]\r\n");
        if (runState.inputBytes + inputCost > 32_000) cancelCurrentRun("Terminal input exceeded the 32 KB per-run limit.", "INPUT LIMIT");
        return false;
      }
      if (runState.websocket.readyState !== WebSocket.OPEN) return false;
      runState.websocket.send(JSON.stringify(eof ? { kind: "eof" } : { kind: "stdin", text: line }));
      runState.inputBytes += inputCost;
      if (runState.waitingForInput) resumeRunWatchdog(runState);
      return true;
    }
    if (runState.inputTransport === "message") {
      const bytes = new TextEncoder().encode(line);
      const inputCost = bytes.byteLength + (eof ? 0 : 1);
      if (bytes.byteLength > MAX_TERMINAL_LINE_BYTES || runState.inputBytes + inputCost > MAX_STDIN_BYTES) {
        writeTerminalOutput("\r\n[Input exceeds the 1 MB per-run limit.]\r\n");
        if (runState.inputBytes + inputCost > MAX_STDIN_BYTES) cancelCurrentRun("Terminal input exceeded the 1 MB per-run limit.", "INPUT LIMIT");
        return false;
      }
      if (!runState.worker) return false;
      runState.worker.postMessage({ kind: eof ? "stdin-eof" : "stdin", runId: runState.id, text: line });
      runState.inputBytes += inputCost;
      if (runState.waitingForInput) resumeRunWatchdog(runState);
      return true;
    }
    const buffer = runState.stdinBuffer;
    if (!buffer) {
      writeTerminalOutput("\r\nInteractive input requires a cross-origin-isolated browser page.\r\n");
      cancelCurrentRun("Interactive input is unavailable in this browser session.", "INPUT UNAVAILABLE");
      return false;
    }
    const bytes = new TextEncoder().encode(line);
    if (bytes.byteLength > MAX_TERMINAL_LINE_BYTES) {
      writeTerminalOutput("\r\n[Input line exceeds the 16 KB limit.]\r\n");
      return false;
    }
    const inputCost = bytes.byteLength + (eof ? 0 : 1);
    if (runState.inputBytes + inputCost > MAX_STDIN_BYTES) {
      cancelCurrentRun("Terminal input exceeded the 1 MB per-run limit.", "INPUT LIMIT");
      return false;
    }
    const header = new Int32Array(buffer, 0, STDIN_HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT);
    if (Atomics.load(header, 0) !== 0) {
      writeTerminalOutput("\r\n[Input channel is busy; wait for the next prompt.]\r\n");
      return false;
    }
    new Uint8Array(buffer, STDIN_HEADER_BYTES, bytes.byteLength).set(bytes);
    Atomics.store(header, 1, bytes.byteLength);
    Atomics.store(header, 0, eof ? 2 : 1);
    Atomics.notify(header, 0);
    runState.inputBytes += inputCost;
    waitingForInput = false;
    runState.waitingForInput = false;
    resumeRunWatchdog(runState);
    return true;
  }

  function handleTerminalInput(data) {
    if (data === "\u0003") {
      if (currentRun) cancelCurrentRun("Run stopped from the terminal.", "CANCELLED");
      return;
    }
    if (!currentRun || (!waitingForInput && !currentRun.acceptingInput)) return;
    for (const character of data) {
      if (character === "\r" || character === "\n") {
        const line = typedInput;
        typedInput = "";
        terminal?.write("\r\n");
        deliverTerminalInput(currentRun, line);
      } else if (character === "\u0004") {
        if (typedInput.length) {
          writeTerminalOutput("\r\n[Press Ctrl+D on an empty line to signal end of input.]\r\n");
        } else {
          terminal?.write("^D\r\n");
          deliverTerminalInput(currentRun, "", true);
        }
      } else if (character === "\u007f" || character === "\b") {
        const remaining = Array.from(typedInput);
        if (remaining.length) {
          remaining.pop();
          typedInput = remaining.join("");
          terminal?.write("\b \b");
        }
      } else if (character >= " " && character !== "\u007f") {
        if (new TextEncoder().encode(`${typedInput}${character}`).byteLength > MAX_TERMINAL_LINE_BYTES) {
          terminal?.write("\u0007");
          continue;
        }
        typedInput += character;
        terminal?.write(character);
      }
    }
  }

  function loadTerminal() {
    if (terminal) return Promise.resolve();
    if (terminalLoadPromise) return terminalLoadPromise;
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/assets/vendor/xterm/xterm.css?v=code-lab-lazy-v1";
    document.head.append(stylesheet);
    terminalLoadPromise = import("/assets/vendor/xterm/xterm.mjs?v=code-lab-lazy-v1").then(({ Terminal }) => {
      terminalHost.replaceChildren();
      terminal = new Terminal({
        allowProposedApi: false,
        convertEol: true,
        cursorBlink: true,
        fontFamily: '"JetBrains Mono", Consolas, monospace',
        fontSize: 14,
        scrollback: 5_000,
        theme: { background: "#070b13", foreground: "#e2e8f0", cursor: "#38bdf8", selectionBackground: "#334155" },
      });
      terminal.open(terminalHost);
      terminal.onData(handleTerminalInput);
      terminal.write(terminalOutputBuffer);
      new ResizeObserver(fitTerminal).observe(terminalHost);
      fitTerminal();
    }).catch(() => {
      terminalLoadFailed = true;
      terminalHost.textContent = terminalOutputBuffer || "The local terminal UI could not load.\r\n";
      if (currentRun && waitingForInput) cancelCurrentRun("Interactive terminal failed to load.", "INPUT UNAVAILABLE");
    });
    return terminalLoadPromise;
  }

  function loadMonaco() {
    if (monacoEditor) return Promise.resolve();
    if (monacoLoadPromise) return monacoLoadPromise;
    const script = document.createElement("script");
    script.src = "/assets/vendor/monaco/vs/loader.js?v=code-lab-lazy-v1";
    script.async = true;
    monacoLoadPromise = new Promise((resolve, reject) => {
      script.addEventListener("load", () => {
        const amdRequire = window.require;
        if (typeof amdRequire !== "function") {
          reject(new Error("Monaco loader did not initialize."));
          return;
        }
        window.MonacoEnvironment = {
          getWorkerUrl: (_moduleId, label) => {
            const worker = label === "json" ? "language/json/json.worker.js"
              : label === "css" ? "language/css/css.worker.js"
                : label === "html" ? "language/html/html.worker.js"
                  : label === "typescript" || label === "javascript" ? "language/typescript/ts.worker.js" : "editor/editor.worker.js";
            return `/assets/vendor/monaco/vs/${worker}`;
          },
        };
        amdRequire.config({ paths: { vs: "/assets/vendor/monaco/vs" } });
        amdRequire(["vs/editor/editor.main"], () => {
          const monaco = window.monaco;
          if (!monaco) {
            reject(new Error("Monaco editor did not initialize."));
            return;
          }
          monacoApi = monaco;
          terminalHost.setAttribute("aria-label", "Interactive program terminal");
          editorShell.replaceChildren(monacoHost);
          monacoEditor = monaco.editor.create(monacoHost, {
            value: editor.value,
            language: monacoLanguageIds[language] || "plaintext",
            theme: "vs-dark",
            automaticLayout: true,
            autoClosingBrackets: "always",
            autoClosingQuotes: "always",
            autoIndent: "full",
            bracketPairColorization: { enabled: true, independentColorPoolPerBracketType: true },
            detectIndentation: true,
            formatOnPaste: true,
            insertSpaces: true,
            lineNumbers: "on",
            minimap: { enabled: true },
            quickSuggestions: { other: true, comments: false, strings: true },
            scrollBeyondLastLine: false,
            tabSize: 4,
            wordWrap: "off",
          });
          editorPanel.id = "codeEditorPanel";
          monacoEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => execute());
          monacoEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, saveLocally);
          monacoEditor.onDidChangeModelContent(() => monaco.editor.setModelMarkers(monacoEditor.getModel(), "code-lab", []));
          resolve();
        }, reject);
      }, { once: true });
      script.addEventListener("error", () => reject(new Error("Monaco assets could not be loaded.")), { once: true });
      document.head.append(script);
    });
    return monacoLoadPromise;
  }

  function countLines(value, end) {
    let lines = 1;
    for (let index = 0; index < end; index += 1) if (value[index] === "\n") lines += 1;
    return lines;
  }

  let lineNumberFrame = 0;
  function updateLineNumbers() {
    if (monacoEditor) return;
    const value = editor.value;
    const lineHeight = Number.parseFloat(window.getComputedStyle(editor).lineHeight) || 27;
    const topPadding = Number.parseFloat(window.getComputedStyle(editor).paddingTop) || 16;
    const lineCount = countLines(value, value.length);
    const activeLine = countLines(value, editor.selectionStart);
    const firstLine = Math.min(lineCount, Math.max(1, Math.floor(editor.scrollTop / lineHeight) + 1));
    const visibleLineCount = Math.ceil(editor.clientHeight / lineHeight) + 2;
    const lastLine = Math.min(lineCount, firstLine + visibleLineCount - 1);
    gutter.style.flexBasis = `${Math.max(3, String(lineCount).length) + 3}ch`;
    const fragment = document.createDocumentFragment();
    for (let index = firstLine; index <= lastLine; index += 1) {
      const line = document.createElement("span");
      line.className = `code-line-number${index === activeLine ? " is-active" : ""}`;
      line.style.top = `${topPadding + ((index - 1) * lineHeight) - editor.scrollTop}px`;
      line.style.height = `${lineHeight}px`;
      line.textContent = String(index);
      fragment.append(line);
    }
    gutter.replaceChildren(fragment);
  }

  function scheduleLineNumberUpdate() {
    if (lineNumberFrame) return;
    lineNumberFrame = window.requestAnimationFrame(() => {
      lineNumberFrame = 0;
      updateLineNumbers();
    });
  }

  function appendOutput(text, runId) {
    if (currentRun?.id !== runId) return false;
    const value = String(text);
    const remaining = MAX_OUTPUT_CHARACTERS - capturedOutputLength;
    const chunk = value.slice(0, Math.max(remaining, 0));
    if (chunk) {
      writeTerminalOutput(chunk);
      capturedOutputLength += chunk.length;
    }
    return value.length > chunk.length;
  }

  function appendTruncationNotice() {
    writeTerminalOutput(OUTPUT_TRUNCATION_NOTICE);
  }

  function formatExecutionError(error, runnerLanguage) {
    const message = String(error ?? "Execution failed.");
    if (runnerLanguage === "python" && message.includes("EOFError: EOF when reading a line")) {
      return "Input ended in the terminal before the program received a line. Run again and enter the remaining input.";
    }
    if (message.includes("Interactive terminal input is unavailable")) {
      return "Interactive input needs a cross-origin-isolated browser session; this run could not read terminal input.";
    }
    return message.slice(0, 20_000);
  }

  function extractErrorLine(message, explicitLine) {
    if (Number.isInteger(explicitLine) && explicitLine > 0) return explicitLine;
    const pythonLine = String(message).match(/File ["'][^"']*["'], line (\d+)/);
    if (pythonLine) return Number(pythonLine[1]);
    const jsLine = String(message).match(/itclub-user-snippet\.js:(\d+):(\d+)/);
    return jsLine ? Math.max(1, Number(jsLine[1]) - 2) : null;
  }

  function markExecutionError(message, explicitLine) {
    const line = extractErrorLine(message, explicitLine);
    const model = monacoEditor?.getModel();
    if (!model || !monacoApi || !line) return;
    const lineNumber = Math.max(1, Math.min(line, model.getLineCount()));
    monacoApi.editor.setModelMarkers(model, "code-lab", [{
      severity: monacoApi.MarkerSeverity.Error,
      message: String(message).slice(0, 1_000),
      startLineNumber: lineNumber,
      endLineNumber: lineNumber,
      startColumn: 1,
      endColumn: model.getLineMaxColumn(lineNumber),
    }]);
  }

  function cancelCurrentRun(message = "Run stopped by user.", finalStatus = "CANCELLED") {
    const runState = currentRun;
    if (!runState) return;
    currentRun = null;
    waitingForInput = false;
    typedInput = "";
    window.clearTimeout(runState.timeout);
    window.clearTimeout(runState.idleTimeout);
    runState.controller.abort(new Error(message));
    run.disabled = false;
    cancel.disabled = true;
    status.textContent = finalStatus;
    writeTerminalOutput(`${hasOutputContent ? "\r\n" : ""}${message}\r\n`);
  }

  function startRunWatchdog(runState) {
    runState.activeStartedAt = Date.now();
    runState.timeout = window.setTimeout(() => {
      if (currentRun === runState) cancelCurrentRun(`Active execution exceeded ${RUN_TIMEOUT_MS / 1000} seconds.`, "TIMEOUT");
    }, runState.remainingExecutionMs);
  }

  function pauseRunWatchdog(runState) {
    if (runState.waitingForInput) return;
    window.clearTimeout(runState.timeout);
    runState.timeout = null;
    runState.remainingExecutionMs = Math.max(0, runState.remainingExecutionMs - (Date.now() - runState.activeStartedAt));
    runState.waitingForInput = true;
    waitingForInput = true;
    status.textContent = "WAITING FOR INPUT";
    runState.idleTimeout = window.setTimeout(() => {
      if (currentRun === runState) cancelCurrentRun("Terminal input idle timeout reached.", "INPUT TIMEOUT");
    }, INPUT_IDLE_TIMEOUT_MS);
    terminal?.focus();
  }

  function resumeRunWatchdog(runState) {
    if (currentRun !== runState) return;
    window.clearTimeout(runState.idleTimeout);
    runState.idleTimeout = null;
    runState.waitingForInput = false;
    waitingForInput = false;
    startRunWatchdog(runState);
    status.textContent = "RUNNING";
  }

  async function runInSandbox(code, runnerLanguage, signal, runState) {
    if (signal.aborted) return Promise.reject(signal.reason || new Error("Run cancelled."));
    const workerUrl = new URL("/code-lab-worker.js?v=worker-3", window.location.href);

    return new Promise((resolve, reject) => {
      let finished = false;
      let worker = null;
      const finish = (error, result = {}) => {
        if (finished) return;
        finished = true;
        signal.removeEventListener("abort", onAbort);
        worker?.removeEventListener("message", onMessage);
        worker?.removeEventListener("error", onError);
        worker?.removeEventListener("messageerror", onMessageError);
        worker?.terminate();
        runState.worker = null;
        if (error) reject(error);
        else resolve(result);
      };
      const onAbort = () => finish(signal.reason instanceof Error ? signal.reason : new Error("Run cancelled."));
      const onMessage = ({ data }) => {
        if (data?.runId !== runState.id || currentRun?.id !== runState.id) return;
        if (data.kind === "pyodide-script-loading") {
          status.textContent = "LOADING PYTHON";
          return;
        }
        if (data.kind === "runtime-ready") {
          status.textContent = "RUNNING";
          return;
        }
        if (data.kind === "stdin-wait") {
          if (!terminal) {
            finish(new Error("Interactive terminal failed to load; input is unavailable."));
            return;
          }
          if (data.prompt) appendOutput(`${data.prompt}`, runState.id);
          pauseRunWatchdog(runState);
          return;
        }
        if (data.kind === "output") {
          if (appendOutput(data.text ?? "", runState.id)) {
            appendTruncationNotice();
            finish(null, { truncated: true });
          }
          return;
        }
        if (data.kind === "output-limit") {
          appendTruncationNotice();
          finish(null, { truncated: true });
          return;
        }
        if (data.kind === "error") {
          const text = formatExecutionError(data.text, runnerLanguage);
          markExecutionError(text, data.line);
          const error = new Error(text);
          if (runnerLanguage === "python") error.executionOutput = text;
          finish(error);
          return;
        }
        if (data.kind === "complete") finish();
      };
      const onError = (event) => {
        const workerError = event.error;
        const detail = workerError && typeof workerError === "object"
          ? `${workerError.name || "Worker error"}: ${workerError.message || String(workerError)} ${workerError.stack || ""}`
          : [event.message, event.filename, event.lineno ? String(event.lineno) : ""].filter(Boolean).join(" ") || "Worker script failed to load; check same-origin asset and CSP headers.";
        finish(new Error(detail.trim()));
      };
      const onMessageError = () => finish(new Error("The code worker returned an invalid message."));
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        worker = new Worker(workerUrl, { name: `itclub-${runnerLanguage}-${runState.id}` });
        runState.worker = worker;
        worker.addEventListener("message", onMessage);
        worker.addEventListener("error", onError);
        worker.addEventListener("messageerror", onMessageError);
        worker.postMessage({
          kind: "run",
          runId: runState.id,
          language: runnerLanguage,
          code,
          stdinBuffer: runState.stdinBuffer,
          pyodideBaseUrl: PYODIDE_BASE_URL,
          sqljsBaseUrl: SQLJS_BASE_URL,
          typescriptBaseUrl: TYPESCRIPT_BASE_URL,
          phpBaseUrl: PHP_BASE_URL,
          webrBaseUrl: WEBR_BASE_URL,
          rubyBaseUrl: RUBY_BASE_URL,
          rubyWasiBaseUrl: RUBY_WASI_BASE_URL,
          wasiShimBaseUrl: WASI_SHIM_BASE_URL,
          javaBaseUrl: JAVA_BASE_URL,
          javaTeavmBaseUrl: JAVA_TEAVM_BASE_URL,
        });
        status.textContent = runnerLanguage === "python" ? "LOADING PYTHON" : "RUNNING";
      } catch (error) {
        finish(error instanceof Error ? error : new Error("The isolated code worker could not start."));
      }
    });
  }

  function runInDocker(code, signal, runState) {
    return new Promise((resolve, reject) => {
      const endpoint = new URL("/api/local/code-lab/run", window.location.href);
      endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(endpoint);
      runState.websocket = socket;
      let finished = false;
      const finish = (error, result = {}) => {
        if (finished) return;
        finished = true;
        signal.removeEventListener("abort", onAbort);
        window.clearTimeout(connectTimeout);
        runState.websocket = null;
        runState.acceptingInput = false;
        if (socket.readyState === WebSocket.OPEN) socket.close();
        else if (socket.readyState === WebSocket.CONNECTING) socket.addEventListener("open", () => socket.close(), { once: true });
        if (error) reject(error);
        else resolve(result);
      };
      const onAbort = () => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ kind: "cancel" }));
        finish(signal.reason instanceof Error ? signal.reason : new Error("Run cancelled."));
      };
      const connectTimeout = window.setTimeout(() => finish(new Error("Docker execution service did not connect.")), 10_000);
      signal.addEventListener("abort", onAbort, { once: true });
      socket.addEventListener("open", () => {
        if (finished) return;
        runState.acceptingInput = true;
        terminal?.focus();
        socket.send(JSON.stringify({ kind: "run", language, code }));
      }, { once: true });
      socket.addEventListener("message", ({ data }) => {
        let message;
        try { message = JSON.parse(data); } catch { finish(new Error("Docker execution service sent an invalid response.")); return; }
        if (message.kind === "started") {
          status.textContent = "RUNNING IN DOCKER";
        } else if (message.kind === "output") {
          if (appendOutput(message.text ?? "", runState.id)) {
            appendTruncationNotice();
            socket.send(JSON.stringify({ kind: "cancel" }));
            finish(null, { truncated: true });
          }
        } else if (message.kind === "output-limit") {
          appendTruncationNotice();
          finish(null, { truncated: true });
        } else if (message.kind === "error") {
          finish(new Error(String(message.text || "Docker execution failed.")));
        } else if (message.kind === "complete") {
          finish(null, { error: message.exitCode !== 0 });
        }
      });
      socket.addEventListener("error", () => finish(new Error("Docker execution WebSocket failed.")), { once: true });
      socket.addEventListener("close", (event) => {
        if (!finished) finish(new Error(event.reason || `Docker execution closed (${event.code}).`));
      }, { once: true });
    });
  }

  function boundedResultText(text) {
    const value = String(text || "");
    if (value.length <= MAX_OUTPUT_CHARACTERS) return { text: value, truncated: false };
    return { text: `${value.slice(0, MAX_OUTPUT_CHARACTERS)}${OUTPUT_TRUNCATION_NOTICE}`, truncated: true };
  }

  async function execute() {
    if (currentRun) cancelCurrentRun("Run stopped because a newer run started.", "CANCELLED");
    switchCodeLabTab("output");
    showTerminalOutput();
    capturedOutputLength = 0;
    const code = getSource();
    monacoApi?.editor.setModelMarkers(monacoEditor?.getModel(), "code-lab", []);
    if (new TextEncoder().encode(code).byteLength > MAX_SOURCE_BYTES) {
      writeTerminalOutput("Execution error: source is limited to 1 MB.\r\n");
      status.textContent = "ERROR";
      return;
    }
    if (containerLanguages.has(language) && new TextEncoder().encode(code).byteLength > 100_000) {
      writeTerminalOutput("Execution error: Docker source is limited to 100 KB.\r\n");
      status.textContent = "ERROR";
      return;
    }
    status.textContent = "RUNNING";
    run.disabled = true;
    cancel.disabled = false;
    const controller = new AbortController();
    const runState = {
      id: ++currentRunId,
      controller,
      timeout: null,
      idleTimeout: null,
      remainingExecutionMs: RUN_TIMEOUT_MS,
      activeStartedAt: Date.now(),
      waitingForInput: false,
      inputBytes: 0,
      inputTransport: language === "R" ? "message" : "shared",
      stdinBuffer: createStdinBuffer(),
    };
    currentRun = runState;
    startRunWatchdog(runState);

    try {
      if (language !== "HTML") {
        status.textContent = "LOADING TERMINAL";
        await loadTerminal();
        if (currentRun !== runState) return;
      }
      let result = { text: "", error: false, truncated: false };
      if (browserLanguages.has(language)) {
        if (language === "Python") status.textContent = "LOADING PYTHON";
        result = await runInSandbox(code, language.toLowerCase(), controller.signal, runState);
      } else if (containerLanguages.has(language)) {
        if (!verifiedContainerLanguages.has(language)) {
          result.unavailable = true;
          result.text = `${language} is disabled until its pinned Docker image passes the real Hello World and input smoke tests.`;
        } else {
          runState.acceptingInput = true;
          result = await runInDocker(code, controller.signal, runState);
        }
      } else if (language === "HTML") {
        showPreview(buildHtmlPreview(code));
        result.visual = true;
      } else {
        result.text = `${language} execution is unavailable; this local-only Code Lab has no runtime for that language.`;
        result.unavailable = true;
      }

      if (currentRun !== runState) return;
      if (result.text) {
        const bounded = boundedResultText(result.text);
        writeTerminalOutput(bounded.text);
        result.truncated = result.truncated || bounded.truncated;
      }
      if (!hasOutputContent && !result.visual) writeTerminalOutput("Program finished (no output).\r\n");
      status.textContent = result.error ? "ERROR" : result.unavailable ? "UNAVAILABLE" : result.truncated ? "OUTPUT LIMIT" : result.visual ? "PREVIEW" : "COMPLETED";
    } catch (error) {
      if (currentRun !== runState) return;
      const detail = error instanceof Error && typeof error.executionOutput === "string" ? error.executionOutput : `Execution error: ${error instanceof Error ? error.stack || error.message : String(error)}`;
      if (hasOutputContent) writeTerminalOutput("\r\n");
      writeTerminalOutput(detail.slice(0, 20_000));
      status.textContent = "ERROR";
    } finally {
      if (currentRun === runState) {
        window.clearTimeout(runState.timeout);
        window.clearTimeout(runState.idleTimeout);
        currentRun = null;
        waitingForInput = false;
        typedInput = "";
        run.disabled = false;
        cancel.disabled = true;
      }
    }
  }

  editor.addEventListener("input", updateLineNumbers);
  editor.addEventListener("keyup", updateLineNumbers);
  editor.addEventListener("click", updateLineNumbers);
  editor.addEventListener("select", updateLineNumbers);
  editor.addEventListener("scroll", scheduleLineNumberUpdate, { passive: true });
  updateLineNumbers();

  editor.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      execute();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveLocally();
      return;
    }
    const pairs = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const value = editor.value;
    if (event.key === "Tab") {
      event.preventDefault();
      editor.setRangeText("    ", start, end, "end");
      updateLineNumbers();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const line = value.slice(0, start).split("\n").pop() || "";
      const indent = (line.match(/^\s*/) || [""])[0];
      const extra = /[([{]\s*$/.test(line) ? "    " : "";
      editor.setRangeText(`\n${indent}${extra}`, start, end, "end");
      updateLineNumbers();
      return;
    }
    if (pairs[event.key]) {
      if (start === end && value[start] === pairs[event.key]) {
        event.preventDefault();
        editor.setSelectionRange(start + 1, start + 1);
        updateLineNumbers();
        return;
      }
      event.preventDefault();
      editor.setRangeText(`${event.key}${value.slice(start, end)}${pairs[event.key]}`, start, end, "select");
      if (start === end) editor.setSelectionRange(start + 1, start + 1);
      else editor.setSelectionRange(start + 1, start + 1 + (end - start));
      updateLineNumbers();
      return;
    }
    if (event.key === "Backspace" && start === end && pairs[value[start - 1]] === value[start]) {
      event.preventDefault();
      editor.setRangeText("", start - 1, start + 1, "end");
      updateLineNumbers();
    }
  });

  document.querySelectorAll(".language-card").forEach((card) => card.addEventListener("click", () => {
    if (currentRun) cancelCurrentRun("Run stopped because the language changed.", "CANCELLED");
    document.querySelectorAll(".language-card").forEach((item) => item.classList.remove("active"));
    card.classList.add("active");
    language = card.dataset.language;
    title.textContent = language;
    let saved = null;
    try { saved = localStorage.getItem(`itclub-programs-code:${language}`); } catch { saved = null; }
    setSource(card.dataset.code || saved || starters[language] || "");
    updateMonacoLanguage();
    showTerminalOutput();
    writeTerminalOutput(`Ready to run your ${language} program.\r\n`);
    status.textContent = localLanguages.has(language) || verifiedContainerLanguages.has(language) ? "READY" : "UNAVAILABLE";
  }));

  editorTab.addEventListener("click", () => {
    switchCodeLabTab("editor");
    void loadMonaco().then(() => { status.textContent = "READY · Monaco editor loaded"; }).catch(() => { status.textContent = "READY · basic editor fallback"; });
  });
  outputTab.addEventListener("click", () => {
    switchCodeLabTab("output");
    void loadTerminal();
  });
  editorTab.setAttribute("aria-selected", "true");
  outputTab.setAttribute("aria-selected", "false");
  editorTab.tabIndex = 0;
  outputTab.tabIndex = -1;

  if (copy) copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(getSource());
      copy.textContent = "Copied";
      window.setTimeout(() => { copy.textContent = "Copy"; }, 1400);
    } catch {
      switchCodeLabTab("output");
      writeTerminalOutput("Clipboard access is unavailable in this browser.\r\n");
    }
  });

  clear.addEventListener("click", () => {
    if (currentRun) cancelCurrentRun("Run stopped because output was cleared.", "CANCELLED");
    terminalOutputBuffer = "";
    capturedOutputLength = 0;
    hasOutputContent = false;
    if (terminal) terminal.clear();
    else terminalHost.textContent = "";
    previewHost.replaceChildren();
    previewHost.hidden = true;
    terminalHost.hidden = false;
    if (!currentRun) writeTerminalOutput("Output cleared.\r\n");
  });

  cancel.addEventListener("click", () => cancelCurrentRun());
  format.addEventListener("click", () => {
    if (monacoEditor) {
      monacoEditor.getAction("editor.action.formatDocument")?.run();
      monacoEditor.focus();
    } else {
      status.textContent = "LOADING EDITOR";
      void loadMonaco().then(() => {
        monacoEditor?.getAction("editor.action.formatDocument")?.run();
        monacoEditor?.focus();
      }).catch(() => { status.textContent = "Format is unavailable; the basic editor remains ready."; });
    }
  });
  run.disabled = false;
  run.addEventListener("click", execute);

  const first = document.querySelector('.language-card[data-language="Python"]');
  if (first) {
    first.classList.add("active");
    title.textContent = "Python";
    try {
      const saved = localStorage.getItem("itclub-programs-code:Python");
      if (saved !== null) editor.value = saved;
    } catch {}
  }

  const warmMonaco = () => {
    void loadMonaco().then(() => { status.textContent = "READY · Monaco editor loaded"; }).catch(() => { status.textContent = "READY · basic editor fallback"; });
  };
  editor.addEventListener("pointerenter", warmMonaco, { once: true });
  editor.addEventListener("focus", warmMonaco, { once: true });
})();