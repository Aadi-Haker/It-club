import { expect, test } from "@playwright/test";

const viewports = [360, 390, 768, 1024, 1366, 1920];

for (const width of viewports) {
  test(`public pages stay usable at ${width}px`, async ({ page }) => {
    const pageErrors: string[] = [];
    const cspErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && /content security policy|refused to/i.test(message.text())) {
        cspErrors.push(message.text());
      }
    });
    await page.route("**/api/public/events*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.setViewportSize({ width, height: 900 });

    await page.goto("/index.html");
    await expect(page.locator("#featuredEventCard")).toBeVisible();
    await expect(page.locator(".club-footer")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await page.locator('script[src*="ghost-terminal.js"]').count()).toBe(0);
    if (width <= 720) {
      const menu = page.locator("#mobileToggle");
      await menu.focus();
      await page.keyboard.press("Enter");
      await expect(menu).toHaveAttribute("aria-expanded", "true");
      expect(await menu.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await page.keyboard.press("Enter");
      await expect(menu).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator('#contactPageForm input[name="name"]')).toHaveCSS("min-height", "44px");
    }

    await page.goto("/events.html");
    await expect(page.getByText("No published events yet.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.goto("/team.html");
    const photo = page.locator(".team-photo").first();
    await photo.scrollIntoViewIfNeeded();
    await expect(photo).toHaveJSProperty("naturalWidth", 1080);
    expect(await photo.evaluate((image) => (image as HTMLImageElement).currentSrc)).toMatch(/\.webp$/);
    await expect(photo).toHaveAttribute("loading", "lazy");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const path of ["/community.html", "/gallery.html", "/join.html", "/programs.html", "/results.html"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} at ${width}px`).toBeLessThanOrEqual(width);
    }
    expect(pageErrors).toEqual([]);
    expect(cspErrors).toEqual([]);
  });
}

test("public navigation prefetches eligible pages without intercepting navigation", async ({ page }) => {
  await page.goto("/index.html");
  const eventsLink = page.locator('a[href="events.html"]').first();
  await eventsLink.hover();
  const prefetchHint = page.locator('link[rel="prefetch"]');
  await expect(prefetchHint).toHaveCount(1);
  await expect(prefetchHint).toHaveAttribute("href", /\/events\.html$/);

  await page.evaluate(() => {
    for (const href of ["/admin/", "/api/health/live", "/api/auth/logout", "/logout"]) {
      const link = document.createElement("a");
      link.href = href;
      document.body.append(link);
      link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    }
  });
  await page.waitForTimeout(140);
  const prefetchedUrls = await prefetchHint.evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
  expect(prefetchedUrls).toHaveLength(1);
  expect(prefetchedUrls.some((url) => /\/admin\/|\/api\/|\/logout(?:$|[?#])/i.test(url))).toBe(false);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".btn").first()).toHaveCSS("transition-duration", "0s");
});

test("event skeleton respects reduced motion and resolves to an empty state", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let releaseResponse: () => void = () => undefined;
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  await page.route("**/api/public/events*", async (route) => {
    await responseGate;
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.goto("/events.html", { waitUntil: "domcontentloaded" });
  const skeleton = page.locator("#eventsGrid .event-skeleton").first();
  try {
    await expect(page.locator("#eventsGrid .event-skeleton")).toHaveCount(3);
    expect(await skeleton.locator(".skeleton-pulse").first().evaluate((element) => getComputedStyle(element).animationDuration)).toBe("0s");
  } finally {
    releaseResponse();
  }
  await expect(page.getByText("No published events yet.")).toBeVisible();
});

test("Admin gallery keeps server pagination and virtualizes photo cards", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: '{"detail":"Authentication required"}' }));
  await page.goto("/admin/");
  await page.evaluate(async () => {
    const adminWindow = window as unknown as Window & {
      req: (path: string) => Promise<unknown>;
      adminPrincipal: { username: string; role: string; is_super_admin: boolean; permissions: string[] };
      AdminGallery: { render: (container: HTMLElement) => Promise<void> };
      galleryPageRequests: number[];
    };
    adminWindow.adminPrincipal = {
      username: "gallery-e2e",
      role: "super_admin",
      is_super_admin: true,
      permissions: ["gallery:read", "gallery:edit", "gallery:upload", "gallery:publish", "gallery:delete"],
    };
    adminWindow.galleryPageRequests = [];
    adminWindow.req = async (path) => {
      if (path === "/api/admin/gallery/albums") return [{
        id: 1, title: "Virtualization test", slug: "virtualization-test", category: "event", description: "",
        album_date: null, sort_order: 0, published: false, cover_photo_id: null, cover_url: "", photo_count: 120,
      }];
      const requestUrl = new URL(path, location.origin);
      const pageNumber = Number(requestUrl.searchParams.get("page"));
      const pageSize = Number(requestUrl.searchParams.get("page_size"));
      adminWindow.galleryPageRequests.push(pageNumber);
      const items = Array.from({ length: pageSize }, (_, index) => {
        const id = (pageNumber - 1) * pageSize + index + 1;
        return { id, album_id: 1, album_title: "Virtualization test", category: "event", caption: `Photo ${id}`,
          date: null, photo_date: "", sort_order: id, width: 320, height: 240,
          src: `/api/admin/gallery/photos/${id}/image`, thumbnail: `/api/admin/gallery/photos/${id}/thumbnail`, published: false };
      });
      return { items, total: 120, page: pageNumber, page_size: pageSize, pages: 2 };
    };
    const host = document.createElement("main");
    host.id = "galleryVirtualizationTest";
    document.body.append(host);
    await adminWindow.AdminGallery.render(host);
  });

  await page.getByRole("button", { name: "Manage photos" }).click();
  const photoList = page.locator(".gallery-photo-list");
  await expect(page.locator(".gallery-photo-pagination")).toContainText("120 photos · page 1 of 2");
  expect(await photoList.locator("[data-photo-card]").count()).toBeLessThan(20);
  await photoList.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event("scroll"));
  });
  await expect(photoList.locator('[data-photo-card="60"]')).toBeVisible();
  expect(await photoList.locator("[data-photo-card]").count()).toBeLessThan(20);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator(".gallery-photo-pagination")).toContainText("120 photos · page 2 of 2");
  expect(await page.evaluate(() => (window as unknown as Window & { galleryPageRequests: number[] }).galleryPageRequests)).toEqual([1, 2]);
});

test("Admin record search aborts a superseded request", async ({ page }) => {
  let releaseStalledRequest: () => void = () => undefined;
  let markStalledRequestStarted: () => void = () => undefined;
  const stalledRequest = new Promise<void>((resolve) => { releaseStalledRequest = resolve; });
  const stalledRequestStarted = new Promise<void>((resolve) => { markStalledRequestStarted = resolve; });
  const principal = { username: "search-e2e", role: "super_admin", is_super_admin: true, permissions: [
    "overview:read", "events:read", "events:update", "events:delete", "team:manage", "content:read", "content:update",
    "content:publish", "content:delete", "submissions:read", "submissions:moderate", "submissions:delete",
  ] };
  await page.route("**/api/**", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.pathname === "/api/auth/me") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(principal) });
      return;
    }
    if (requestUrl.pathname === "/api/admin/overview") {
      await route.fulfill({ status: 200, contentType: "application/json", body: '{"counts":{},"recent":[]}' });
      return;
    }
    if (requestUrl.pathname === "/api/admin/records/event") {
      if (requestUrl.searchParams.get("search") === "w") {
        markStalledRequestStarted();
        await stalledRequest;
      }
      try {
        await route.fulfill({ status: 200, contentType: "application/json", body: '{"items":[],"total":0,"page":1,"page_size":50}' });
      } catch {
        // The browser has already canceled this stale fetch.
      }
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.goto("/admin/");
  await expect(page.locator("#heading")).toHaveText("Executive overview");
  await page.locator("#nav").getByRole("button", { name: "Events" }).click();
  await page.locator('[data-admin-search="events"]').fill("w");
  await stalledRequestStarted;
  const failedRequest = page.waitForEvent("requestfailed", (request) => {
    const requestUrl = new URL(request.url());
    return requestUrl.pathname === "/api/admin/records/event" && requestUrl.searchParams.get("search") === "w";
  });
  await page.locator('[data-admin-search="events"]').fill("workshop");
  await failedRequest;
  releaseStalledRequest();
  await expect(page.locator(".record-empty-state")).toContainText("No records match these filters.");
  expect(await page.locator('[data-admin-search="events"]').inputValue()).toBe("workshop");
});

test("legacy Code Lab uses verified local runtimes and labels unavailable languages", async ({ page }) => {
  test.setTimeout(120_000);
  const legacySiteBase = process.env.ITCLUB_LEGACY_SITE_URL ?? "http://127.0.0.1:18001";
  const pageErrors: string[] = [];
  const browserErrors: string[] = [];
  const compilerRequests: string[] = [];
  const exampleRequests: string[] = [];
  const failedRequests: string[] = [];
  const heavyEditorRequests: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("requestfailed", (request) => failedRequests.push(`${request.url()}: ${request.failure()?.errorText || "failed"}`));
  page.on("request", (request) => {
    if (/emkc\.org|wandbox\.org/i.test(request.url())) compilerRequests.push(request.url());
    if (/example\.com/i.test(request.url())) exampleRequests.push(request.url());
    if (/assets\/vendor\/(?:monaco|xterm)\//i.test(request.url())) heavyEditorRequests.push(request.url());
  });

  const programsResponse = await page.goto(new URL("/programs.html", legacySiteBase).toString());
  const pagePolicy = programsResponse?.headers()["content-security-policy"] || "";
  expect(pagePolicy).toContain("'unsafe-eval'");
  expect(pagePolicy).toContain("/assets/vendor/pyodide/");
  const dockerStatusResponse = await page.request.get(new URL("/api/local/code-lab/status", legacySiteBase).toString());
  expect(dockerStatusResponse.ok()).toBe(true);
  const hasVerifiedDockerRuntime = async (language: string) => (await page.locator(`.language-card[data-language="${language}"]`).innerText()).includes("Docker runtime ready");
  const workerResponse = await page.request.get(new URL("/code-lab-worker.js", legacySiteBase).toString());
  expect(workerResponse.status()).toBe(200);
  expect(workerResponse.headers()["content-type"]).toMatch(/javascript/);
  expect(heavyEditorRequests).toEqual([]);
  for (const width of [360, 390, 768, 1024, 1366, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      overflow: Array.from(document.querySelectorAll<HTMLElement>("body *"))
        .map((element) => ({
          selector: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${element.className && typeof element.className === "string" ? `.${element.className.trim().replace(/\s+/g, ".")}` : ""}`,
          right: Math.round(element.getBoundingClientRect().right),
          width: Math.round(element.getBoundingClientRect().width),
        }))
        .filter((element) => element.right > window.innerWidth + 2)
        .slice(0, 8),
    }));
    expect(layout.scrollWidth, JSON.stringify(layout.overflow)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(page.getByRole("tab", { name: "Editor" })).toBeVisible();
  await expect(page.locator(".code-monaco-editor")).toHaveCount(0);
  const outputTab = page.getByRole("tab", { name: "Output" });
  await expect(outputTab).toBeVisible();
  await outputTab.click();
  await expect(page.locator(".xterm")).toBeVisible();
  expect(heavyEditorRequests.some((url) => /xterm\./i.test(url))).toBe(true);
  await page.getByRole("tab", { name: "Editor" }).click();
  await page.waitForFunction(() => Boolean((window as unknown as { monaco?: { editor?: { getModels?: () => unknown[] } } }).monaco?.editor?.getModels?.().length));
  expect(heavyEditorRequests.some((url) => /monaco\//i.test(url))).toBe(true);
  await expect.poll(() => page.locator(".code-monaco-editor").evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(600);
  await page.setViewportSize({ width: 360, height: 800 });
  await expect.poll(() => page.locator(".code-monaco-editor").evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(480);
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(page.locator(".language-card")).toHaveCount(18);
  for (const language of ["Python", "JavaScript", "HTML", "SQL"]) {
    await expect(page.locator(`.language-card[data-language="${language}"]`)).toBeEnabled();
  }
  for (const language of ["Java", "C", "C++", "C#", "PHP", "Swift", "Kotlin", "TypeScript", "Go", "Rust", "Scala", "Dart", "R", "Ruby"]) {
    const card = page.locator(`.language-card[data-language="${language}"]`);
    await expect(card).toBeEnabled();
    if (await hasVerifiedDockerRuntime(language)) await expect(card).toContainText("Docker runtime ready");
    else await expect(card).toContainText("Local only · Docker runtime unavailable");
  }
  await expect(page.getByLabel("Program input")).toHaveCount(0);

  const setCode = async (source: string) => {
    await page.evaluate((value) => {
      const monaco = (window as unknown as { monaco?: { editor: { getModels: () => Array<{ setValue: (text: string) => void }> } } }).monaco;
      monaco?.editor.getModels()[0]?.setValue(value);
    }, source);
  };
  const status = page.locator("#runStatus");
  const terminalRows = page.locator(".xterm .xterm-rows");
  const enterLine = async (value: string) => {
    await page.locator(".xterm").click({ position: { x: 45, y: 28 } });
    if (value) await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  };
  const waitForInput = async () => {
    await expect.poll(() => status.textContent(), { timeout: 30_000 }).toMatch(/WAITING FOR INPUT|ERROR/);
    if (await status.textContent() === "ERROR") {
      throw new Error(`Local worker error: ${await terminalRows.innerText()} Console: ${browserErrors.join(" | ")} Requests: ${failedRequests.join(" | ")}`);
    }
  };
  const startRun = async () => {
    await page.locator("#runCode").scrollIntoViewIfNeeded();
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.locator("#runCode").click();
    await expect(page.getByRole("tab", { name: "Output" })).toHaveAttribute("aria-selected", "true");
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
  };

  await setCode('print("Hello, World!")\ndef largest(values):\n    maximum = values[0]\n    for value in values[1:]:\n        if value > maximum:\n            maximum = value\n    return maximum\nvalues = [float(input("number: ")) for _ in range(3)]\nprint("largest:", largest(values))');
  await startRun();
  for (const value of ["12.5", "42", "8"]) {
    await waitForInput();
    await enterLine(value);
  }
  await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
  await expect(terminalRows).toContainText("Hello, World!");
  await expect(terminalRows).toContainText("largest: 42.0");

  await setCode('first = input()\nsecond = input()\nprint(repr(first), repr(second))');
  await startRun();
  await waitForInput();
  await enterLine("");
  await waitForInput();
  await enterLine("42");
  await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
  await expect(terminalRows).toContainText("'' '42'");

  await setCode("print(");
  await startRun();
  await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  await expect(terminalRows).toContainText("SyntaxError");
  await setCode('raise RuntimeError("runtime failure")');
  await startRun();
  await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  await expect(terminalRows).toContainText("runtime failure");
  await setCode("while True: pass");
  await startRun();
  await expect(status).toHaveText(/^(LOADING PYTHON|RUNNING)$/);
  await page.locator("#codeRunCancel").click();
  await expect(status).toHaveText("CANCELLED");
  await setCode('return fetch("https://example.com/").then((response) => console.log(response.status));');
  await startRun();
  await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  expect(exampleRequests).toEqual([]);

  await page.locator('.language-card[data-language="JavaScript"]').click();
  await setCode('console.log("Hello, World!");\nconst values = [Number(input()), Number(input()), Number(input())];\nfunction largest(items) { let result = items[0]; for (const value of items) { if (value > result) result = value; } return result; }\nconsole.log(largest(values));');
  await startRun();
  for (const value of ["12", "42", "8"]) {
    await waitForInput();
    await enterLine(value);
  }
  await expect(status).toHaveText("COMPLETED");
  await expect(terminalRows).toContainText("Hello, World!");
  await expect(terminalRows).toContainText("42");
  await setCode("function {");
  await startRun();
  await expect(status).toHaveText("ERROR");
  await expect(terminalRows).toContainText("SyntaxError");
  await setCode('throw new Error("runtime failure")');
  await startRun();
  await expect(status).toHaveText("ERROR");
  await expect(terminalRows).toContainText("runtime failure");
  await setCode("while (true) {}");
  await startRun();
  await expect(status).toHaveText("RUNNING");
  await page.locator("#codeRunCancel").click();
  await expect(status).toHaveText("CANCELLED");

  await page.locator('.language-card[data-language="TypeScript"]').click();
  await setCode([
    'const decoder = new TextDecoder();',
    'let pendingInput = "";',
    'async function readNumber(): Promise<number> {',
    '  while (!pendingInput.includes("\\n")) {',
    '    const buffer = new Uint8Array(1024);',
    '    const count = await Deno.stdin.read(buffer);',
    '    if (count === null) throw new Error("End of input");',
    '    pendingInput += decoder.decode(buffer.subarray(0, count), { stream: true });',
    '  }',
    '  const end = pendingInput.indexOf("\\n");',
    '  const line = pendingInput.slice(0, end);',
    '  pendingInput = pendingInput.slice(end + 1);',
    '  return Number(line.trim());',
    '}',
    'console.log("Hello, World!");',
    'const values = [await readNumber(), await readNumber(), await readNumber()];',
    'console.log("largest:", Math.max(...values));',
  ].join("\n"));
  await startRun();
  if (await hasVerifiedDockerRuntime("TypeScript")) {
    await expect(status).toHaveText("RUNNING IN DOCKER", { timeout: 30_000 });
    await expect(terminalRows).toContainText("Hello, World!");
    for (const value of ["12", "42", "8"]) await enterLine(value);
    await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
    await expect(terminalRows).toContainText("largest: 42");
    await setCode("const broken: string = ;");
    await startRun();
    await expect(status).toHaveText("ERROR", { timeout: 30_000 });
    await expect(terminalRows).toContainText(/SyntaxError|Expected expression/);
    await setCode('throw new Error("TypeScript runtime failure");');
    await startRun();
    await expect(status).toHaveText("ERROR", { timeout: 30_000 });
    await expect(terminalRows).toContainText("TypeScript runtime failure");
    await setCode("while (true) {}");
    await startRun();
    await expect(status).toHaveText("RUNNING IN DOCKER", { timeout: 30_000 });
    await page.locator("#codeRunCancel").click();
    await expect(status).toHaveText("CANCELLED");
  } else {
    await expect(status).toHaveText("UNAVAILABLE");
    await expect(terminalRows).toContainText("TypeScript is disabled until its pinned Docker image passes");
  }

  await page.locator('.language-card[data-language="SQL"]').click();
  await setCode("CREATE TABLE students(name TEXT, score INTEGER); INSERT INTO students VALUES ('Ada', 99), ('Grace', 95); SELECT name, score FROM students ORDER BY score DESC;");
  await startRun();
  await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
  await expect(terminalRows).toContainText("Ada");
  await expect(terminalRows).toContainText("Grace");
  await setCode("SELEC missing FROM students;");
  await startRun();
  await expect(status).toHaveText("ERROR", { timeout: 30_000 });
  await expect(terminalRows).toContainText("Error");

  await page.locator('.language-card[data-language="HTML"]').click();
  await setCode("<!doctype html><h1>Sandboxed preview</h1>");
  await startRun();
  await expect(page.frameLocator(".html-preview").locator("h1")).toHaveText("Sandboxed preview");
  await page.getByRole("tab", { name: "Editor" }).click();
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await page.locator('.language-card[data-language="Java"]').click();
  await expect(page.locator("#editorLanguage")).toHaveText("Java");
  await setCode('public class Main { public static void main(String[] args) { System.out.println("Java container runtime"); } }');
  await startRun();
  if (await hasVerifiedDockerRuntime("Java")) {
    await expect(status).toHaveText("COMPLETED", { timeout: 30_000 });
    await expect(terminalRows).toContainText("Java container runtime");
  } else {
    await expect(status).toHaveText("UNAVAILABLE");
    await expect(terminalRows).toContainText("Java is disabled until its pinned Docker image passes");
  }
  expect(compilerRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("admin login uses server auth and debounces record search", async ({ page }) => {
  const username = process.env.E2E_ADMIN_USERNAME;
  const password = process.env.E2E_ADMIN_PASSWORD;
  test.skip(!username || !password, "Compose integration credentials were not provided.");
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto("/admin/");
  await page.getByLabel("Super Admin ID or Admin ID").fill(username!);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.locator("#app")).toBeVisible();
  await expect(page.locator("#heading")).toHaveText("Executive overview");
  await expect(page.locator("#nav")).toContainText("Events");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await page.locator("#nav").getByRole("button", { name: "Events" }).click();
  const search = page.locator('[data-admin-search="events"]');
  await expect(search).toBeVisible();
  let listRequests = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/admin/records/event" && url.searchParams.has("search")) listRequests += 1;
  });
  await search.fill("w");
  await search.fill("wo");
  await search.fill("workshop");
  await expect(page.locator(".record-empty-state")).toContainText("No records match these filters.");
  await expect(page.locator(".record-pagination")).toBeVisible();
  expect(listRequests).toBe(1);

  await page.locator("#nav").getByRole("button", { name: "My devices" }).click();
  await expect(page.locator("#content")).toContainText("My devices");
  await expect(page.locator("#sessionList .account-card")).not.toHaveCount(0);
  await expect(page.locator("#sessionList")).not.toContainText(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
});