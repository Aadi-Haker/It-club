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
  const MAX_TERMINAL_LINE_BYTES = 65_536;
  const STDIN_HEADER_BYTES = 16;
  const RUN_TIMEOUT_MS = 120_000;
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
  const CLANG_BASE_URL = new URL("/assets/vendor/yowasp-clang/21.1.4-3/", window.location.href).href;
  const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"]);
  const browserLanguages = new Set(["Python", "JavaScript", "SQL", "Java", "C", "TypeScript", "PHP", "R", "Ruby"]);
  const containerLanguages = new Set(["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"]);
  const languageSlugs = {
    Python: "python", JavaScript: "javascript", SQL: "sql", HTML: "html", Java: "java", C: "c", "C++": "cpp",
    "C#": "csharp", PHP: "php", Swift: "swift", Kotlin: "kotlin", TypeScript: "typescript", Go: "go", Rust: "rust",
    Scala: "scala", Dart: "dart", R: "r", Ruby: "ruby",
  };
  const languageFileNames = {
    Python: "main.py", JavaScript: "index.js", SQL: "query.sql", HTML: "index.html", Java: "Main.java", C: "main.c",
    "C++": "main.cpp", "C#": "main.cs", PHP: "index.php", Swift: "main.swift", Kotlin: "main.kt", TypeScript: "index.ts",
    Go: "main.go", Rust: "main.rs", Scala: "Main.scala", Dart: "main.dart", R: "main.r", Ruby: "main.rb",
  };
  const languageCardTitles = {
    Python: "Python Editor", JavaScript: "JavaScript Editor", SQL: "SQL Editor", HTML: "HTML Editor",
    Java: "Java Compiler", C: "C Compiler", "C++": "C++ Compiler", "C#": "C# Compiler", PHP: "PHP Editor",
    Swift: "Swift Compiler", Kotlin: "Kotlin Compiler", TypeScript: "TypeScript Compiler", Go: "Go Compiler",
    Rust: "Rust Compiler", Scala: "Scala Compiler", Dart: "Dart Compiler", R: "R Editor", Ruby: "Ruby Compiler",
  };
  const C_PROJECT_FILES_STORAGE_KEY = "itclub-programs-c-project-files-v1";
  const C_PROJECT_FILE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*\.(?:c|h)$/;
  const cProjectFiles = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(C_PROJECT_FILES_STORAGE_KEY) || "{}");
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
      return Object.fromEntries(Object.entries(saved).filter(([name, value]) => name !== "main.c" && C_PROJECT_FILE_NAME_PATTERN.test(name) && typeof value === "string"));
    } catch {
      return {};
    }
  })();
  const languageLogoMarkup = {
    Python: '<path fill="#3776AB" d="M24 3.5c-8.8 0-8.5 3.8-8.5 3.8v5.3h9.7v1.6H11.7S5.2 13.5 5.2 23s5.7 9 5.7 9h3.4v-4.7s-.2-5.2 5-5.2h8.4s4.6.1 4.6-4.6V8.7s.7-5.2-8.3-5.2z"/><circle cx="20.2" cy="8.5" r="1.5" fill="#fff"/><path fill="#FFD43B" d="M24 44.5c8.8 0 8.5-3.8 8.5-3.8v-5.3h-9.7v-1.6h13.5s6.5.7 6.5-8.8-5.7-9-5.7-9h-3.4v4.7s.2 5.2-5 5.2h-8.4s-4.6-.1-4.6 4.6v8.8s-.7 5.2 8.3 5.2z"/><circle cx="27.8" cy="39.5" r="1.5" fill="#fff"/>',
    JavaScript: '<path fill="#F7DF1E" d="M7 4h34l-3.1 36L24 45 10.1 40z"/><text x="24" y="32" fill="#242424" font-family="Arial,sans-serif" font-size="14" font-weight="800" text-anchor="middle">JS</text>',
    SQL: '<path fill="#1769AA" d="M7 11c0-4 7.6-7 17-7s17 3 17 7v26c0 4-7.6 7-17 7S7 41 7 37z"/><ellipse cx="24" cy="11" rx="17" ry="7" fill="#4DA8DA"/><path d="M7 20c0 4 7.6 7 17 7s17-3 17-7M7 29c0 4 7.6 7 17 7s17-3 17-7" fill="none" stroke="#D9F0FF" stroke-width="2.5"/>',
    Java: '<path d="M18 12c5-4 9-5 4-10M25 14c6-5 8-7 4-11M30 15c5-4 6-6 3-9" fill="none" stroke="#E76F00" stroke-linecap="round" stroke-width="2.5"/><path fill="#5382A1" d="M10 24h25l-3 12c-.5 2-2 3-4 3H17c-2 0-3.5-1-4-3z"/><path d="M35 26h3c4 0 4 8-3 8M13 42c6 3 16 3 22 0" fill="none" stroke="#5382A1" stroke-linecap="round" stroke-width="2.5"/>',
    HTML: '<path fill="#E44D26" d="M7 3h34l-3.1 36L24 45 10.1 39z"/><path fill="#F16529" d="M24 6h13l-2.6 30L24 40z"/><path fill="#fff" d="M14 13h20l-.6 5H20l.4 4h12.5l-1.2 12L24 37l-7.8-3-.5-6h5l.2 2.5 3.2 1 3.1-1 .3-3.5H16z"/>',
    C: '<path fill="#283593" d="M24 3 42 13v22L24 45 6 35V13z"/><text x="24" y="32" fill="#fff" font-family="Arial,sans-serif" font-size="23" font-weight="800" text-anchor="middle">C</text>',
    "C++": '<path fill="#00599C" d="M24 3 42 13v22L24 45 6 35V13z"/><text x="24" y="29" fill="#fff" font-family="Arial,sans-serif" font-size="16" font-weight="800" text-anchor="middle">C++</text>',
    "C#": '<path fill="#68217A" d="M24 3 42 13v22L24 45 6 35V13z"/><text x="24" y="30" fill="#fff" font-family="Arial,sans-serif" font-size="16" font-weight="800" text-anchor="middle">C#</text>',
    PHP: '<ellipse cx="24" cy="24" rx="21" ry="14" fill="#777BB3"/><text x="24" y="29" fill="#fff" font-family="Arial,sans-serif" font-size="15" font-weight="800" font-style="italic" text-anchor="middle">php</text>',
    Swift: '<path fill="#F05138" d="M7 8c7 5 12 9 18 11-4-4-7-8-9-12 6 6 13 12 23 14-1 6-4 10-9 12-6 3-13 2-20-2 6 1 11 1 15-1C17 28 11 21 7 8zm25 23c4 2 7 5 8 9-6-4-12-5-18-3 5-4 7-5 10-6z"/>',
    Kotlin: '<path fill="#7F52FF" d="M7 7h34L24 24 7 41z"/><path fill="#0095D5" d="M7 7v34l17-17z"/><path fill="#E44857" d="M24 24 41 41H7z"/>',
    TypeScript: '<path fill="#3178C6" d="M7 4h34v34L24 45 7 38z"/><text x="24" y="30" fill="#fff" font-family="Arial,sans-serif" font-size="14" font-weight="800" text-anchor="middle">TS</text>',
    Go: '<ellipse cx="24" cy="27" rx="15" ry="16" fill="#00ADD8"/><ellipse cx="18" cy="20" rx="4.5" ry="5" fill="#fff"/><ellipse cx="30" cy="20" rx="4.5" ry="5" fill="#fff"/><circle cx="19" cy="21" r="1.7" fill="#153B50"/><circle cx="29" cy="21" r="1.7" fill="#153B50"/><path d="M20 31h8l-1 5h-6z" fill="#fff"/><path d="M9 29H4m35 0h5" stroke="#00ADD8" stroke-linecap="round" stroke-width="3"/>',
    Rust: '<path fill="#DEA584" d="M24 4a4 4 0 0 1 4 3l3 1 3-1a4 4 0 0 1 5 5l-1 3 2 3a4 4 0 0 1 0 6l-2 3 1 3a4 4 0 0 1-5 5l-3-1-3 2a4 4 0 0 1-6 0l-3-2-3 1a4 4 0 0 1-5-5l1-3-2-3a4 4 0 0 1 0-6l2-3-1-3a4 4 0 0 1 5-5l3 1 3-2a4 4 0 0 1 2-1z"/><circle cx="24" cy="24" r="10" fill="#fff"/><circle cx="20" cy="22" r="1.5" fill="#333"/><circle cx="28" cy="22" r="1.5" fill="#333"/><path d="M20 28q4 4 8 0" fill="none" stroke="#333" stroke-linecap="round" stroke-width="1.8"/>',
    Scala: '<path fill="#DC322F" d="M10 8c9-4 19-4 28 0v7c-9-4-19-4-28 0zm0 12c9-4 19-4 28 0v7c-9-4-19-4-28 0zm0 12c9-4 19-4 28 0v7c-9-4-19-4-28 0z"/>',
    Dart: '<path fill="#0175C2" d="M8 7h15L40 24 25 41 8 24z"/><path fill="#13B9FD" d="M8 7v17l17 17V24z"/><path fill="#00A5E6" d="M23 7h17v17z"/>',
    R: '<circle cx="24" cy="24" r="21" fill="#276DC3"/><text x="24" y="32" fill="#fff" font-family="Arial,sans-serif" font-size="25" font-weight="800" font-style="italic" text-anchor="middle">R</text>',
    Ruby: '<path fill="#CC342D" d="M24 4 43 14 38 34 24 44 10 34 5 14z"/><path fill="#EF7B72" d="M24 4 14 15h20z"/><path fill="#A92320" d="m14 15 10 29-14-10-5-20z"/><path fill="#D84A43" d="m34 15-10 29 14-10 5-20z"/><path fill="#F5A29B" d="M14 15h20L24 44z"/>',
  };
  function createLanguageLogo(languageName) {
    const logo = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    logo.classList.add("language-logo");
    logo.setAttribute("viewBox", "0 0 48 48");
    logo.setAttribute("aria-hidden", "true");
    logo.setAttribute("focusable", "false");
    logo.dataset.language = languageName;
    logo.innerHTML = languageLogoMarkup[languageName] || "";
    return logo;
  }
  const editorLanguages = new Set(["Python", "JavaScript", "SQL", "HTML", "PHP", "R"]);
  const verifiedContainerLanguages = new Set();
  let containerStatusKnown = false;
  let containerStatusResponseValid = false;
  let containerDockerAvailable = false;
  let containerDockerMessage = "Docker status has not been checked yet.";
  let containerLanguageStatuses = {};
  let containerStatusRequest = null;
  let containerStatusTimer = null;
  let cBrowserRuntimeKnown = false;
  let cBrowserRuntimeReady = false;
  let cBrowserRuntimeError = "The local Clang WASM package has not been checked yet.";
  let cBrowserRuntimeCheck = null;
  let javaBrowserRuntimeKnown = false;
  let javaBrowserRuntimeReady = false;
  let javaBrowserRuntimeError = "The local Java WASM package has not been checked yet.";
  let javaBrowserRuntimeCheck = null;
  let language = "Python";
  let currentRun = null;
  let currentRunId = 0;
  let capturedOutputLength = 0;
  let terminalOutputBuffer = "";
  let outputMode = "console";
  let hasOutputContent = false;
  let terminal = null;
  let shellTerminal = null;
  let shellTerminalSessionId = createShellTerminalSessionId();
  let shellTerminalLoadPromise = null;
  let shellTerminalController = null;
  let shellTerminalInput = "";
  let shellTerminalRunning = false;
  let terminalLoadFailed = false;
  let monacoApi = null;
  let monacoEditor = null;
  let waitingForInput = false;
  let typedInput = "";
  let previewScriptUrls = [];
  let terminalLoadPromise = null;
  let monacoLoadPromise = null;

  function createShellTerminalSessionId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
      const random = Math.random() * 16 | 0;
      return (character === "x" ? random : (random & 3) | 8).toString(16);
    });
  }

  function getShellTerminalSessionId() {
    try {
      const saved = sessionStorage.getItem("itclub-code-lab-terminal-session");
      if (saved && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved)) return saved;
      const id = createShellTerminalSessionId();
      sessionStorage.setItem("itclub-code-lab-terminal-session", id);
      return id;
    } catch {
      return createShellTerminalSessionId();
    }
  }

  shellTerminalSessionId = getShellTerminalSessionId();

  const output = document.createElement("div");
  output.id = "codeOutput";
  output.className = "code-output code-output-panel";
  output.setAttribute("role", "region");
  output.setAttribute("aria-label", "Program output terminal");
  output.setAttribute("aria-live", "polite");
  originalOutput.replaceWith(output);

  const outputLog = document.createElement("pre");
  outputLog.className = "code-output-log";
  outputLog.setAttribute("aria-label", "Program stdout and stderr");
  outputLog.setAttribute("aria-live", "polite");
  const terminalHost = document.createElement("div");
  terminalHost.className = "code-output-terminal";
  terminalHost.setAttribute("aria-label", "Interactive program terminal");
  terminalHost.hidden = true;
  const shellTerminalPanel = document.createElement("div");
  shellTerminalPanel.className = "code-lab-shell-terminal-panel";
  shellTerminalPanel.hidden = true;
  const shellTerminalBanner = document.createElement("div");
  shellTerminalBanner.className = "code-lab-terminal-banner";
  shellTerminalBanner.innerHTML = '<strong>Python · Isolated Docker</strong><span>Commands use a restricted local container, never a public shell. Packages persist only in this session; host audio is unavailable, and pyttsx3 may need espeak.</span>';
  const shellTerminalHost = document.createElement("div");
  shellTerminalHost.className = "code-lab-shell-terminal";
  shellTerminalHost.setAttribute("role", "region");
  shellTerminalHost.setAttribute("aria-label", "Interactive isolated Python terminal");
  shellTerminalPanel.append(shellTerminalBanner, shellTerminalHost);
  shellTerminalHost.hidden = true;
  const previewHost = document.createElement("div");
  previewHost.className = "code-preview-host";
  previewHost.hidden = true;
  output.append(outputLog, terminalHost, shellTerminalPanel, previewHost);
  terminalOutputBuffer = originalOutput.textContent || "Your output will appear here.\r\n";
  outputLog.textContent = terminalOutputBuffer;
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
  editorPanel.className = "code-editor-panel";
  editorPanel.id = "codeEditorPanel";
  editorPanel.setAttribute("role", "tabpanel");
  editorPanel.setAttribute("aria-labelledby", editorTab.id);
  editorShell.id = "codeEditorPanelContent";
  editorShell.setAttribute("role", "presentation");
  const outputPanel = document.createElement("div");
  outputPanel.className = "code-output-panel-container";
  outputPanel.id = "codeOutputPanel";
  outputPanel.setAttribute("role", "tabpanel");
  outputPanel.setAttribute("aria-labelledby", outputTab.id);
  outputPanel.append(outputHeading, output);
  const editorCard = editorShell.parentElement;
  editorCard.classList.add("code-lab-ide-card");
  const fileTab = document.createElement("div");
  fileTab.className = "code-lab-file-tab";
  fileTab.setAttribute("role", "tab");
  fileTab.id = "codeLabFileTab";
  fileTab.textContent = "main.py";
  const cProjectFilesBar = document.createElement("div");
  cProjectFilesBar.className = "code-lab-c-project-files";
  cProjectFilesBar.hidden = true;
  const cProjectFilesInput = document.createElement("input");
  cProjectFilesInput.id = "codeLabCFiles";
  cProjectFilesInput.type = "file";
  cProjectFilesInput.multiple = true;
  cProjectFilesInput.accept = ".c,.h,text/x-c,text/x-chdr";
  cProjectFilesInput.hidden = true;
  const cProjectFilesButton = document.createElement("button");
  cProjectFilesButton.type = "button";
  cProjectFilesButton.className = "code-lab-c-files-add";
  cProjectFilesButton.textContent = "Add .c / .h files";
  cProjectFilesButton.addEventListener("click", () => cProjectFilesInput.click());
  const cProjectFilesClear = document.createElement("button");
  cProjectFilesClear.type = "button";
  cProjectFilesClear.className = "code-lab-c-files-clear";
  cProjectFilesClear.textContent = "Remove project files";
  cProjectFilesClear.addEventListener("click", clearCProjectFiles);
  const cProjectFilesSummary = document.createElement("span");
  cProjectFilesSummary.className = "code-lab-c-files-summary";
  cProjectFilesBar.append(cProjectFilesButton, cProjectFilesClear, cProjectFilesSummary, cProjectFilesInput);
  cProjectFilesInput.addEventListener("change", () => { void importCProjectFiles(cProjectFilesInput.files); });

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
  const outputModeTabs = document.createElement("div");
  outputModeTabs.className = "code-output-mode-tabs";
  outputModeTabs.setAttribute("role", "tablist");
  outputModeTabs.setAttribute("aria-label", "Output panel view");
  const programOutputTab = document.createElement("button");
  programOutputTab.className = "code-output-mode-tab";
  programOutputTab.type = "button";
  programOutputTab.setAttribute("role", "tab");
  programOutputTab.setAttribute("aria-label", "Program output");
  programOutputTab.textContent = "Output";
  const consoleTab = document.createElement("button");
  consoleTab.className = "code-output-mode-tab";
  consoleTab.type = "button";
  consoleTab.setAttribute("role", "tab");
  consoleTab.textContent = "Shell / Console";
  const terminalTab = document.createElement("button");
  terminalTab.className = "code-output-mode-tab";
  terminalTab.type = "button";
  terminalTab.setAttribute("role", "tab");
  terminalTab.textContent = "Terminal";
  terminalTab.setAttribute("aria-keyshortcuts", "Control+Backquote Meta+Backquote");
  outputModeTabs.append(programOutputTab, consoleTab, terminalTab);
  outputHeading.insertBefore(outputModeTabs, status);
  outputHeading.insertBefore(clear, status);
  const restartTerminal = document.createElement("button");
  restartTerminal.type = "button";
  restartTerminal.className = "code-output-action code-lab-terminal-restart";
  restartTerminal.textContent = "Restart";
  restartTerminal.setAttribute("aria-label", "Clear and restart terminal session");
  restartTerminal.hidden = true;
  outputHeading.insertBefore(restartTerminal, status);
  editorCard.insertBefore(editorPanel, editorShell);
  editorPanel.append(fileTab, cProjectFilesBar, editorShell);
  editorCard.append(outputPanel);
  const splitter = document.createElement("div");
  splitter.className = "code-lab-splitter";
  splitter.setAttribute("role", "separator");
  splitter.setAttribute("aria-label", "Resize editor and output panels");
  splitter.setAttribute("aria-orientation", "vertical");
  splitter.setAttribute("aria-valuemin", "30");
  splitter.setAttribute("aria-valuemax", "70");
  splitter.setAttribute("aria-valuenow", "55");
  splitter.tabIndex = 0;
  editorCard.append(splitter);
  editorPanel.hidden = false;
  outputPanel.hidden = true;

  const languagePanel = document.querySelector(".language-panel");
  const codeLabLayout = document.querySelector(".code-lab-workspace, .code-lab-layout");
  codeLabLayout?.classList.add("code-lab-layout");
  const appHeader = document.createElement("header");
  appHeader.className = "code-lab-ide-header";
  appHeader.hidden = true;
  appHeader.innerHTML = '<div class="code-lab-ide-brand"><img class="code-lab-brand-logo" src="assets/logo.png" alt=""><strong>IT Club</strong></div>';
  const siteThemeToggle = document.getElementById("themeToggle");
  const workspaceThemeToggle = document.createElement("button");
  workspaceThemeToggle.className = "theme-toggle code-lab-theme-toggle";
  workspaceThemeToggle.type = "button";
  workspaceThemeToggle.title = "Switch Theme";
  workspaceThemeToggle.setAttribute("aria-label", "Toggle Light/Dark Theme");
  workspaceThemeToggle.innerHTML = siteThemeToggle?.innerHTML || "◐";
  workspaceThemeToggle.addEventListener("click", () => siteThemeToggle?.click());
  const backToHub = document.createElement("button");
  backToHub.className = "code-lab-back-button";
  backToHub.type = "button";
  backToHub.textContent = "All Languages";
  backToHub.setAttribute("aria-label", "All Languages");
  const workspaceTitle = document.createElement("h1");
  workspaceTitle.className = "code-lab-workspace-title";
  workspaceTitle.id = "codeLabWorkspaceTitle";
  const runtimeBadge = document.createElement("span");
  runtimeBadge.className = "code-lab-runtime-status";
  runtimeBadge.setAttribute("role", "status");
  const paneTabs = document.createElement("div");
  paneTabs.className = "code-lab-pane-tabs";
  paneTabs.append(editorTabList);
  const appActions = document.createElement("div");
  appActions.className = "code-lab-ide-actions";
  for (const action of [copy, format, cancel, run]) {
    if (action) appActions.append(action);
  }
  run.textContent = "▶ Run";
  appHeader.append(backToHub, workspaceTitle, runtimeBadge, paneTabs, workspaceThemeToggle, appActions);
  if (codeLabLayout?.parentElement) codeLabLayout.parentElement.insertBefore(appHeader, codeLabLayout);
  if (languagePanel) {
    const languageHeading = languagePanel.querySelector("h2");
    if (languageHeading) languageHeading.textContent = "Choose a language";
    const searchLabel = document.createElement("label");
    searchLabel.className = "code-lab-language-search";
    searchLabel.htmlFor = "codeLabLanguageSearch";
    searchLabel.textContent = "Search languages";
    const searchInput = document.createElement("input");
    searchInput.className = "code-lab-language-search-input";
    searchInput.id = "codeLabLanguageSearch";
    searchInput.type = "search";
    searchInput.placeholder = "Try Python or SQL";
    searchInput.autocomplete = "off";
    searchInput.setAttribute("aria-label", "Search languages");
    const languageGrid = languagePanel.querySelector(".language-grid");
    languageGrid?.before(searchLabel, searchInput);
    searchInput.addEventListener("input", () => {
      const query = searchInput.value.trim().toLowerCase();
      for (const card of document.querySelectorAll(".language-card")) {
        card.hidden = !card.dataset.language.toLowerCase().includes(query);
      }
    });
  }
  document.body.classList.add("code-lab-hub-mode");

  document.querySelector(".editor-note")?.remove();
  document.getElementById("codeLabPrivacyNotice")?.remove();

  document.querySelectorAll(".language-card").forEach((card) => {
    const cardLanguage = card.dataset.language;
    const cardTitle = document.createElement("strong");
    cardTitle.textContent = languageCardTitles[cardLanguage] || cardLanguage;
    card.replaceChildren(createLanguageLogo(cardLanguage), cardTitle);
    card.title = cardLanguage;
    card.setAttribute("aria-label", `Open ${cardTitle.textContent}`);
    if (browserLanguages.has(cardLanguage)) {
      return;
    }
    if (cardLanguage === "HTML") {
      return;
    }
    if (localLanguages.has(cardLanguage)) return;
    card.classList.add("language-unavailable");
  });

  function applyContainerLanguageStatus(statusData) {
    const languageStates = statusData?.languages || {};
    const dockerAvailable = statusData?.dockerAvailable === true;
    containerStatusKnown = true;
    containerStatusResponseValid = typeof statusData?.dockerAvailable === "boolean";
    containerDockerAvailable = dockerAvailable;
    containerDockerMessage = String(statusData?.message || (dockerAvailable ? "Docker is available." : "Docker engine is unavailable."));
    containerLanguageStatuses = languageStates;
    for (const card of document.querySelectorAll(".language-card")) {
      const cardLanguage = card.dataset.language;
      if (!containerLanguages.has(cardLanguage)) continue;
      const state = languageStates[cardLanguage];
      const dockerReady = dockerAvailable && state?.available === true;
      if (dockerReady) verifiedContainerLanguages.add(cardLanguage);
      else verifiedContainerLanguages.delete(cardLanguage);
      const browserReady = (cardLanguage === "C" && cBrowserRuntimeReady) || (cardLanguage === "Java" && javaBrowserRuntimeReady);
      const browserChecking = (cardLanguage === "C" && !cBrowserRuntimeKnown) || (cardLanguage === "Java" && !javaBrowserRuntimeKnown);
      card.classList.toggle("language-unavailable", !dockerReady && !browserReady && !browserChecking);
      card.setAttribute("aria-label", `Open ${languageCardTitles[cardLanguage] || cardLanguage}`);
    }
    updateRuntimeBadge();
    if (language === "C" && outputMode === "terminal") switchOutputMode("terminal");
  }

  function refreshContainerLanguageStatus() {
    if (containerStatusRequest) return containerStatusRequest;
    containerStatusRequest = (async () => {
      try {
        const response = await fetch("/api/local/code-lab/status", { credentials: "omit", cache: "no-store" });
        if (!response.ok) throw new Error("The local Docker execution service is unavailable.");
        applyContainerLanguageStatus(await response.json());
      } catch (error) {
        applyContainerLanguageStatus({ message: error instanceof Error ? error.message : "The local Docker execution service is unavailable." });
      } finally {
        containerStatusRequest = null;
        if (document.body.classList.contains("code-lab-workspace-mode") && containerLanguages.has(language) && (language !== "C" || !cBrowserRuntimeReady)) {
          containerStatusTimer = window.setTimeout(() => {
            containerStatusTimer = null;
            void refreshContainerLanguageStatus();
          }, 10_000);
        }
      }
    })();
    return containerStatusRequest;
  }

  function updateCLanguageCard() {
    const card = document.querySelector('.language-card[data-language="C"]');
    if (!card) return;
    const ready = cBrowserRuntimeReady || verifiedContainerLanguages.has("C");
    card.classList.toggle("language-unavailable", !ready && cBrowserRuntimeKnown);
    card.setAttribute("aria-label", `Open ${languageCardTitles.C}`);
  }

  async function checkCCompilerRuntime() {
    if (cBrowserRuntimeCheck) return cBrowserRuntimeCheck;
    cBrowserRuntimeCheck = (async () => {
      try {
        const assets = ["gen/bundle.js", "gen/llvm.core.wasm", "gen/llvm.core2.wasm", "gen/llvm.core3.wasm", "gen/llvm.core4.wasm", "gen/llvm-resources.tar"];
        const responses = await Promise.all(assets.map(async (asset) => {
          const assetUrl = new URL(asset, CLANG_BASE_URL);
          let response = await fetch(assetUrl, { method: "HEAD", credentials: "omit" });
          if (response.status === 405 || response.status === 501) {
            response = await fetch(assetUrl, { method: "GET", credentials: "omit" });
            if (response.body) await response.body.cancel().catch(() => {});
          }
          return response;
        }));
        const missingIndex = responses.findIndex((response) => !response.ok);
        if (missingIndex >= 0) throw new Error(`Local Clang asset ${assets[missingIndex]} returned HTTP ${responses[missingIndex].status}.`);
        cBrowserRuntimeReady = true;
        cBrowserRuntimeError = "The browser-local Clang WASM compiler is ready.";
      } catch (error) {
        cBrowserRuntimeReady = false;
        cBrowserRuntimeError = error instanceof Error ? error.message : "The local Clang WASM compiler could not be loaded.";
      }
      cBrowserRuntimeKnown = true;
      updateCLanguageCard();
      updateRuntimeBadge();
      if (language === "C" && outputMode === "terminal") switchOutputMode("terminal");
    })();
    return cBrowserRuntimeCheck;
  }

  function updateJavaLanguageCard() {
    const card = document.querySelector('.language-card[data-language="Java"]');
    if (!card) return;
    card.classList.toggle("language-unavailable", !javaBrowserRuntimeReady && javaBrowserRuntimeKnown);
    card.setAttribute("aria-label", `Open ${languageCardTitles.Java}`);
  }

  async function checkJavaCompilerRuntime() {
    if (javaBrowserRuntimeCheck) return javaBrowserRuntimeCheck;
    javaBrowserRuntimeCheck = (async () => {
      try {
        const assets = [
          "worker-java.js",
          "teavm/compiler.wasm",
          "teavm/compiler.wasm-runtime.js",
          "teavm/compiler.wasm-deobfuscator.wasm",
          "teavm/compile-classlib-teavm.bin",
          "teavm/runtime-classlib-teavm.bin",
        ];
        const responses = await Promise.all(assets.map(async (asset) => {
          const assetUrl = new URL(asset, JAVA_BASE_URL);
          let response = await fetch(assetUrl, { method: "HEAD", credentials: "omit" });
          if (response.status === 405 || response.status === 501) {
            response = await fetch(assetUrl, { method: "GET", credentials: "omit" });
            if (response.body) await response.body.cancel().catch(() => {});
          }
          return response;
        }));
        const missingIndex = responses.findIndex((response) => !response.ok);
        if (missingIndex >= 0) throw new Error(`Local Java asset ${assets[missingIndex]} returned HTTP ${responses[missingIndex].status}.`);
        javaBrowserRuntimeReady = true;
        javaBrowserRuntimeError = "The browser-local Java WASM compiler is ready.";
      } catch (error) {
        javaBrowserRuntimeReady = false;
        javaBrowserRuntimeError = error instanceof Error ? error.message : "The local Java WASM compiler could not be loaded.";
      }
      javaBrowserRuntimeKnown = true;
      updateJavaLanguageCard();
      updateRuntimeBadge();
    })();
    return javaBrowserRuntimeCheck;
  }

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
    Java: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, World!");\n    }\n}',
    C: '#include <stdio.h>\n\nint main(void) {\n    int a, b, c;\n    puts("Hello, World!");\n    if (scanf("%d %d %d", &a, &b, &c) != 3) {\n        fputs("Expected three integers on stdin.\\n", stderr);\n        return 1;\n    }\n    printf("Largest: %d\\n", a > b ? (a > c ? a : c) : (b > c ? b : c));\n    return 0;\n}',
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

  function stripJavaCommentsAndLiterals(source) {
    const characters = String(source).split("");
    let state = "code";
    let index = 0;
    const blank = (start, end) => {
      for (let position = start; position < end; position += 1) {
        if (characters[position] !== "\r" && characters[position] !== "\n") characters[position] = " ";
      }
    };
    while (index < characters.length) {
      const current = characters[index];
      const next = characters[index + 1];
      if (state === "code") {
        if (current === "/" && next === "/") { state = "line"; blank(index, index + 2); index += 2; continue; }
        if (current === "/" && next === "*") { state = "block"; blank(index, index + 2); index += 2; continue; }
        if (source.startsWith('"""', index)) { state = "text-block"; blank(index, index + 3); index += 3; continue; }
        if (current === '"') { state = "string"; blank(index, index + 1); index += 1; continue; }
        if (current === "'") { state = "character"; blank(index, index + 1); index += 1; continue; }
        index += 1;
        continue;
      }
      if (state === "line") {
        if (current === "\r" || current === "\n") state = "code";
        else blank(index, index + 1);
        index += 1;
        continue;
      }
      if (state === "block") {
        if (current === "*" && next === "/") { blank(index, index + 2); index += 2; state = "code"; }
        else { blank(index, index + 1); index += 1; }
        continue;
      }
      if (state === "text-block") {
        if (source.startsWith('"""', index) && characters[index - 1] !== "\\") { blank(index, index + 3); index += 3; state = "code"; }
        else { blank(index, index + 1); index += 1; }
        continue;
      }
      if (current === "\\") { blank(index, Math.min(index + 2, characters.length)); index += 2; }
      else if ((state === "string" && current === '"') || (state === "character" && current === "'")) { blank(index, index + 1); index += 1; state = "code"; }
      else { blank(index, index + 1); index += 1; }
    }
    return characters.join("");
  }

  function detectJavaSourceIdentity(source) {
    const cleaned = stripJavaCommentsAndLiterals(source);
    const classPattern = /(?:(?:public|protected|private|abstract|static|final|strictfp|sealed|non-sealed)\s+)*(?:class|record|enum)\s+([$_\p{ID_Start}][$_\p{ID_Continue}]*)(?![$\p{ID_Continue}])[^{};]*\{/gu;
    const classes = [];
    let match;
    while ((match = classPattern.exec(cleaned))) {
      const opening = classPattern.lastIndex - 1;
      const depth = cleaned.slice(0, match.index).split("{").length - cleaned.slice(0, match.index).split("}").length;
      let closing = opening + 1;
      let balance = 1;
      while (closing < cleaned.length && balance) {
        if (cleaned[closing] === "{") balance += 1;
        else if (cleaned[closing] === "}") balance -= 1;
        closing += 1;
      }
      classes.push({ name: match[1], modifiers: match[0].slice(0, match[0].indexOf(match[1])), depth, opening, closing });
    }
    const packageName = cleaned.match(/^\s*package\s+([$_\p{ID_Start}][$_\p{ID_Continue}]*(?:\s*\.\s*[$_\p{ID_Start}][$_\p{ID_Continue}]*)*)\s*;/mu)?.[1]?.replace(/\s+/g, "") || "";
    const mainPattern = /\b((?:(?:public|static|final|strictfp|synchronized)\s+)+)void\s+main\s*\(\s*(?:java\.lang\.)?String\s*(?:\[\s*\]|\.\.\.)\s*[$_\p{ID_Start}][$_\p{ID_Continue}]*\s*\)/gu;
    const mainMatches = [...cleaned.matchAll(mainPattern)].filter((main) => {
      const modifiers = new Set(main[1].trim().split(/\s+/));
      return modifiers.has("public") && modifiers.has("static");
    });
    const mainOwner = mainMatches.map((main) => classes
      .filter((item) => item.opening < main.index && main.index < item.closing)
      .sort((left, right) => (left.closing - left.opening) - (right.closing - right.opening))[0])
      .find(Boolean);
    const publicClass = classes.find((item) => item.depth === 0 && /\bpublic\b/.test(item.modifiers));
    const topLevel = classes.filter((item) => item.depth === 0);
    const fileOwner = publicClass || topLevel.find((item) => mainOwner && item.opening < mainOwner.opening && mainOwner.opening < item.closing) || mainOwner || topLevel[0];
    const containing = mainOwner ? classes.filter((item) => item.opening <= mainOwner.opening && mainOwner.opening < item.closing).sort((left, right) => left.opening - right.opening) : [];
    const entry = containing.length ? containing.map((item) => item.name).join("$") : (publicClass || mainOwner || topLevel[0])?.name || "Main";
    return { fileName: `${fileOwner?.name || "Main"}.java`, mainClass: `${packageName ? `${packageName}.` : ""}${entry}` };
  }

  function updateJavaFileTab(source = getSource()) {
    if (language === "Java") fileTab.textContent = detectJavaSourceIdentity(source).fileName;
  }

  function setSource(value) {
    if (monacoEditor) monacoEditor.setValue(value);
    else editor.value = value;
    updateLineNumbers();
    updateJavaFileTab(value);
  }


  function formatJavaSource(source) {
    let depth = 0;
    let inBlockComment = false;
    const formatted = String(source).replace(/\r\n?/g, "\n").split("\n").map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return "";
      const leadingClosers = trimmed.match(/^\}+/)?.[0].length || 0;
      const formattedLine = `${"    ".repeat(Math.max(0, depth - leadingClosers))}${trimmed}`;
      let quote = "";
      let escaped = false;
      for (let index = 0; index < trimmed.length; index += 1) {
        const character = trimmed[index];
        const nextCharacter = trimmed[index + 1];
        if (inBlockComment) {
          if (character === "*" && nextCharacter === "/") {
            inBlockComment = false;
            index += 1;
          }
          continue;
        }
        if (quote) {
          if (escaped) escaped = false;
          else if (character === "\\") escaped = true;
          else if (character === quote) quote = "";
          continue;
        }
        if (character === "/" && nextCharacter === "/") break;
        if (character === "/" && nextCharacter === "*") {
          inBlockComment = true;
          index += 1;
        } else if (character === '"' || character === "'") quote = character;
        else if (character === "{") depth += 1;
        else if (character === "}") depth = Math.max(0, depth - 1);
      }
      return formattedLine;
    });
    return formatted.join("\n");
  }

  function formatCSource(source) {
    const text = String(source).replace(/\r\n?/g, "\n");
    const lines = [];
    let line = "";
    let depth = 0;
    let parentheses = 0;
    let quote = "";
    let escaped = false;
    let blockComment = false;
    const finishLine = () => {
      const trimmed = line.trim();
      if (trimmed) lines.push(`${trimmed.startsWith("#") ? "" : "    ".repeat(Math.max(0, depth))}${trimmed}`);
      line = "";
    };

    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      const next = text[index + 1];
      if (quote) {
        line += character;
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === quote) quote = "";
        continue;
      }
      if (blockComment) {
        line += character;
        if (character === "*" && next === "/") {
          line += next;
          index += 1;
          blockComment = false;
        } else if (character === "\n") finishLine();
        continue;
      }
      if (character === '"' || character === "'") {
        quote = character;
        line += character;
      } else if (character === "/" && next === "/") {
        const newline = text.indexOf("\n", index);
        line += text.slice(index, newline < 0 ? text.length : newline);
        finishLine();
        if (newline < 0) break;
        index = newline;
      } else if (character === "/" && next === "*") {
        line += "/*";
        index += 1;
        blockComment = true;
      } else if (character === "#" && !line.trim()) {
        let directive = "#";
        let cursor = index + 1;
        while (cursor < text.length) {
          const end = text.indexOf("\n", cursor);
          const part = text.slice(cursor, end < 0 ? text.length : end);
          directive += part;
          if (!part.trimEnd().endsWith("\\") || end < 0) {
            cursor = end < 0 ? text.length : end + 1;
            break;
          }
          directive += "\n";
          cursor = end + 1;
        }
        lines.push(directive.trimEnd());
        index = cursor - 1;
      } else if (character === "\n") {
        finishLine();
      } else if (character === "(") {
        parentheses += 1;
        line += character;
      } else if (character === ")") {
        parentheses = Math.max(0, parentheses - 1);
        line += character;
      } else if (character === "{") {
        line = `${line.trimEnd()} {`;
        finishLine();
        depth += 1;
      } else if (character === "}") {
        finishLine();
        depth = Math.max(0, depth - 1);
        line = "}";
        if (next && next !== ";" && !/\s/.test(next)) finishLine();
      } else if (character === ";" && parentheses === 0) {
        line = `${line.trimEnd()};`;
        finishLine();
      } else if (/\s/.test(character)) {
        if (line && !line.endsWith(" ")) line += " ";
      } else {
        line += character;
      }
    }
    finishLine();
    return lines.join("\n");
  }

  function updateMonacoLanguage() {
    const model = monacoEditor?.getModel();
    if (model && monacoApi) monacoApi.editor.setModelLanguage(model, monacoLanguageIds[language] || "plaintext");
  }

  function saveLocally() {
    if (persistDraft()) {
      status.textContent = "SAVED LOCALLY";
    } else {
      status.textContent = "LOCAL SAVE UNAVAILABLE";
    }
  }

  function persistDraft() {
    try {
      localStorage.setItem(`itclub-programs-code:${language}`, getSource());
      return true;
    } catch {
      return false;
    }
  }

  function updateCProjectFilesBar() {
    cProjectFilesBar.hidden = language !== "C";
    const names = Object.keys(cProjectFiles).sort();
    cProjectFilesSummary.textContent = names.length ? `Loaded: ${names.join(", ")}` : "No additional C source/header files";
    cProjectFilesClear.disabled = names.length === 0;
  }

  async function importCProjectFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    try {
      const updates = {};
      let totalBytes = new TextEncoder().encode(getSource()).byteLength;
      for (const [name, content] of Object.entries(cProjectFiles)) totalBytes += new TextEncoder().encode(content).byteLength;
      for (const file of files) {
        if (!C_PROJECT_FILE_NAME_PATTERN.test(file.name) || file.name === "main.c") {
          throw new Error(`${file.name} is not a supported project filename. Use simple .c/.h filenames; main.c is the editor file.`);
        }
        const content = await file.text();
        totalBytes -= new TextEncoder().encode(cProjectFiles[file.name] || "").byteLength;
        totalBytes += new TextEncoder().encode(content).byteLength;
        if (totalBytes > MAX_SOURCE_BYTES) throw new Error("C project files and main.c are limited to 1 MB total.");
        updates[file.name] = content;
      }
      const nextFiles = { ...cProjectFiles, ...updates };
      localStorage.setItem(C_PROJECT_FILES_STORAGE_KEY, JSON.stringify(nextFiles));
      Object.assign(cProjectFiles, updates);
      updateCProjectFilesBar();
      writeTerminalOutput(`Loaded ${Object.keys(updates).join(", ")} into the browser-local C virtual filesystem.\r\n`);
      status.textContent = "C FILES READY";
    } catch (error) {
      writeTerminalOutput(`C project file error: ${serializeExecutionError(error)}\r\n`);
      status.textContent = "ERROR";
    } finally {
      cProjectFilesInput.value = "";
    }
  }

  function clearCProjectFiles() {
    try {
      localStorage.removeItem(C_PROJECT_FILES_STORAGE_KEY);
      for (const name of Object.keys(cProjectFiles)) delete cProjectFiles[name];
      updateCProjectFilesBar();
      writeTerminalOutput("Removed additional C project files.\r\n");
      status.textContent = "READY";
    } catch (error) {
      writeTerminalOutput(`Could not remove C project files: ${serializeExecutionError(error)}\r\n`);
      status.textContent = "ERROR";
    }
  }

  function updateRuntimeBadge() {
    if (!runtimeBadge) return;
    if (language === "Java") {
      runtimeBadge.textContent = "Browser Local · Ready";
      runtimeBadge.classList.remove("is-unavailable");
      runtimeBadge.setAttribute("aria-label", `${runtimeBadge.textContent} runtime`);
      runtimeBadge.title = "Java compiles and runs locally in a browser WebAssembly worker; no Docker or remote compiler is used.";
      return;
    }
    if (language === "C") {
      const dockerReady = verifiedContainerLanguages.has("C");
      const ready = cBrowserRuntimeReady || dockerReady;
      const runtimeName = cBrowserRuntimeReady ? "Browser Local" : dockerReady ? "Docker Local" : "Browser Local";
      const state = ready ? "Ready" : cBrowserRuntimeKnown ? "Unavailable" : "Checking";
      runtimeBadge.textContent = `${runtimeName} · ${state}`;
      runtimeBadge.classList.toggle("is-unavailable", !ready);
      runtimeBadge.setAttribute("aria-label", `${runtimeBadge.textContent} runtime`);
      runtimeBadge.title = cBrowserRuntimeReady
        ? "Clang and the WASI program run locally in a browser worker; no code is sent to a compiler service."
        : dockerReady
          ? `Browser Clang is unavailable (${cBrowserRuntimeError}); using the verified local Docker runner.`
          : `Browser Clang is unavailable (${cBrowserRuntimeError}). ${containerUnavailableMessage("C")}`;
      return;
    }
    const usesDocker = containerLanguages.has(language);
    const ready = !usesDocker || verifiedContainerLanguages.has(language);
    const detail = usesDocker && !ready ? containerUnavailableMessage(language) : "This runtime is ready.";
    runtimeBadge.textContent = usesDocker ? `Docker Local · ${ready ? "Ready" : "Unavailable"}` : "Browser Local · Ready";
    runtimeBadge.classList.toggle("is-unavailable", !ready);
    runtimeBadge.setAttribute("aria-label", `${runtimeBadge.textContent} runtime`);
    runtimeBadge.title = detail;
  }

  function containerUnavailableMessage(languageName) {
    if (!containerStatusKnown) return `${languageName} Docker status is still being checked. Wait a moment, then try again.`;
    if (!containerStatusResponseValid) return `The local Code Lab execution service could not provide Docker status: ${containerDockerMessage} Restart the local backend, then retry.`;
    const languageStatus = containerLanguageStatuses[languageName];
    const reason = String(languageStatus?.reason || "The runtime has not passed its container smoke tests.");
    const missingImage = reason.match(/Pinned image is not installed:\s*(\S+)/i);
    if (!containerDockerAvailable) {
      const setup = /CLI is not installed|not on PATH/i.test(containerDockerMessage)
        ? "Install Docker Desktop and start it"
        : "Start Docker Desktop";
      const image = missingImage?.[1] || "gcc:14.3.0-trixie";
      return `Docker Local is unavailable: ${containerDockerMessage} ${setup}, then pull the pinned ${languageName} image with: docker pull ${image}. ${languageName} becomes Ready after its automatic Hello World and stdin smoke tests pass.`;
    }
    if (missingImage) {
      return `The pinned ${languageName} image ${missingImage[1]} is not installed. Run: docker pull ${missingImage[1]}. ${languageName} becomes Ready after its automatic Hello World and stdin smoke tests pass.`;
    }
    if (/Running real Hello World and input smoke tests/i.test(reason)) {
      return `${languageName} is waiting for its pinned Docker image to pass the Hello World and stdin smoke tests. Wait a moment, then retry.`;
    }
    return `${languageName} remains unavailable because its pinned image did not pass the Hello World and stdin smoke tests: ${reason}`;
  }

  function updateWorkspaceTitle() {
    workspaceTitle.textContent = `${language} Online ${editorLanguages.has(language) ? "Editor" : "Compiler"}`;
    workspaceTitle.dataset.language = language;
    fileTab.textContent = languageFileNames[language] || "main.txt";
    updateJavaFileTab();
    title.textContent = language;
    updateCProjectFilesBar();
    updateRuntimeBadge();
  }

  function getCodeLabColor(name, fallback) {
    return window.getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
  }

  function currentMonacoTheme() {
    return document.documentElement.getAttribute("data-theme") === "light" ? "vs" : "vs-dark";
  }

  function currentTerminalTheme() {
    return {
      background: getCodeLabColor("--clab-output-bg", "#080d15"),
      foreground: getCodeLabColor("--clab-output-text", "#b8f5d2"),
      cursor: getCodeLabColor("--clab-accent", "#38bdf8"),
      selectionBackground: getCodeLabColor("--clab-selection-bg", "rgba(110,168,255,.25)"),
    };
  }

  function syncCodeLabTheme() {
    if (monacoApi) monacoApi.editor.setTheme(currentMonacoTheme());
    if (terminal) terminal.options.theme = currentTerminalTheme();
    if (shellTerminal) shellTerminal.options.theme = currentTerminalTheme();
  }

  const codeLabThemeObserver = new MutationObserver(syncCodeLabTheme);
  codeLabThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  syncCodeLabTheme();

  function switchCodeLabTab(view) {
    const showOutput = view === "output";
    const compactLayout = window.matchMedia("(max-width: 900px)").matches;
    editorPanel.hidden = compactLayout && showOutput;
    outputPanel.hidden = compactLayout && !showOutput;
    editorTab.setAttribute("aria-selected", String(!showOutput));
    outputTab.setAttribute("aria-selected", String(showOutput));
    editorTab.tabIndex = showOutput ? -1 : 0;
    outputTab.tabIndex = showOutput ? 0 : -1;
    if (showOutput) {
      window.requestAnimationFrame(() => {
        if (outputMode === "terminal") {
          fitShellTerminal();
          shellTerminal?.focus();
        } else {
          fitTerminal();
          if (waitingForInput) terminal?.focus();
        }
      });
    } else if (monacoEditor) {
      window.requestAnimationFrame(() => monacoEditor?.layout());
    }
  }

  function switchOutputMode(view) {
    outputMode = view;
    const showConsole = view === "console";
    const showTerminal = view === "terminal";
    const terminalTitle = shellTerminalBanner.querySelector("strong");
    const terminalDescription = shellTerminalBanner.querySelector("span");
    if (terminalTitle) {
      terminalTitle.textContent = language === "Python" ? "Python · Isolated Docker"
        : language === "C" ? cBrowserRuntimeReady ? "C · Browser WASM (no OS shell)" : verifiedContainerLanguages.has("C") ? "C · Local Docker (restricted)" : "C · No system shell"
          : browserLanguages.has(language) || language === "HTML" ? `${language} · Browser only`
            : `${language} · Docker runner only`;
    }
    if (terminalDescription && language === "C") terminalDescription.textContent = cBrowserRuntimeReady
      ? "Compilation and execution stay in this browser worker. Use Output / Shell / Console for C program stdin; this tab does not expose a system shell."
      : verifiedContainerLanguages.has("C")
        ? "C uses the smoke-tested local Docker runner. This tab does not expose a system shell; use Output / Shell / Console for program stdin."
        : "No C system shell is exposed here. Install the local browser compiler or configure the verified Docker fallback.";
    programOutputTab.setAttribute("aria-selected", String(view === "output"));
    consoleTab.setAttribute("aria-selected", String(showConsole));
    terminalTab.setAttribute("aria-selected", String(showTerminal));
    programOutputTab.tabIndex = view === "output" ? 0 : -1;
    consoleTab.tabIndex = showConsole ? 0 : -1;
    terminalTab.tabIndex = showTerminal ? 0 : -1;
    outputLog.hidden = showConsole || showTerminal;
    terminalHost.hidden = !showConsole;
    shellTerminalPanel.hidden = !showTerminal;
    shellTerminalHost.hidden = !showTerminal;
    restartTerminal.hidden = !showTerminal;
    clear.hidden = showTerminal;
    previewHost.hidden = true;
    if (showConsole && !outputPanel.hidden) {
      void loadTerminal().then(() => window.requestAnimationFrame(fitTerminal));
    }
    if (showTerminal && !outputPanel.hidden) {
      void loadShellTerminal().then(() => window.requestAnimationFrame(() => {
        fitShellTerminal();
        shellTerminal?.focus();
      }));
    }
  }

  document.addEventListener("keydown", (event) => {
    if (!document.body.classList.contains("code-lab-workspace-mode") || !(event.ctrlKey || event.metaKey) || event.key !== "`") return;
    event.preventDefault();
    switchCodeLabTab("output");
    switchOutputMode("terminal");
  });

  function languageFromUrl() {
    const requestedLanguage = new URLSearchParams(window.location.search).get("lang")?.trim().toLowerCase();
    if (!requestedLanguage) return null;
    return Object.entries(languageSlugs).find(([, slug]) => slug === requestedLanguage)?.[0]
      || Object.keys(languageSlugs).find((name) => name.toLowerCase() === requestedLanguage)
      || null;
  }

  function updateLanguageUrl(nextLanguage, replace = false) {
    const url = new URL(window.location.href);
    url.searchParams.set("lang", languageSlugs[nextLanguage]);
    window.history[replace ? "replaceState" : "pushState"]({ codeLab: true }, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function updateHubUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete("lang");
    window.history.replaceState({ codeLab: true }, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function selectLanguage(nextLanguage) {
    if (!languageSlugs[nextLanguage]) return false;
    if (currentRun) cancelCurrentRun("Run stopped because the language changed.", "CANCELLED");
    document.querySelectorAll(".language-card").forEach((card) => {
      const selected = card.dataset.language === nextLanguage;
      card.classList.toggle("active", selected);
      card.setAttribute("aria-current", selected ? "true" : "false");
    });
    language = nextLanguage;
    if (containerStatusTimer !== null) {
      window.clearTimeout(containerStatusTimer);
      containerStatusTimer = null;
    }
    if (containerLanguages.has(language) && language !== "C") void refreshContainerLanguageStatus();
    if (language === "C") void checkCCompilerRuntime();
    if (language === "Java") void checkJavaCompilerRuntime();
    updateWorkspaceTitle();
    let saved = null;
    try { saved = localStorage.getItem(`itclub-programs-code:${language}`); } catch { saved = null; }
    if (language === "Java" && saved?.startsWith("import java.util.Scanner;\npublic class Main { public static void main(")
      && saved.includes("int a = input.nextInt(), b = input.nextInt(), c = input.nextInt();")) saved = null;
    const card = document.querySelector(`.language-card[data-language="${CSS.escape(language)}"]`);
    setSource(saved !== null ? saved : starters[language] || card?.dataset.code || "");
    updateMonacoLanguage();
    showTerminalOutput();
    writeTerminalOutput(`Ready to run your ${language} program.\r\n`);
    const cReady = cBrowserRuntimeReady || verifiedContainerLanguages.has("C");
    status.textContent = language === "C" && !cBrowserRuntimeKnown && !verifiedContainerLanguages.has("C")
      ? "CHECKING C RUNTIME"
      : (language === "C" ? cReady : localLanguages.has(language) || verifiedContainerLanguages.has(language)) ? "READY" : "UNAVAILABLE";
    return true;
  }

  function showWorkspace(nextLanguage, updateUrl = true) {
    if (!selectLanguage(nextLanguage)) return;
    const alreadyInWorkspace = document.body.classList.contains("code-lab-workspace-mode");
    const searchInput = document.getElementById("codeLabLanguageSearch");
    if (searchInput) searchInput.value = "";
    document.querySelectorAll(".language-card").forEach((card) => { card.hidden = false; });
    document.body.classList.remove("code-lab-hub-mode");
    document.body.classList.add("code-lab-workspace-mode");
    appHeader.hidden = false;
    editorCard.hidden = false;
    if (updateUrl) updateLanguageUrl(nextLanguage, alreadyInWorkspace);
    switchCodeLabTab("editor");
    switchOutputMode("console");
    window.requestAnimationFrame(() => {
      monacoEditor?.layout();
      fitTerminal();
    });
    void loadMonaco().then(() => monacoEditor?.layout()).catch(() => {
      status.textContent = "READY · basic editor fallback";
    });
  }

  function showHub(updateUrl = true) {
    if (currentRun) cancelCurrentRun("Run stopped because you returned to the language hub.", "CANCELLED");
    if (containerStatusTimer !== null) {
      window.clearTimeout(containerStatusTimer);
      containerStatusTimer = null;
    }
    document.body.classList.remove("code-lab-workspace-mode");
    document.body.classList.add("code-lab-hub-mode");
    appHeader.hidden = true;
    editorCard.hidden = true;
    if (updateUrl) updateHubUrl();
  }

  splitter.addEventListener("pointerdown", (event) => {
    if (window.matchMedia("(max-width: 900px)").matches) return;
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    const resize = (pointerEvent) => {
      const bounds = editorCard.getBoundingClientRect();
      const share = Math.max(30, Math.min(70, ((pointerEvent.clientX - bounds.left) / bounds.width) * 100));
      editorCard.style.setProperty("--code-lab-editor-share", `${share}%`);
      splitter.setAttribute("aria-valuenow", String(Math.round(share)));
    };
    resize(event);
    splitter.addEventListener("pointermove", resize);
    splitter.addEventListener("pointerup", () => splitter.removeEventListener("pointermove", resize), { once: true });
    splitter.addEventListener("pointercancel", () => splitter.removeEventListener("pointermove", resize), { once: true });
  });
  splitter.addEventListener("keydown", (event) => {
    if (!/^(ArrowLeft|ArrowRight)$/.test(event.key)) return;
    event.preventDefault();
    const currentShare = Number.parseFloat(editorCard.style.getPropertyValue("--code-lab-editor-share")) || 55;
    const nextShare = Math.max(30, Math.min(70, currentShare + (event.key === "ArrowRight" ? 2 : -2)));
    editorCard.style.setProperty("--code-lab-editor-share", `${nextShare}%`);
    splitter.setAttribute("aria-valuenow", String(Math.round(nextShare)));
  });

  function fitTerminal() {
    if (!terminal) return;
    const bounds = terminalHost.getBoundingClientRect();
    if (bounds.width < 1 || bounds.height < 1) return;
    const fontSize = Number(terminal.options.fontSize) || 14;
    terminal.resize(Math.max(20, Math.floor(bounds.width / (fontSize * 0.62))), Math.max(6, Math.floor(bounds.height / (fontSize * 1.35))));
  }

  function fitShellTerminal() {
    if (!shellTerminal) return;
    const bounds = shellTerminalHost.getBoundingClientRect();
    if (bounds.width < 1 || bounds.height < 1) return;
    const fontSize = Number(shellTerminal.options.fontSize) || 13;
    shellTerminal.resize(Math.max(20, Math.floor(bounds.width / (fontSize * 0.62))), Math.max(6, Math.floor(bounds.height / (fontSize * 1.35))));
  }

  function writeTerminalOutput(text) {
    const value = String(text);
    terminalOutputBuffer = `${terminalOutputBuffer}${value}`.slice(-MAX_OUTPUT_CHARACTERS);
    outputLog.textContent = terminalOutputBuffer;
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
    outputLog.hidden = outputMode === "console";
    terminalHost.hidden = false;
    if (terminal) terminal.clear();
    else terminalHost.textContent = "";
    terminalOutputBuffer = "";
    outputLog.textContent = "";
    hasOutputContent = false;
    if (!terminal && terminalLoadFailed) terminalHost.textContent = "The local terminal UI could not load; execution output is shown as plain text.\r\n";
  }

  function shellPrompt() {
    shellTerminal?.write("\r\n$ ");
  }

  function writeShellTerminal(text) {
    const value = String(text || "");
    if (shellTerminal) shellTerminal.write(value);
    else shellTerminalHost.textContent += value;
  }

  function writeShellOutputEvent(event) {
    const text = String(event.text || "");
    writeShellTerminal(event.stream === "stderr" ? `\u001b[31m${text}\u001b[0m` : text);
  }

  async function sendShellCommand(command) {
    if (shellTerminalRunning) return;
    if (language !== "Python") {
      const runtime = browserLanguages.has(language) || language === "HTML" ? "browser-local runtime" : "isolated compiler runner";
      writeShellTerminal(`\r\nThis language uses its ${runtime}; the interactive package terminal currently supports Python only and does not expose an OS shell here.\r\n`);
      shellPrompt();
      return;
    }
    shellTerminalRunning = true;
    shellTerminalController = new AbortController();
    status.textContent = "TERMINAL RUNNING";
    try {
      const response = await fetch("/api/local/code-lab/terminal", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ sessionId: shellTerminalSessionId, language, command }),
        signal: shellTerminalController.signal,
      });
      if (!response.ok || !response.body) {
        let detail = `Terminal request failed (${response.status}).`;
        try { detail = (await response.json()).detail || detail; } catch { /* use the generic message */ }
        writeShellTerminal(`\r\n${detail}\r\n`);
        status.textContent = "TERMINAL ERROR";
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let exitCode = 1;
      for (;;) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value || new Uint8Array(), { stream: !done });
        const lines = pending.split("\n");
        pending = lines.pop() || "";
        for (const line of lines) {
          if (!line) continue;
          let event;
          try { event = JSON.parse(line); } catch { continue; }
          if (event.kind === "output") writeShellOutputEvent(event);
          if (event.kind === "complete") exitCode = Number(event.exitCode) || 0;
          if (event.kind === "error") {
            writeShellTerminal(`\r\n${event.text || "Terminal command failed."}\r\n`);
            exitCode = 1;
          }
        }
        if (done) break;
      }
      if (pending) {
        try {
          const event = JSON.parse(pending);
          if (event.kind === "output") writeShellOutputEvent(event);
          if (event.kind === "complete") exitCode = Number(event.exitCode) || 0;
        } catch { /* ignore an incomplete final stream frame */ }
      }
      status.textContent = `TERMINAL · EXIT ${exitCode}`;
    } catch (error) {
      if (error?.name === "AbortError") {
        writeShellTerminal("^C\r\nCommand cancelled.\r\n");
        status.textContent = "TERMINAL CANCELLED";
      } else {
        writeShellTerminal(`\r\nTerminal unavailable: ${error instanceof Error ? error.message : String(error)}\r\n`);
        status.textContent = "TERMINAL ERROR";
      }
    } finally {
      shellTerminalController = null;
      shellTerminalRunning = false;
      shellPrompt();
      shellTerminal?.focus();
    }
  }

  function handleShellTerminalInput(data) {
    for (const character of data) {
      if (character === "\u0003") {
        if (shellTerminalController) shellTerminalController.abort();
        else {
          shellTerminalInput = "";
          shellTerminal?.write("^C\r\n$ ");
        }
      } else if (character === "\u000c") {
        shellTerminal?.clear();
        shellTerminal?.write(language === "C"
          ? "C runs in browser-local WebAssembly; this is not an OS shell. Program stdin is in Output / Shell / Console.\r\n"
          : "IT Club Python terminal · isolated Docker session\r\nType help for allowed commands.\r\n$ ");
      } else if (character === "\r" || character === "\n") {
        if (shellTerminalRunning) continue;
        const command = shellTerminalInput.trim();
        shellTerminalInput = "";
        shellTerminal?.write("\r\n");
        if (command) void sendShellCommand(command);
        else shellPrompt();
      } else if (character === "\u007f" || character === "\b") {
        if (shellTerminalInput.length) {
          shellTerminalInput = Array.from(shellTerminalInput).slice(0, -1).join("");
          shellTerminal?.write("\b \b");
        }
      } else if (character >= " " && character !== "\u007f" && !shellTerminalRunning) {
        if (new TextEncoder().encode(`${shellTerminalInput}${character}`).byteLength > 256) {
          shellTerminal?.write("\u0007");
          continue;
        }
        shellTerminalInput += character;
        shellTerminal?.write(character);
      }
    }
  }

  function loadShellTerminal() {
    if (shellTerminal) return Promise.resolve();
    if (shellTerminalLoadPromise) return shellTerminalLoadPromise;
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/assets/vendor/xterm/xterm.css?v=code-lab-lazy-v1";
    document.head.append(stylesheet);
    shellTerminalLoadPromise = import("/assets/vendor/xterm/xterm.mjs?v=code-lab-lazy-v1").then(({ Terminal }) => {
      shellTerminalHost.replaceChildren();
      shellTerminal = new Terminal({
        allowProposedApi: false,
        convertEol: true,
        cursorBlink: true,
        fontFamily: '"JetBrains Mono", Consolas, monospace',
        fontSize: 13,
        scrollback: 5_000,
        theme: currentTerminalTheme(),
      });
      shellTerminal.open(shellTerminalHost);
      shellTerminal.onData(handleShellTerminalInput);
      shellTerminal.write(language === "C"
        ? cBrowserRuntimeReady
          ? "C programs run in browser-local WebAssembly. This panel is not an OS shell; use Output / Shell / Console for program stdin.\r\n"
          : verifiedContainerLanguages.has("C")
            ? "C programs use the smoke-tested local Docker runner. This panel is not an OS shell; use Output / Shell / Console for program stdin.\r\n"
            : "No C system shell is exposed. Install the local browser compiler or configure the verified Docker fallback.\r\n"
        : "IT Club Python terminal · isolated Docker session\r\nType help, python --version, pip list, or pip install <package>.\r\n$ ");
      new ResizeObserver(fitShellTerminal).observe(shellTerminalHost);
      fitShellTerminal();
    }).catch(() => {
      shellTerminalHost.textContent = "The terminal UI could not load. Check the local xterm assets and reload the page.";
    });
    return shellTerminalLoadPromise;
  }

  async function resetShellTerminal() {
    if (shellTerminalController) shellTerminalController.abort();
    shellTerminalInput = "";
    const previousSession = shellTerminalSessionId;
    shellTerminalSessionId = createShellTerminalSessionId();
    try { sessionStorage.setItem("itclub-code-lab-terminal-session", shellTerminalSessionId); } catch { /* session remains usable until this page closes */ }
    if (shellTerminal) {
      shellTerminal.clear();
      shellTerminal.write("Terminal session cleared. A fresh isolated session will start with the next command.\r\n$ ");
    }
    status.textContent = "TERMINAL RESET";
    try {
      await fetch(`/api/local/code-lab/terminal/${encodeURIComponent(previousSession)}`, {
        method: "DELETE", credentials: "omit", cache: "no-store",
      });
    } catch { /* the next command starts a new session regardless */ }
  }

  function showPreview(frame) {
    outputLog.hidden = true;
    terminalHost.hidden = true;
    shellTerminalPanel.hidden = true;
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
      if (bytes.byteLength > MAX_TERMINAL_LINE_BYTES || runState.inputBytes + inputCost > MAX_STDIN_BYTES) {
        writeTerminalOutput("\r\n[Input exceeds the 1 MB per-run limit.]\r\n");
        if (runState.inputBytes + inputCost > MAX_STDIN_BYTES) cancelCurrentRun("Terminal input exceeded the 1 MB per-run limit.", "INPUT LIMIT");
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
      writeTerminalOutput("\r\n[Input line exceeds the 64 KB limit.]\r\n");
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
        theme: currentTerminalTheme(),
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
            theme: currentMonacoTheme(),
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
          monacoEditor.onDidChangeModelContent(() => {
            monaco.editor.setModelMarkers(monacoEditor.getModel(), "code-lab", []);
            updateJavaFileTab(monacoEditor.getValue());
            persistDraft();
          });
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
    const value = typeof text === "string" ? text : serializeExecutionError(text);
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
    const message = serializeExecutionError(error);
    if (runnerLanguage === "python" && message.includes("EOFError: EOF when reading a line")) {
      return "Input ended in the terminal before the program received a line. Run again and enter the remaining input.";
    }
    if (runnerLanguage === "java" && /No token available/i.test(message)) {
      return "Java Scanner requested stdin. Type the value in the Output console and press Enter.";
    }
    if (message.includes("Interactive terminal input is unavailable")) {
      return "Interactive input needs a cross-origin-isolated browser session; this run could not read terminal input.";
    }
    return message.slice(0, 20_000);
  }

  function serializeExecutionError(error, seen = new WeakSet()) {
    if (error == null) return "Execution failed.";
    if (typeof error === "string") return error;
    if (typeof error !== "object") return String(error);
    if (seen.has(error)) return "Execution failed with a circular error object.";
    seen.add(error);
    if (Array.isArray(error)) return error.map((item) => serializeExecutionError(item, seen)).filter(Boolean).join("\n");
    const fields = ["message", "stderr", "error", "diagnostics", "stack", "detail", "output"];
    const parts = fields
      .filter((key) => error[key] != null && error[key] !== error)
      .map((key) => serializeExecutionError(error[key], seen))
      .filter((value) => value && value !== "Execution failed.");
    if (parts.length) return [...new Set(parts)].join("\n");
    try { return JSON.stringify(error); } catch { return "Execution failed with an unreadable error object."; }
  }

  function extractErrorLine(message, explicitLine) {
    if (Number.isInteger(explicitLine) && explicitLine > 0) return explicitLine;
    const pythonLine = String(message).match(/File ["'][^"']*["'], line (\d+)/);
    if (pythonLine) return Number(pythonLine[1]);
    const javaLine = String(message).match(/\.java:(\d+):|\.java:(\d+)\)/);
    if (javaLine) return Number(javaLine[1] || javaLine[2]);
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
    const workerUrl = new URL("/code-lab-worker.js?v=worker-11", window.location.href);
    const javaIdentity = runnerLanguage === "java" ? detectJavaSourceIdentity(code) : null;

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
        if (data.kind === "runtime-loading") {
          status.textContent = data.language === "C" ? "COMPILING C IN BROWSER" : data.language === "Java" ? "COMPILING JAVA IN BROWSER" : "LOADING RUNTIME";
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
        if (data.kind === "error" || data.kind === "runtime-unavailable") {
          const text = formatExecutionError(data.text, runnerLanguage);
          markExecutionError(text, data.line);
          const error = new Error(text);
          if (data.kind === "runtime-unavailable") {
            if (runnerLanguage === "c") error.cCompilerUnavailable = true;
            if (runnerLanguage === "java") error.javaCompilerUnavailable = true;
          }
          if (runnerLanguage === "python") error.executionOutput = text;
          finish(error);
          return;
        }
        if (data.kind === "complete") finish(null, { error: Number(data.exitCode || 0) !== 0 });
      };
      const onError = (event) => {
        const workerError = event.error;
        const detail = workerError && typeof workerError === "object"
          ? serializeExecutionError(workerError)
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
          javaFileName: javaIdentity?.fileName,
          javaMainClass: javaIdentity?.mainClass,
          cProjectFiles: runnerLanguage === "c" ? { ...cProjectFiles } : undefined,
          stdinBuffer: runState.stdinBuffer,
          pyodideBaseUrl: PYODIDE_BASE_URL,
          sqljsBaseUrl: SQLJS_BASE_URL,
          typescriptBaseUrl: TYPESCRIPT_BASE_URL,
          phpBaseUrl: PHP_BASE_URL,
          webrBaseUrl: WEBR_BASE_URL,
          rubyBaseUrl: RUBY_BASE_URL,
          rubyWasiBaseUrl: RUBY_WASI_BASE_URL,
          wasiShimBaseUrl: WASI_SHIM_BASE_URL,
          clangBaseUrl: CLANG_BASE_URL,
          javaBaseUrl: JAVA_BASE_URL,
          javaTeavmBaseUrl: JAVA_TEAVM_BASE_URL,
        });
        status.textContent = runnerLanguage === "python" ? "LOADING PYTHON" : runnerLanguage === "c" ? "COMPILING C IN BROWSER" : runnerLanguage === "java" ? "COMPILING JAVA IN BROWSER" : "RUNNING";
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
      let javaDiagnostics = "";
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
          if (language === "Java") javaDiagnostics = `${javaDiagnostics}${typeof message.text === "string" ? message.text : serializeExecutionError(message.text)}`.slice(-20_000);
          if (appendOutput(message.text ?? "", runState.id)) {
            appendTruncationNotice();
            socket.send(JSON.stringify({ kind: "cancel" }));
            finish(null, { truncated: true });
          }
        } else if (message.kind === "output-limit") {
          appendTruncationNotice();
          finish(null, { truncated: true });
        } else if (message.kind === "error") {
          finish(new Error(serializeExecutionError(message.text || "Docker execution failed.")));
        } else if (message.kind === "complete") {
          if (language === "Java" && message.exitCode !== 0) {
            const line = javaDiagnostics.match(/\.java:(\d+):|\.java:(\d+)\)/);
            markExecutionError(javaDiagnostics || "Java compilation or execution failed.", line ? Number(line[1] || line[2]) : undefined);
          }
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
    switchOutputMode("console");
    showTerminalOutput();
    capturedOutputLength = 0;
    const code = getSource();
    monacoApi?.editor.setModelMarkers(monacoEditor?.getModel(), "code-lab", []);
    const sourceBytes = new TextEncoder().encode(code).byteLength;
    const cProjectBytes = language === "C"
      ? Object.values(cProjectFiles).reduce((total, source) => total + new TextEncoder().encode(source).byteLength, 0)
      : 0;
    if (sourceBytes + cProjectBytes > MAX_SOURCE_BYTES) {
      writeTerminalOutput("Execution error: source and C project files are limited to 1 MB total.\r\n");
      status.textContent = "ERROR";
      return;
    }
    updateJavaFileTab(code);
    if (containerLanguages.has(language) && new TextEncoder().encode(code).byteLength > MAX_SOURCE_BYTES) {
      writeTerminalOutput("Execution error: Docker source is limited to 1 MB.\r\n");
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
      if (language === "C") {
        await checkCCompilerRuntime();
        if (!cBrowserRuntimeReady && !containerStatusKnown) await refreshContainerLanguageStatus();
        if (currentRun !== runState) return;
        if (cBrowserRuntimeReady) {
          try {
            result = await runInSandbox(code, "c", controller.signal, runState);
          } catch (error) {
            const detail = serializeExecutionError(error);
            if (!error?.cCompilerUnavailable) throw error;
            cBrowserRuntimeReady = false;
            cBrowserRuntimeKnown = true;
            cBrowserRuntimeError = detail;
            updateCLanguageCard();
            updateRuntimeBadge();
            if (!verifiedContainerLanguages.has("C")) throw error;
            if (Object.keys(cProjectFiles).length) throw new Error(`${detail}\nThe optional Docker fallback accepts only main.c; keep multi-file projects on the browser-local Clang runtime.`);
            runState.acceptingInput = true;
            result = await runInDocker(code, controller.signal, runState);
          }
        } else if (verifiedContainerLanguages.has("C")) {
          if (Object.keys(cProjectFiles).length) {
            result.unavailable = true;
            result.text = "The optional Docker fallback accepts only main.c. Install the pinned browser-local Clang package to compile additional .c/.h files.";
          } else {
            runState.acceptingInput = true;
            result = await runInDocker(code, controller.signal, runState);
          }
        } else {
          result.unavailable = true;
          result.text = `Browser-local Clang is unavailable: ${cBrowserRuntimeError} C does not require Docker; run npm --prefix frontend ci to install the pinned local compiler, or enable the verified Docker fallback.`;
        }
      } else if (language === "Java") {
        await checkJavaCompilerRuntime();
        if (currentRun !== runState) return;
        if (!javaBrowserRuntimeReady) throw new Error(`Browser-local Java runtime could not load: ${javaBrowserRuntimeError}`);
        result = await runInSandbox(code, "java", controller.signal, runState);
      } else if (browserLanguages.has(language)) {
        if (language === "Python") status.textContent = "LOADING PYTHON";
        result = await runInSandbox(code, language.toLowerCase(), controller.signal, runState);
      } else if (containerLanguages.has(language)) {
        if (!verifiedContainerLanguages.has(language)) {
          result.unavailable = true;
          result.text = containerUnavailableMessage(language);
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
      const detail = error instanceof Error && typeof error.executionOutput === "string" ? error.executionOutput : `Execution error: ${serializeExecutionError(error)}`;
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

  editor.addEventListener("input", () => {
    updateLineNumbers();
    updateJavaFileTab(editor.value);
    persistDraft();
  });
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

  document.querySelectorAll(".language-card").forEach((card) => card.addEventListener("click", () => showWorkspace(card.dataset.language)));
  backToHub.addEventListener("click", () => showHub());
  window.addEventListener("popstate", () => {
    const routeLanguage = languageFromUrl();
    if (routeLanguage) showWorkspace(routeLanguage, false);
    else showHub(false);
  });

  editorTab.addEventListener("click", () => {
    switchCodeLabTab("editor");
    void loadMonaco().then(() => { status.textContent = "READY · Monaco editor loaded"; }).catch(() => { status.textContent = "READY · basic editor fallback"; });
  });
  outputTab.addEventListener("click", () => {
    switchCodeLabTab("output");
    switchOutputMode("console");
  });
  programOutputTab.addEventListener("click", () => switchOutputMode("output"));
  consoleTab.addEventListener("click", () => switchOutputMode("console"));
  terminalTab.addEventListener("click", () => {
    switchCodeLabTab("output");
    switchOutputMode("terminal");
  });
  restartTerminal.addEventListener("click", () => void resetShellTerminal());
  editorTab.setAttribute("aria-selected", "true");
  outputTab.setAttribute("aria-selected", "false");
  editorTab.tabIndex = 0;
  outputTab.tabIndex = -1;
  programOutputTab.setAttribute("aria-selected", "false");
  consoleTab.setAttribute("aria-selected", "true");
  terminalTab.setAttribute("aria-selected", "false");
  programOutputTab.tabIndex = -1;
  consoleTab.tabIndex = 0;
  terminalTab.tabIndex = -1;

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
    switchOutputMode("console");
    terminalOutputBuffer = "";
    capturedOutputLength = 0;
    hasOutputContent = false;
    if (terminal) terminal.clear();
    else terminalHost.textContent = "";
    outputLog.textContent = "";
    previewHost.replaceChildren();
    previewHost.hidden = true;
    terminalHost.hidden = false;
    if (!currentRun) writeTerminalOutput("Output cleared.\r\n");
  });

  cancel.addEventListener("click", () => cancelCurrentRun());
  format.addEventListener("click", () => {
    const formatCurrentSource = () => {
      if (!monacoEditor) return;
      if (language === "Java") monacoEditor.setValue(formatJavaSource(monacoEditor.getValue()));
      else if (language === "C") monacoEditor.setValue(formatCSource(monacoEditor.getValue()));
      else monacoEditor.getAction("editor.action.formatDocument")?.run();
      monacoEditor.focus();
    };
    if (monacoEditor) {
      formatCurrentSource();
    } else {
      status.textContent = "LOADING EDITOR";
      void loadMonaco().then(() => {
        formatCurrentSource();
      }).catch(() => { status.textContent = "Format is unavailable; the basic editor remains ready."; });
    }
  });
  run.disabled = false;
  run.addEventListener("click", execute);

  const initialLanguage = languageFromUrl();
  if (initialLanguage) showWorkspace(initialLanguage, false);
  else {
    selectLanguage("Python");
    showHub(false);
  }
  window.addEventListener("resize", () => {
    if (!document.body.classList.contains("code-lab-workspace-mode")) return;
    const activePane = outputTab.getAttribute("aria-selected") === "true" ? "output" : "editor";
    switchCodeLabTab(activePane);
    monacoEditor?.layout();
    fitTerminal();
    fitShellTerminal();
  }, { passive: true });

  const warmMonaco = () => {
    void loadMonaco().then(() => { status.textContent = "READY · Monaco editor loaded"; }).catch(() => { status.textContent = "READY · basic editor fallback"; });
  };
  editor.addEventListener("pointerenter", warmMonaco, { once: true });
  editor.addEventListener("focus", warmMonaco, { once: true });
})();