# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: site-and-admin.spec.ts >> legacy Code Lab uses verified local runtimes and labels unavailable languages
- Location: e2e\site-and-admin.spec.ts:205:1

# Error details

```
Error: expect(locator).toHaveText(expected) failed

Locator:  locator('#runStatus')
Expected: "UNAVAILABLE"
Received: "ERROR"
Timeout:  10000ms

Call log:
  - Expect "toHaveText" locator('#runStatus') with timeout 10000ms
  - waiting for locator('#runStatus')
    23 × locator resolved to <span id="runStatus">ERROR</span>
       - unexpected value "ERROR"

```

```yaml
- text: ERROR
```

# Test source

```ts
  318 |   await setCode('first = input()\nsecond = input()\nprint(repr(first), repr(second))');
  319 |   await startRun();
  320 |   await waitForInput();
  321 |   await enterLine("");
  322 |   await waitForInput();
  323 |   await enterLine("42");
  324 |   await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
  325 |   await expect(terminalRows).toContainText("'' '42'");
  326 | 
  327 |   await setCode("print(");
  328 |   await startRun();
  329 |   await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  330 |   await expect(terminalRows).toContainText("SyntaxError");
  331 |   await setCode('raise RuntimeError("runtime failure")');
  332 |   await startRun();
  333 |   await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  334 |   await expect(terminalRows).toContainText("runtime failure");
  335 |   await setCode("while True: pass");
  336 |   await startRun();
  337 |   await expect(status).toHaveText(/^(LOADING PYTHON|RUNNING)$/);
  338 |   await page.locator("#codeRunCancel").click();
  339 |   await expect(status).toHaveText("CANCELLED");
  340 |   await setCode('return fetch("https://example.com/").then((response) => console.log(response.status));');
  341 |   await startRun();
  342 |   await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  343 |   expect(exampleRequests).toEqual([]);
  344 | 
  345 |   await page.locator('.language-card[data-language="JavaScript"]').click();
  346 |   await setCode('console.log("Hello, World!");\nconst values = [Number(input()), Number(input()), Number(input())];\nfunction largest(items) { let result = items[0]; for (const value of items) { if (value > result) result = value; } return result; }\nconsole.log(largest(values));');
  347 |   await startRun();
  348 |   for (const value of ["12", "42", "8"]) {
  349 |     await waitForInput();
  350 |     await enterLine(value);
  351 |   }
  352 |   await expect(status).toHaveText("COMPLETED");
  353 |   await expect(terminalRows).toContainText("Hello, World!");
  354 |   await expect(terminalRows).toContainText("42");
  355 |   await setCode("function {");
  356 |   await startRun();
  357 |   await expect(status).toHaveText("ERROR");
  358 |   await expect(terminalRows).toContainText("SyntaxError");
  359 |   await setCode('throw new Error("runtime failure")');
  360 |   await startRun();
  361 |   await expect(status).toHaveText("ERROR");
  362 |   await expect(terminalRows).toContainText("runtime failure");
  363 |   await setCode("while (true) {}");
  364 |   await startRun();
  365 |   await expect(status).toHaveText("RUNNING");
  366 |   await page.locator("#codeRunCancel").click();
  367 |   await expect(status).toHaveText("CANCELLED");
  368 | 
  369 |   await page.locator('.language-card[data-language="TypeScript"]').click();
  370 |   await setCode('console.log("Hello, World!");\nconst values = [Number(input()), Number(input()), Number(input())];\nconsole.log("largest:", Math.max(...values));');
  371 |   await startRun();
  372 |   for (const value of ["12", "42", "8"]) {
  373 |     await waitForInput();
  374 |     await enterLine(value);
  375 |   }
  376 |   await expect(status).toHaveText("COMPLETED");
  377 |   await expect(terminalRows).toContainText("Hello, World!");
  378 |   await expect(terminalRows).toContainText("largest: 42");
  379 |   await setCode("const broken: string = ;");
  380 |   await startRun();
  381 |   await expect(status).toHaveText("ERROR");
  382 |   await expect(terminalRows).toContainText("TypeScript transpilation failed");
  383 |   await setCode('throw new Error("TypeScript runtime failure");');
  384 |   await startRun();
  385 |   await expect(status).toHaveText("ERROR");
  386 |   await expect(terminalRows).toContainText("TypeScript runtime failure");
  387 |   await setCode("while (true) {}");
  388 |   await startRun();
  389 |   await expect(status).toHaveText("RUNNING");
  390 |   await page.locator("#codeRunCancel").click();
  391 |   await expect(status).toHaveText("CANCELLED");
  392 | 
  393 |   await page.locator('.language-card[data-language="SQL"]').click();
  394 |   await setCode("CREATE TABLE students(name TEXT, score INTEGER); INSERT INTO students VALUES ('Ada', 99), ('Grace', 95); SELECT name, score FROM students ORDER BY score DESC;");
  395 |   await startRun();
  396 |   await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
  397 |   await expect(terminalRows).toContainText("Ada");
  398 |   await expect(terminalRows).toContainText("Grace");
  399 |   await setCode("SELEC missing FROM students;");
  400 |   await startRun();
  401 |   await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  402 |   await expect(terminalRows).toContainText("Error");
  403 | 
  404 |   await page.locator('.language-card[data-language="HTML"]').click();
  405 |   await setCode("<!doctype html><h1>Sandboxed preview</h1>");
  406 |   await startRun();
  407 |   await expect(page.frameLocator(".html-preview").locator("h1")).toHaveText("Sandboxed preview");
  408 |   await page.getByRole("tab", { name: "Editor" }).click();
  409 |   await expect(page.locator(".monaco-editor")).toBeVisible();
  410 |   await page.locator('.language-card[data-language="Java"]').click();
  411 |   await expect(page.locator("#editorLanguage")).toHaveText("Java");
  412 |   await setCode('public class Main { public static void main(String[] args) { System.out.println("Java container runtime"); } }');
  413 |   await startRun();
  414 |   if (await hasVerifiedDockerRuntime("Java")) {
  415 |     await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
  416 |     await expect(terminalRows).toContainText("Java container runtime");
  417 |   } else {
> 418 |     await expect(status).toHaveText("UNAVAILABLE");
      |                          ^ Error: expect(locator).toHaveText(expected) failed
  419 |     await expect(terminalRows).toContainText("Java is disabled until its pinned Docker image passes");
  420 |   }
  421 |   expect(compilerRequests).toEqual([]);
  422 |   expect(pageErrors).toEqual([]);
  423 | });
  424 | 
  425 | test("admin login uses server auth and debounces record search", async ({ page }) => {
  426 |   const username = process.env.E2E_ADMIN_USERNAME;
  427 |   const password = process.env.E2E_ADMIN_PASSWORD;
  428 |   test.skip(!username || !password, "Compose integration credentials were not provided.");
  429 |   await page.setViewportSize({ width: 360, height: 900 });
  430 |   await page.goto("/admin/");
  431 |   await page.getByLabel("Super Admin ID or Admin ID").fill(username!);
  432 |   await page.getByLabel("Password").fill(password!);
  433 |   await page.getByRole("button", { name: "Sign in securely" }).click();
  434 |   await expect(page.locator("#app")).toBeVisible();
  435 |   await expect(page.locator("#heading")).toHaveText("Executive overview");
  436 |   await expect(page.locator("#nav")).toContainText("Events");
  437 |   expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  438 | 
  439 |   await page.locator("#nav").getByRole("button", { name: "Events" }).click();
  440 |   const search = page.locator('[data-admin-search="events"]');
  441 |   await expect(search).toBeVisible();
  442 |   let listRequests = 0;
  443 |   page.on("request", (request) => {
  444 |     const url = new URL(request.url());
  445 |     if (url.pathname === "/api/admin/records/event" && url.searchParams.has("search")) listRequests += 1;
  446 |   });
  447 |   await search.fill("w");
  448 |   await search.fill("wo");
  449 |   await search.fill("workshop");
  450 |   await expect(page.locator(".record-empty-state")).toContainText("No records match these filters.");
  451 |   await expect(page.locator(".record-pagination")).toBeVisible();
  452 |   expect(listRequests).toBe(1);
  453 | 
  454 |   await page.locator("#nav").getByRole("button", { name: "My devices" }).click();
  455 |   await expect(page.locator("#content")).toContainText("My devices");
  456 |   await expect(page.locator("#sessionList .account-card")).not.toHaveCount(0);
  457 |   await expect(page.locator("#sessionList")).not.toContainText(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
  458 | });
```