import { expect, test, type Page } from "@playwright/test";

const codeEditor = (page: Page) => page.locator(".monaco-editor .view-lines").first();
const standardOutput = (page: Page) => page.locator(".execution-output-block").nth(0).locator(".execution-output");
const standardError = (page: Page) => page.locator(".execution-output-block").nth(1).locator(".execution-output");
const resultSummary = (page: Page) => page.locator(".run-result-summary");

function captureExternalRequests(page: Page, destination: string[]) {
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === "null" || !["http:", "https:"].includes(url.protocol)) return;
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") destination.push(url.origin);
  });
}

async function openCodeLab(page: Page) {
  const browserErrors: string[] = [];
  const failedRequests: string[] = [];
  let runnerCsp = "";
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("requestfailed", (request) => failedRequests.push(`${request.url()}: ${request.failure()?.errorText ?? "failed"}`));
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/code-lab/runner") {
      runnerCsp = response.headers()["content-security-policy"] ?? "";
    }
  });
  await page.goto("/code-lab");
  await expect(page.getByRole("heading", { name: "Online compilers" })).toBeVisible();
  await page.getByRole("button", { name: "Open Python editor" }).click();
  await expect(page.getByRole("heading", { name: "Python Online Editor" })).toBeVisible();
  await expect(page.getByRole("button", { name: "All compilers" })).toBeVisible();
  try {
    await expect(page.locator(".monaco-editor")).toBeVisible();
    await expect(page.locator(".runner-connection")).toHaveText("Runner ready");
    expect(browserErrors.filter((message) => /style-src|inline style/i.test(message))).toEqual([]);
  } catch (error) {
    const readText = (locator: ReturnType<Page["locator"]>) =>
      locator.textContent({ timeout: 1_000 }).catch(() => null);
    const runnerStatus = await page.frameLocator('iframe[title="Isolated Code Lab runner"]')
      .locator("#runner-status")
      .textContent({ timeout: 1_000 })
      .catch(() => null);
    const diagnostics = {
      browserErrors: browserErrors.slice(0, 8).map((message) => message.slice(0, 320)),
      failedRequests: failedRequests.slice(0, 8),
      runnerCsp,
      runnerStatus,
      parentStatus: await readText(page.locator(".execution-status")),
      frameUrls: page.frames().map((frame) => frame.url()),
      pageUrl: page.url(),
    };
    await test.info().attach("code-lab-load-diagnostics", {
      body: JSON.stringify(diagnostics, null, 2),
      contentType: "application/json",
    });
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nBrowser diagnostics: ${JSON.stringify(diagnostics)}`);
  }
}

async function selectLanguage(page: Page, language: "Python" | "JavaScript" | "TypeScript" | "Java" | "HTML" | "C" | "C++" | "C#" | "PHP" | "Go" | "Rust" | "Ruby" | "R" | "Swift" | "Kotlin" | "Scala" | "Dart" | "Julia") {
  await page.locator(".language-option").filter({ has: page.getByText(language, { exact: true }) }).click();
}

async function setProgram(page: Page, source: string, input = "") {
  const editor = codeEditor(page);
  await page.evaluate(async (program) => {
    type EditorModel = { setValue: (value: string) => void };
    type MonacoModule = { editor: { getModels: () => EditorModel[] } };
    type RequireAmd = (modules: string[], callback: (module: MonacoModule) => void) => void;
    const globalScope = window as unknown as { monaco?: MonacoModule; require?: RequireAmd };
    const monaco = globalScope.monaco ?? await new Promise<MonacoModule>((resolve, reject) => {
      if (!globalScope.require) {
        reject(new Error("The local Monaco AMD loader is unavailable."));
        return;
      }
      globalScope.require(["vs/editor/editor.main"], resolve);
    });
    const model = monaco.editor.getModels()[0];
    if (!model) throw new Error("The Monaco editor model is unavailable.");
    model.setValue(program);
  }, source);
  await expect.poll(async () => (await editor.textContent())?.replace(/\s+/g, "") ?? "")
    .toContain(source.replace(/\s+/g, ""));
  const programInput = page.locator("#program-input");
  if (await programInput.count() && await programInput.isEnabled()) await programInput.fill(input);
}

async function runToCompletion(page: Page, source: string, input = "", timeoutMs = 30_000) {
  await setProgram(page, source, input);
  await page.locator("#run-code-button").click();
  await expect(resultSummary(page)).toContainText(/Status: (completed|failed|timed-out|limited)/, { timeout: timeoutMs });
  const safeText = async (locator: ReturnType<Page["locator"]>) =>
    locator.textContent({ timeout: 1_000 }).catch(() => "<unavailable>");
  const diagnostics = {
    result: await safeText(resultSummary(page)),
    status: await safeText(page.locator(".execution-status")),
    stdout: await safeText(standardOutput(page)),
    stderr: await safeText(standardError(page)),
    executionError: await safeText(page.locator(".execution-error")),
    source: await safeText(codeEditor(page)),
  };
  if (!diagnostics.result?.includes("Status: completed") || diagnostics.stdout === "No standard output yet.") {
    throw new Error(`The run did not complete with output. Details: ${JSON.stringify(diagnostics)}`);
  }
}

async function respectCooldown(page: Page) {
  await page.waitForTimeout(1_050);
}

test("serves Monaco's versioned AMD loader from the local npm package", async ({ request }) => {
  const response = await request.get("/monaco/0.58.0/vs/loader.js");
  const body = await response.text();
  expect(response.status(), body).toBe(200);
  expect(body).toContain("AMDLoader");
});

test("serves only the pinned local TypeScript compiler asset", async ({ request }) => {
  const response = await request.get("/typescript/5.9.3/typescript.js");
  const body = await response.text();
  expect(response.status(), body.slice(0, 300)).toBe(200);
  expect(response.headers()["content-type"]).toContain("javascript");
  expect(response.headers()["access-control-allow-origin"]).toBe("*");
  expect(response.headers()["cross-origin-resource-policy"]).toBe("cross-origin");
  expect(body.length).toBeGreaterThan(500_000);
  expect(body).toContain("transpileModule");
  expect((await request.get("/typescript/0.0.0/typescript.js")).status()).toBe(404);
  expect((await request.get("/typescript/5.9.3/typescript.js.map")).status()).toBe(404);
});

test("serves the pinned local WebAssembly runtime entry points", async ({ request }) => {
  const runtimeEntrypoints = [
    "/assets/vendor/code-playpad/0.23.2/dist/standalone.js",
    "/assets/vendor/dart-wasm/0.7.0/dart-wasm.iife.js",
    "/assets/vendor/swift-wasm/0.1.0/dist/swift-wasm.iife.js",
    "/assets/vendor/kotlin-wasm/0.4.1/dist/kotlin-wasm.global.js",
    "/assets/vendor/scala-wasm/0.1.2/dist/scala-wasm.iife.js",
  ];

  for (const path of runtimeEntrypoints) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"], path).toContain("javascript");
  }
});

test("keeps the normal page CSP strict and scopes runner worker/WASM policy to its isolated route", async ({ page }) => {
  let runnerCsp = "";
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/code-lab/runner") {
      runnerCsp = response.headers()["content-security-policy"] ?? "";
    }
  });
  const response = await page.goto("/code-lab");
  await page.getByRole("button", { name: "Open Python editor" }).click();
  await expect(page.locator(".runner-connection")).toHaveText("Runner ready");

  const origin = new URL(response!.url()).origin;
  const pageCsp = response!.headers()["content-security-policy"] ?? "";
  expect(pageCsp).toContain("style-src-attr 'unsafe-inline'");
  expect(pageCsp).toMatch(/style-src-elem 'self'[^;]*'unsafe-inline'/);
  expect(pageCsp).toMatch(/script-src 'self' 'nonce-/);
  expect(pageCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(runnerCsp).toContain("default-src 'none'");
  expect(runnerCsp).toContain("frame-ancestors 'self'");
  expect(runnerCsp).toContain(`script-src ${origin}/code-lab/runner/ ${origin}/assets/vendor/ ${origin}/pyodide/ ${origin}/typescript/`);
  expect(runnerCsp).toContain(`connect-src ${origin}/code-lab/runner/workers/ ${origin}/assets/vendor/ ${origin}/pyodide/`);
  expect(runnerCsp).toContain("https://cdn.jsdelivr.net/npm/@code-playpad/");
  expect(runnerCsp).toContain("'wasm-unsafe-eval'");
  expect(runnerCsp).not.toContain("connect-src 'self'");
  expect(runnerCsp).toContain("unsafe-inline");
});

test("Python function definitions execute and print their result", async ({ page }) => {
  test.setTimeout(45_000);
  await openCodeLab(page);
  await selectLanguage(page, "Python");
  await runToCompletion(page, "square = lambda value: value * value\nprint(square(7))");
  await expect(standardOutput(page)).toContainText("49");
});

test("submits server languages through the queued Flask API route", async ({ page }) => {
  test.setTimeout(120_000);
  const submittedLanguages: string[] = [];
  let jobPolls = 0;
  await page.route("**/api/code-lab/languages", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ languages: ["python", "java", "c", "cpp", "csharp", "php", "go", "rust", "ruby", "r", "kotlin", "scala", "dart", "swift"].map((id) => ({ id, supported: true })) }),
  }));
  await page.route("**/api/code-lab/run", async (route) => {
    const body = route.request().postDataJSON() as { language?: unknown; code?: unknown; stdin?: unknown };
    if (typeof body.language === "string") submittedLanguages.push(body.language);
    expect(body.code).toContain("Hello, IT Club!");
    expect(body.stdin).toBe("");
    jobPolls = 0;
    await route.fulfill({
      status: 202,
      contentType: "application/json",
      body: JSON.stringify({ job_id: "12345678-1234-5678-1234-567812345678", status: "queued" }),
    });
  });
  await page.route("**/api/code-lab/jobs/**", async (route) => {
    jobPolls += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(jobPolls === 1
        ? { status: "queued", queue_position: 0 }
        : { status: "finished", result: { stdout: "Hello, IT Club!\\n", stderr: "", compile_error: null, runtime_error: null, execution_time_ms: 11, exit_code: 0, timed_out: false, output_limited: false } }),
    });
  });

  await page.goto("/code-lab");
  await page.getByRole("button", { name: "Open Python editor" }).click();
  await expect(page.locator(".runner-connection")).toHaveText("Sandbox API ready");
  for (const language of ["Python", "Java", "C", "C++", "C#", "PHP", "Go", "Rust", "Ruby", "R", "Kotlin", "Scala", "Dart", "Swift"] as const) {
    await selectLanguage(page, language);
    await expect(page.locator("#run-code-button")).toBeEnabled();
    await page.locator("#run-code-button").click();
    await expect(resultSummary(page)).toContainText("Status: completed", { timeout: 10_000 });
    await expect(standardOutput(page)).toContainText("Hello, IT Club!");
    await respectCooldown(page);
  }
  expect(submittedLanguages).toEqual(["python", "java", "c", "cpp", "csharp", "php", "go", "rust", "ruby", "r", "kotlin", "scala", "dart", "swift"]);
});

test("requires the Flask sandbox for C-family and compiled toolchains without a reliable browser fallback", async ({ page }) => {
  await openCodeLab(page);
  for (const language of ["C", "C++", "C#", "Go", "Rust"] as const) {
    await selectLanguage(page, language);
    await expect(page.locator("#run-code-button")).toBeDisabled();
    await expect(page.locator(".unavailable-notice")).toContainText("requires the Flask sandbox");
  }
});

test("TypeScript transpiles locally and runs in the isolated JavaScript Worker", async ({ page }) => {
  test.setTimeout(120_000);
  const externalRequests: string[] = [];
  const requestBodies: string[] = [];
  captureExternalRequests(page, externalRequests);
  page.on("request", (request) => {
    if (request.postData()) requestBodies.push(request.postData()!);
  });
  await openCodeLab(page);
  await selectLanguage(page, "TypeScript");
  await expect(page.locator("#run-code-button")).toBeEnabled();

  await runToCompletion(page, 'const greeting: string = "Hello from TypeScript";\nconsole.log(greeting);');
  await expect(standardOutput(page)).toContainText("Hello from TypeScript");
  await respectCooldown(page);

  await runToCompletion(page, "const first: number = Number(input());\nconst second: number = Number(input());\nconst third: number = Number(input());\nconsole.log(Math.max(first, second, third));", "12\n42\n7");
  await expect(standardOutput(page)).toContainText("42");
  await respectCooldown(page);

  await runToCompletion(page, "function square(value: number): number { return value * value; }\nconst values: number[] = [2, 4, 6];\nfor (const value of values) console.log(value);\nconsole.log(square(7));");
  await expect(standardOutput(page)).toContainText("2\n4\n6");
  await expect(standardOutput(page)).toContainText("49");
  await respectCooldown(page);

  await setProgram(page, "const broken: number = ;");
  await page.locator("#run-code-button").click();
  await expect(resultSummary(page)).toContainText("Status: failed", { timeout: 30_000 });
  await expect(page.locator(".execution-error")).toContainText("TypeScript transpilation failed");
  await expect(page.locator(".execution-error")).toContainText("line 1");
  await expect(page.locator(".monaco-editor .squiggly-error").first()).toBeVisible();
  await respectCooldown(page);

  await setProgram(page, 'throw new Error("TypeScript runtime marker");');
  await page.locator("#run-code-button").click();
  await expect(page.locator(".execution-error")).toContainText("TypeScript runtime marker", { timeout: 30_000 });
  await respectCooldown(page);

  await setProgram(page, "while (true) {};");
  await page.locator("#run-code-button").click();
  await expect(page.locator("#stop-run-button")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#stop-run-button").click();
  await expect(resultSummary(page)).toContainText("Status: cancelled");
  await expect(page.locator(".runner-connection")).toHaveText("Browser runner ready", { timeout: 10_000 });

  expect(externalRequests).toEqual([]);
  expect(requestBodies).toEqual([]);
});

test("Python runtime asset failures are visible and recover on retry", async ({ page }) => {
  test.setTimeout(60_000);
  let blockedPyodideAsset = false;
  await page.route("**/pyodide/0.29.3/pyodide.js", async (route) => {
    if (!blockedPyodideAsset) {
      blockedPyodideAsset = true;
      await route.abort();
      return;
    }
    await route.continue();
  });
  await openCodeLab(page);
  await selectLanguage(page, "Python");
  await setProgram(page, 'print("retry succeeded")');
  await page.locator("#run-code-button").click();
  await expect(resultSummary(page)).toContainText("Status: failed", { timeout: 30_000 });
  await expect(page.locator(".execution-status")).toContainText("Local runtime failed to load");
  await expect(page.locator(".execution-error")).toContainText("failed to load");
  expect(blockedPyodideAsset).toBe(true);

  await respectCooldown(page);
  await page.locator("#run-code-button").click();
  await expect(resultSummary(page)).toContainText("Status: completed", { timeout: 30_000 });
  await expect(standardOutput(page)).toContainText("retry succeeded");
});

test("Python runs programs with fresh stdin, streams, and diagnostics locally", async ({ page }) => {
  test.setTimeout(80_000);
  const externalRequests: string[] = [];
  const payloads: string[] = [];
  captureExternalRequests(page, externalRequests);
  page.on("request", (request) => {
    if (request.postData()) payloads.push(request.postData()!);
  });
  await openCodeLab(page);
  await selectLanguage(page, "Python");

  await runToCompletion(page, 'print("Hello, World!")');
  await expect(standardOutput(page)).toContainText("Hello, World!");
  await respectCooldown(page);

  await runToCompletion(page, "a = int(input())\nb = int(input())\nc = int(input())\nprint(max(a, b, c))", "12\n42\n7");
  await expect(standardOutput(page)).toContainText("42");
  await expect(resultSummary(page)).toContainText("Application exit status: 0");
  await expect(resultSummary(page)).toContainText(/Elapsed: [\d.]+ s/);
  await respectCooldown(page);

  await runToCompletion(page, "print(input())", "first run");
  await expect(standardOutput(page)).toContainText("first run");
  await respectCooldown(page);
  await runToCompletion(page, "print(input())", "second run");
  await expect(standardOutput(page)).toContainText("second run");
  await respectCooldown(page);

  await runToCompletion(page, "for number in range(3):\n    print(number)");
  await expect(standardOutput(page)).toContainText("0\n1\n2");
  await respectCooldown(page);

  await runToCompletion(page, "square = lambda value: value * value\nprint(square(7))");
  await expect(standardOutput(page)).toContainText("49");
  await respectCooldown(page);

  await runToCompletion(page, "values = [2, 4, 6]\nprint(sum(values))");
  await expect(standardOutput(page)).toContainText("12");
  await respectCooldown(page);

  await runToCompletion(page, "first = input()\nblank = input()\nlast = input()\nprint(repr((first, blank, last)))", "12\n\n42");
  await expect(standardOutput(page)).toContainText("('12', '', '42')");
  await respectCooldown(page);

  await runToCompletion(page, "import sys\nprint(repr(sys.stdin.read()))", "alpha\n\nbeta\n");
  await expect(standardOutput(page)).toContainText("'alpha\\n\\nbeta\\n'");
  await respectCooldown(page);

  await setProgram(page, "if True print('bad')");
  await page.locator("#run-code-button").click();
  await expect(page.locator(".execution-error")).toContainText("SyntaxError", { timeout: 30_000 });
  await expect(page.locator(".monaco-editor .squiggly-error").first()).toBeVisible();
  await expect(resultSummary(page)).toContainText("Application exit status: 1");
  await respectCooldown(page);

  await setProgram(page, "print(1 / 0)");
  await page.locator("#run-code-button").click();
  await expect(page.locator(".execution-error")).toContainText("ZeroDivisionError", { timeout: 30_000 });
  await respectCooldown(page);

  expect(externalRequests).toEqual([]);
  expect(payloads.join("\n")).not.toContain("Hello, World!");
});

test("Python watchdog terminates an infinite loop in a fresh browser Worker", async ({ page }) => {
  test.setTimeout(45_000);
  await openCodeLab(page);
  await selectLanguage(page, "Python");
  await setProgram(page, "while True:\n    pass");
  await page.locator("#run-code-button").click();
  await expect(resultSummary(page)).toContainText("Status: timed-out", { timeout: 35_000 });
  await expect(page.locator(".execution-error")).toContainText("watchdog");
});

test("Monaco shortcuts, find/replace, and responsive layout work", async ({ page }) => {
  test.setTimeout(45_000);
  await openCodeLab(page);
  await selectLanguage(page, "JavaScript");
  await setProgram(page, 'console.log("keyboard run");');

  await codeEditor(page).click({ position: { x: 120, y: 12 } });
  await page.keyboard.press("Control+S");
  await expect(page.locator(".execution-status")).toContainText("Snippet saved in this browser only");

  await codeEditor(page).click({ position: { x: 120, y: 12 } });
  await page.keyboard.press("Control+Enter");
  await expect(resultSummary(page)).toContainText("Status: completed");
  await expect(standardOutput(page)).toContainText("keyboard run");

  await page.getByRole("button", { name: "Find", exact: true }).click();
  await expect(page.locator(".find-widget")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(page.locator(".find-widget")).toBeVisible();
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.locator(".execution-status")).toContainText("Applied the local Monaco formatter");

  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 360, height: 800 }]) {
    await page.setViewportSize(viewport);
    const dimensions = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>(".code-lab-page");
      const workspace = document.querySelector<HTMLElement>(".code-lab-layout");
      return {
        viewport: window.innerWidth,
        mainScrollWidth: main?.scrollWidth ?? 0,
        mainClientWidth: main?.clientWidth ?? 0,
        workspaceRight: workspace?.getBoundingClientRect().right ?? 0,
      };
    });
    if (dimensions.mainScrollWidth > dimensions.mainClientWidth + 1 || dimensions.workspaceRight > dimensions.viewport + 1) {
      const overflowingElements = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("body *"))
        .map((element) => ({
          tag: element.tagName,
          className: typeof element.className === "string" ? element.className : "",
          left: Math.round(element.getBoundingClientRect().left),
          right: Math.round(element.getBoundingClientRect().right),
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        }))
        .filter((element) => element.right > window.innerWidth + 1 || element.scrollWidth > element.clientWidth + 1)
        .slice(0, 12));
      throw new Error(`Horizontal overflow at ${viewport.width}px: ${JSON.stringify(overflowingElements)}`);
    }
    await expect(page.locator(".monaco-editor")).toBeVisible();
  }
});

test("HTML editor keeps a live sandboxed preview beside the source", async ({ page }) => {
  await openCodeLab(page);
  await selectLanguage(page, "HTML");

  const previewFrame = page.locator('iframe[title="Live HTML preview"]');
  const preview = page.frameLocator('iframe[title="Live HTML preview"]');
  await expect(previewFrame).toHaveAttribute("sandbox", "allow-scripts");
  await setProgram(page, "<main><h1>Live preview works</h1></main>");
  await expect(preview.locator("h1")).toHaveText("Live preview works");

  await setProgram(page, "<main><h1>Updated while typing</h1></main>");
  await expect(preview.locator("h1")).toHaveText("Updated while typing");
  await page.getByRole("tab", { name: "Console" }).click();
  await expect(page.locator(".html-console-panel")).toBeVisible();
  await page.getByRole("tab", { name: "Browser" }).click();
  await expect(previewFrame).toBeVisible();

  await page.setViewportSize({ width: 360, height: 800 });
  await page.locator("#mobile-preview-tab").click();
  await expect(page.locator(".mobile-live-preview")).toBeVisible();
  await page.locator("#mobile-code-tab").click();
  await expect(page.locator(".code-editor-frame")).toBeVisible();
});

test("JavaScript supports input, stdout/stderr, diagnostics, output bounds, Stop, and unavailable languages", async ({ page }) => {
  test.setTimeout(120_000);
  const externalRequests: string[] = [];
  const runnerNetworkRequests: string[] = [];
  const requestBodies: string[] = [];
  captureExternalRequests(page, externalRequests);
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/codelab-network-test") runnerNetworkRequests.push(request.url());
    if (request.postData()) requestBodies.push(request.postData()!);
  });
  await openCodeLab(page);
  await selectLanguage(page, "JavaScript");

  await runToCompletion(page, 'console.log("Hello, World!")');
  await expect(standardOutput(page)).toContainText("Hello, World!");
  await page.evaluate(() => sessionStorage.setItem("itclub-code-lab-run-cooldown-v1", String(Date.now())));
  await page.locator("#run-code-button").click();
  await expect(page.locator(".execution-status")).toContainText("Please wait");
  await respectCooldown(page);

  await runToCompletion(page, "const a = Number(input());\nconst b = Number(input());\nconst c = Number(input());\nconsole.log(Math.max(a, b, c));", "12\n42\n7");
  await expect(standardOutput(page)).toContainText("42");
  await respectCooldown(page);

  await runToCompletion(page, "console.log(input());", "first run");
  await expect(standardOutput(page)).toContainText("first run");
  await respectCooldown(page);
  await runToCompletion(page, "console.log(input());", "second run");
  await expect(standardOutput(page)).toContainText("second run");
  await respectCooldown(page);

  await runToCompletion(page, "for (let number = 0; number < 3; number++) console.log(number);");
  await expect(standardOutput(page)).toContainText("0\n1\n2");
  await respectCooldown(page);

  await runToCompletion(page, "function square(value) { return value * value; }\nconsole.log(square(7));");
  await expect(standardOutput(page)).toContainText("49");
  await respectCooldown(page);

  await runToCompletion(page, "const values = [2, 4, 6];\nconsole.log(values.reduce((sum, value) => sum + value, 0));");
  await expect(standardOutput(page)).toContainText("12");
  await respectCooldown(page);

  await runToCompletion(page, "console.log(JSON.stringify([input(), input(), input()]));", "12\n\n42");
  await expect(standardOutput(page)).toContainText('["12","","42"]');
  await respectCooldown(page);

  await runToCompletion(page, 'console.warn("warning stream");\nconsole.log("normal stream");');
  await expect(standardOutput(page)).toContainText("normal stream");
  await expect(standardError(page)).toContainText("warning stream");
  await respectCooldown(page);

  await setProgram(page, "const = 2;");
  await page.locator("#run-code-button").click();
  await expect(page.locator(".execution-error")).toContainText("SyntaxError", { timeout: 30_000 });
  await expect(page.locator(".monaco-editor .squiggly-error").first()).toBeVisible();
  await respectCooldown(page);

  await setProgram(page, 'throw new Error("runtime marker");');
  await page.locator("#run-code-button").click();
  await expect(page.locator(".execution-error")).toContainText("runtime marker", { timeout: 30_000 });
  await respectCooldown(page);

  await setProgram(page, 'console.log("x".repeat(100_001));');
  await page.locator("#run-code-button").click();
  await expect(resultSummary(page)).toContainText("Status: limited", { timeout: 30_000 });
  await expect(standardOutput(page)).toContainText("xxx");
  await respectCooldown(page);

  await setProgram(page, 'await Promise.all([fetch("https://example.invalid/private-code"), fetch(new URL("/api/codelab-network-test", self.location.href))]);');
  await page.locator("#run-code-button").click();
  await expect(page.locator(".execution-error")).toBeVisible({ timeout: 30_000 });
  expect(externalRequests).toEqual([]);
  expect(runnerNetworkRequests).toEqual([]);
  expect(requestBodies.join("\n")).not.toContain("private-code");
  await respectCooldown(page);

  await setProgram(page, "while (true) {};");
  await page.locator("#run-code-button").click();
  await expect(page.locator("#stop-run-button")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#stop-run-button").click();
  await expect(resultSummary(page)).toContainText("Status: cancelled");
  await expect(page.locator(".runner-connection")).toHaveText("Browser runner ready", { timeout: 10_000 });

  await selectLanguage(page, "Julia");
  await expect(page.locator("#run-code-button")).toBeDisabled();
  await expect(page.locator(".unavailable-notice")).toContainText("Execution is unavailable");
  expect(externalRequests).toEqual([]);
});
