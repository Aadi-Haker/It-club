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
    if (requestUrl.pathname === "/api/auth/logout") {
      await route.fulfill({ status: 401, contentType: "application/json", body: '{"detail":"Authentication required"}' });
      return;
    }
    if (requestUrl.pathname === "/api/auth/login") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(principal) });
      return;
    }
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
  await page.getByLabel("Super Admin ID or Admin ID").fill("search-e2e");
  await page.getByLabel("Password").fill("not-a-live-credential");
  await page.getByRole("button", { name: "Sign in securely" }).click();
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

test("legacy Code Lab shows inline language logos without card runtime labels", async ({ page }) => {
  test.setTimeout(120_000);
  const legacySiteBase = process.env.ITCLUB_LEGACY_SITE_URL ?? "http://127.0.0.1:18001";
  const pageErrors: string[] = [];
  const browserErrors: string[] = [];
  const compilerRequests: string[] = [];
  const exampleRequests: string[] = [];
  const failedRequests: string[] = [];
  const heavyEditorRequests: string[] = [];
  const terminalCommands: string[] = [];
  let terminalResetRequests = 0;
  await page.route("**/api/local/code-lab/terminal", async (route) => {
    const request = route.request().postDataJSON() as { command: string };
    terminalCommands.push(request.command);
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/x-ndjson" },
      body: '{"kind":"started"}\n{"kind":"output","text":"Python 3.13.2\\r\\n"}\n{"kind":"complete","exitCode":0}\n',
    });
  });
  await page.route("**/api/local/code-lab/terminal/*", async (route) => {
    terminalResetRequests += 1;
    await route.fulfill({ status: 200, json: { reset: true } });
  });
  await page.route("**/api/local/code-lab/status", async (route) => route.fulfill({
    status: 200,
    json: {
      dockerAvailable: false,
      message: "Docker CLI is not installed or is not on PATH.",
      languages: {
        C: { available: false, reason: "Pinned image is not installed: gcc:14.3.0-trixie" },
      },
    },
  }));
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
  expect(pagePolicy).toContain("/api/local/code-lab/terminal");
  await expect(page.getByRole("heading", { name: "Choose a language" })).toBeVisible();
  await expect(page.locator(".language-card")).toHaveCount(18);
  const expectedCardTitles: Record<string, string> = {
    Python: "Python Editor", JavaScript: "JavaScript Editor", SQL: "SQL Editor", Java: "Java Compiler", HTML: "HTML Editor",
    C: "C Compiler", "C++": "C++ Compiler", "C#": "C# Compiler", PHP: "PHP Editor", Swift: "Swift Compiler",
    Kotlin: "Kotlin Compiler", TypeScript: "TypeScript Compiler", Go: "Go Compiler", Rust: "Rust Compiler",
    Scala: "Scala Compiler", Dart: "Dart Compiler", R: "R Editor", Ruby: "Ruby Compiler",
  };
  await expect(page.locator(".language-card svg.language-logo")).toHaveCount(18);
  for (const [language, cardTitle] of Object.entries(expectedCardTitles)) {
    const card = page.locator(`.language-card[data-language="${language}"]`);
    await expect(card.locator("svg.language-logo")).toHaveAttribute("data-language", language);
    await expect(card.locator("strong")).toHaveText(cardTitle);
    await expect(card.locator("strong")).toHaveCSS("white-space", "nowrap");
    await expect(card).toHaveAccessibleName(`Open ${cardTitle}`);
    await expect(card.locator(".code-lab-card-runtime")).toHaveCount(0);
    expect(await card.evaluate((element) => Array.from(element.children, (child) => child.tagName.toLowerCase()))).toEqual(["svg", "strong"]);
    expect(await card.innerText()).not.toMatch(/Browser Local|Docker Local|Docker file|runtime/i);
    expect(await card.evaluate((element) => getComputedStyle(element, "::after").content)).toContain("→");
  }
  const languageSearch = page.getByRole("searchbox", { name: "Search languages" });
  await languageSearch.fill("Rust");
  await expect(page.locator(".language-card:visible")).toHaveCount(1);
  await languageSearch.fill("");
  const dockerStatusResponse = await page.request.get(new URL("/api/local/code-lab/status", legacySiteBase).toString());
  expect(dockerStatusResponse.ok()).toBe(true);
  expect(await dockerStatusResponse.json()).toHaveProperty("languages");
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
  await page.locator('.language-card[data-language="Python"]').click();
  await expect(page.getByRole("heading", { name: "Python Online Editor" })).toBeVisible();
  await expect(page.locator(".code-lab-ide-brand img.code-lab-brand-logo")).toHaveAttribute("src", "assets/logo.png");
  await expect(page.locator(".editor-note, #codeLabPrivacyNotice")).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toContain("Do not enter passwords, API keys, or private data.");
  await expect(page.getByRole("button", { name: "All Languages" })).toBeVisible();
  await expect(page.locator(".code-lab-file-tab")).toHaveText("main.py");
  await expect(page.getByRole("separator", { name: "Resize editor and output panels" })).toBeVisible();
  for (const width of [360, 768, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `workspace at ${width}px`).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.getByRole("button", { name: "All Languages" }).click();
  await expect(page.getByRole("heading", { name: "Choose a language" })).toBeVisible();
  await expect(page).toHaveURL(/programs\.html$/);
  await page.goto(new URL("/programs.html?lang=python", legacySiteBase).toString());
  await expect(page.getByRole("heading", { name: "Python Online Editor" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Editor", exact: true })).toBeVisible();
  await page.waitForFunction(() => Boolean((window as unknown as { monaco?: { editor?: { getModels?: () => unknown[] } } }).monaco?.editor?.getModels?.().length));
  expect(heavyEditorRequests.some((url) => /monaco\//i.test(url))).toBe(true);
  await expect.poll(() => page.locator(".code-monaco-editor").evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(600);
  const outputTab = page.getByRole("tab", { name: "Output", exact: true });
  await expect(outputTab).toBeVisible();
  await outputTab.click();
  await expect(page.locator(".code-output-terminal .xterm")).toBeVisible();
  await page.getByRole("tab", { name: "Shell / Console" }).click();
  await expect(page.locator(".code-output-terminal .xterm")).toBeVisible();
  const shellTerminal = page.locator(".code-lab-shell-terminal");
  await page.getByRole("tab", { name: "Terminal", exact: true }).click();
  await expect(page.locator(".code-lab-terminal-banner")).toContainText("Isolated Docker");
  await expect(page.getByRole("button", { name: "Clear and restart terminal session" })).toBeVisible();
  await shellTerminal.locator(".xterm").click();
  await page.keyboard.type("python --version");
  await page.keyboard.press("Enter");
  await expect(shellTerminal.locator(".xterm-rows")).toContainText("Python 3.13.2");
  await expect(page.locator("#runStatus")).toHaveText("TERMINAL · EXIT 0");
  expect(terminalCommands).toEqual(["python --version"]);
  await page.getByRole("button", { name: "Clear and restart terminal session" }).click();
  await expect(shellTerminal.locator(".xterm-rows")).toContainText("Terminal session cleared");
  await expect.poll(() => terminalResetRequests).toBe(1);
  await page.getByRole("tab", { name: "Program output" }).click();
  expect(heavyEditorRequests.some((url) => /xterm\./i.test(url))).toBe(true);
  await page.getByRole("tab", { name: "Editor" }).click();
  await expect(page.locator(".code-monaco-editor")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect.poll(() => page.locator(".code-monaco-editor").evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(480);
  await page.getByRole("tab", { name: "Output", exact: true }).click();
  await expect(page.locator("#codeEditorPanel")).toBeHidden();
  await expect(page.locator("#codeOutputPanel")).toBeVisible();
  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  await expect(page.locator("#codeEditorPanel")).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(page.locator(".language-card")).toHaveCount(18);
  for (const language of ["Python", "JavaScript", "HTML", "SQL"]) {
    await expect(page.locator(`.language-card[data-language="${language}"]`)).toBeEnabled();
  }
  for (const language of ["Java", "TypeScript", "PHP", "R", "Ruby"]) {
    const card = page.locator(`.language-card[data-language="${language}"]`);
    await expect(card).toBeEnabled();
    await expect(card).toHaveAccessibleName(`Open ${expectedCardTitles[language]}`);
  }
  for (const language of ["C", "C++", "C#", "Swift", "Kotlin", "Go", "Rust", "Scala", "Dart"]) {
    const card = page.locator(`.language-card[data-language="${language}"]`);
    await expect(card).toBeEnabled();
    await expect(card.locator(".code-lab-card-runtime")).toHaveCount(0);
    await expect(card.locator("svg.language-logo")).toHaveAttribute("data-language", language);
  }
  await expect(page.locator("#codeStdin")).toHaveCount(0);

  const setCode = async (source: string) => {
    await page.evaluate((value) => {
      const monaco = (window as unknown as { monaco?: { editor: { getModels: () => Array<{ setValue: (text: string) => void }> } } }).monaco;
      monaco?.editor.getModels()[0]?.setValue(value);
    }, source);
    await expect.poll(() => page.evaluate(() => {
      const selectedLanguage = document.getElementById("codeLabWorkspaceTitle")?.getAttribute("data-language");
      return selectedLanguage ? localStorage.getItem(`itclub-programs-code:${selectedLanguage}`) : null;
    })).toBe(source);
  };
  const status = page.locator("#runStatus");
  const terminalRows = page.locator(".code-output-terminal .xterm-rows");
  const enterLine = async (value: string) => {
    await page.locator(".code-output-terminal .xterm").click({ position: { x: 45, y: 28 } });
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
    await expect(page.getByRole("tab", { name: "Output", exact: true })).toHaveAttribute("aria-selected", "true");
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
  await setCode('console.log("Hello, World!");\nconst values = [Number(input()), Number(input()), Number(input())];\nconsole.log("largest:", Math.max(...values));');
  await startRun();
  for (const value of ["12", "42", "8"]) {
    await waitForInput();
    await enterLine(value);
  }
  await expect(status).toHaveText("COMPLETED");
  await expect(terminalRows).toContainText("Hello, World!");
  await expect(terminalRows).toContainText("largest: 42");
  await setCode("const broken: string = ;");
  await startRun();
  await expect(status).toHaveText("ERROR");
  await expect(terminalRows).toContainText("TypeScript transpilation failed");
  await setCode('throw new Error("TypeScript runtime failure");');
  await startRun();
  await expect(status).toHaveText("ERROR");
  await expect(terminalRows).toContainText("TypeScript runtime failure");
  await setCode("while (true) {}");
  await startRun();
  await expect(status).toHaveText("RUNNING");
  await page.locator("#codeRunCancel").click();
  await expect(status).toHaveText("CANCELLED");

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
  const javaStarter = await page.evaluate(() => (window as unknown as { monaco: { editor: { getModels: () => Array<{ getValue: () => string }> } } }).monaco.editor.getModels()[0].getValue());
  expect(javaStarter.split(/\r?\n/)).toHaveLength(6);
  expect(javaStarter).toContain("    public static void main");
  await expect(page.locator(".code-lab-file-tab")).toHaveText("Main.java");
  await page.locator("#codeFormat").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { monaco: { editor: { getModels: () => Array<{ getValue: () => string }> } } }).monaco.editor.getModels()[0].getValue())).toContain("\n    public static void main");
  await setCode('import java.util.Scanner;\n// public class Fake {}\npublic class LargestOfThree {\n public static void main(String[] args) {\n  Scanner in = new Scanner(System.in);\n  System.out.println(in.nextInt());\n }\n}');
  await expect(page.locator(".code-lab-file-tab")).toHaveText("LargestOfThree.java");
  await expect(page.getByLabel("Java program input")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run Java with input" })).toHaveCount(0);
  await startRun();
  await expect(status).toHaveText("WAITING FOR INPUT", { timeout: 120_000 });
  await expect(terminalRows).not.toContainText("Program is waiting for input");
  await expect(terminalRows).not.toContainText("No token available");
  await enterLine("10");
  await expect(status).toHaveText("COMPLETED", { timeout: 120_000 });
  await expect(terminalRows).toContainText("10");
  await expect(terminalRows).not.toContainText("docker pull");

  await page.getByRole("button", { name: "All Languages" }).click();
  await page.locator('.language-card[data-language="C"]').click();
  await expect(page.locator("#editorLanguage")).toHaveText("C");
  const cStarter = await page.evaluate(() => (window as unknown as { monaco: { editor: { getModels: () => Array<{ getValue: () => string }> } } }).monaco.editor.getModels()[0].getValue());
  expect(cStarter.split(/\r?\n/).length).toBeGreaterThan(8);
  expect(cStarter).toContain('scanf("%d %d %d", &a, &b, &c)');
  await page.locator("#codeFormat").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { monaco: { editor: { getModels: () => Array<{ getValue: () => string }> } } }).monaco.editor.getModels()[0].getValue())).toContain("\n    if (scanf");
  await expect(page.locator(".code-lab-runtime-status")).toHaveText("Browser Local · Ready", { timeout: 120_000 });
  await expect(page.locator(".code-lab-runtime-status")).toHaveAttribute("title", /Clang and the WASI program run locally/);
  expect(compilerRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("legacy Code Lab compiles and runs C locally with stdin, standard libraries, diagnostics, and Stop", async ({ page }) => {
  test.setTimeout(360_000);
  const legacySiteBase = process.env.ITCLUB_LEGACY_SITE_URL ?? "http://127.0.0.1:18001";
  const failedFetchErrors: string[] = [];
  const failedCompilerAssets: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /failed to fetch/i.test(message.text())) failedFetchErrors.push(message.text());
  });
  page.on("requestfailed", (request) => {
    if (/\/code-lab-worker\.js|\/assets\/vendor\/yowasp-clang\//.test(request.url())) {
      failedCompilerAssets.push(`${request.url()}: ${request.failure()?.errorText || "failed"}`);
    }
  });
  await page.goto(new URL("/programs.html?lang=c", legacySiteBase).toString());
  await expect(page.getByRole("heading", { name: "C Online Compiler" })).toBeVisible();
  await expect(page.locator(".code-lab-runtime-status")).toHaveText("Browser Local · Ready", { timeout: 120_000 });
  await page.getByRole("tab", { name: "Terminal", exact: true }).click();
  await expect(page.locator(".code-lab-terminal-banner")).toContainText("browser worker");
  await expect(page.locator(".code-lab-terminal-banner")).toContainText("does not expose a system shell");
  await page.getByRole("tab", { name: "Shell / Console" }).click();

  const setCode = async (source: string) => {
    await page.evaluate((value) => {
      const monaco = (window as unknown as { monaco: { editor: { getModels: () => Array<{ setValue: (text: string) => void }> } } }).monaco;
      monaco.editor.getModels()[0].setValue(value);
    }, source);
  };
  const status = page.locator("#runStatus");
  const terminalRows = page.locator(".code-output-terminal .xterm-rows");
  await setCode('#include <stdio.h>\nint main(void){for(int i=0;i<2;i++){printf("%d",i);}return 0;}');
  await page.locator("#codeFormat").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { monaco: { editor: { getModels: () => Array<{ getValue: () => string }> } } }).monaco.editor.getModels()[0].getValue())).toContain("\n    for(int i=0;i<2;i++) {");
  await setCode('#include <stdio.h>\nint main(void) {\n    printf("Hello, World!\\nEnter three integers: ");\n    int a, b, c;\n    if (scanf("%d %d %d", &a, &b, &c) != 3) return 1;\n    printf("Largest: %d\\n", a > b ? (a > c ? a : c) : (b > c ? b : c));\n    return 0;\n}');
  await page.locator("#runCode").click();
  await expect(status).toHaveText("WAITING FOR INPUT", { timeout: 120_000 });
  await expect(terminalRows).toContainText("Hello, World!");
  await expect(terminalRows).toContainText("Enter three integers:");
  await page.locator(".code-output-terminal .xterm").click({ position: { x: 45, y: 28 } });
  await page.keyboard.type("3 9 2");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("COMPLETED", { timeout: 120_000 });
  await expect(terminalRows).toContainText("Largest: 9");

  await page.locator("#codeLabCFiles").setInputFiles([
    { name: "helpers.h", mimeType: "text/plain", buffer: Buffer.from("typedef struct { int key; } Item;\nint compare_items(const void *left, const void *right);\nlong fibonacci(unsigned int n);\n") },
    { name: "helpers.c", mimeType: "text/plain", buffer: Buffer.from('#include "helpers.h"\nint compare_items(const void *left, const void *right) { return ((const Item *)left)->key - ((const Item *)right)->key; }\nlong fibonacci(unsigned int n) { return n < 2 ? (long)n : fibonacci(n - 1) + fibonacci(n - 2); }\n') },
  ]);
  await expect(page.locator(".code-lab-c-files-summary")).toContainText("helpers.c, helpers.h");
  await setCode('#include <math.h>\n#include <stdio.h>\n#include <stdlib.h>\n#include "helpers.h"\nint main(void) {\n    const int seed[] = {7, 1, 9, 3, 5};\n    const size_t count = sizeof(seed) / sizeof(seed[0]);\n    Item *items = calloc(count, sizeof(*items));\n    if (!items) return 2;\n    for (size_t i = 0; i < count; ++i) items[i].key = seed[i];\n    qsort(items, count, sizeof(*items), compare_items);\n    printf("sorted: %d %d %d %d %d; sqrt: %.0f; fib: %ld\\n", items[0].key, items[1].key, items[2].key, items[3].key, items[4].key, sqrt(81.0), fibonacci(10));\n    free(items);\n    return 0;\n}');
  await page.locator("#runCode").click();
  await expect(status).toHaveText("COMPLETED", { timeout: 120_000 });
  await expect(terminalRows).toContainText("sorted: 1 3 5 7 9; sqrt: 9; fib: 55");
  await page.locator(".code-lab-c-files-clear").click();

  await setCode('#include <stdio.h>\nint main(void) {\n    printf("missing semicolon")\n    return 0;\n}');
  await page.locator("#runCode").click();
  await expect(status).toHaveText("ERROR", { timeout: 120_000 });
  await expect(terminalRows).toContainText("main.c:3:");
  await expect(terminalRows).not.toContainText("[object Object]");

  await setCode("int main(void) { while (1) {} }");
  await page.locator("#runCode").click();
  await expect(status).toHaveText("RUNNING", { timeout: 120_000 });
  expect(failedCompilerAssets.filter((failure) => !failure.endsWith(": net::ERR_ABORTED"))).toEqual([]);
  await page.locator("#codeRunCancel").click();
  await expect(status).toHaveText("CANCELLED");
  expect(failedFetchErrors).toEqual([]);
  expect(failedCompilerAssets.filter((failure) => !failure.endsWith(": net::ERR_ABORTED"))).toEqual([]);
});

test("legacy Code Lab compiles Java classes, collections, stdin, and syntax diagnostics in browser WASM", async ({ page }) => {
  test.setTimeout(360_000);
  const legacySiteBase = process.env.ITCLUB_LEGACY_SITE_URL ?? "http://127.0.0.1:18001";
  await page.goto(new URL("/programs.html?lang=java", legacySiteBase).toString());
  await expect(page.getByRole("heading", { name: "Java Online Compiler" })).toBeVisible();
  await expect(page.locator(".code-lab-runtime-status")).toHaveText("Browser Local · Ready", { timeout: 120_000 });

  const setCode = async (source: string) => {
    await page.evaluate((value) => {
      const monaco = (window as unknown as { monaco: { editor: { getModels: () => Array<{ setValue: (text: string) => void }> } } }).monaco;
      monaco.editor.getModels()[0].setValue(value);
    }, source);
  };
  const status = page.locator("#runStatus");
  const terminalRows = page.locator(".code-output-terminal .xterm-rows");
  const enterConsoleLine = async (value: string) => {
    await page.locator(".code-output-terminal .xterm").click({ position: { x: 45, y: 28 } });
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  };

  await expect(page.getByLabel("Java program input")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run Java with input" })).toHaveCount(0);
  await expect(page.locator(".code-lab-runtime-status")).toHaveText("Browser Local · Ready");
  await setCode('import java.util.Scanner;\npublic class LargestOfThree {\n    public static void main(String[] args) {\n        Scanner input = new Scanner(System.in);\n        System.out.print("Enter the first number: ");\n        double a = input.nextDouble();\n        System.out.print("Enter the second number: ");\n        double b = input.nextDouble();\n        System.out.print("Enter the third number: ");\n        double c = input.nextDouble();\n        System.out.println("The largest number is: " + Math.max(a, Math.max(b, c)));\n    }\n}');
  await expect(page.locator(".code-lab-file-tab")).toHaveText("LargestOfThree.java");
  await page.locator("#runCode").click();
  await expect(status).toHaveText("WAITING FOR INPUT", { timeout: 120_000 });
  await expect(terminalRows).toContainText("Enter the first number:");
  await expect(terminalRows).not.toContainText("Program is waiting for input");
  await enterConsoleLine("10");
  await expect(terminalRows).toContainText("Enter the second number:");
  await expect(status).toHaveText("WAITING FOR INPUT");
  await enterConsoleLine("20 30");
  await expect(status).toHaveText("COMPLETED", { timeout: 120_000 });
  await expect(terminalRows).toContainText("10");
  await expect(terminalRows).toContainText("20 30");
  await expect(terminalRows).toContainText("Enter the third number:");
  await expect(terminalRows).toContainText("The largest number is: 30.0");
  await expect(terminalRows).not.toContainText("Program is waiting for input");
  await expect(terminalRows).not.toContainText("docker pull");

  await setCode('import java.util.ArrayList;\nimport java.util.HashMap;\nclass ScoreBook {\n    private final ArrayList<String> members = new ArrayList<>();\n    private final HashMap<String, Integer> scores = new HashMap<>();\n    void add(String name, int score) { members.add(name); scores.put(name, score); }\n    int total() { int value = 0; for (String name : members) value += scores.get(name); return value; }\n}\npublic class ClubScores {\n    static int fibonacci(int n) { return n < 2 ? n : fibonacci(n - 1) + fibonacci(n - 2); }\n    public static void main(String[] args) {\n        try {\n            ScoreBook book = new ScoreBook();\n            book.add("Ada", 42);\n            book.add("Grace", 58);\n            System.out.println("Members: 2, total: " + book.total() + ", fib: " + fibonacci(10));\n        } catch (RuntimeException error) {\n            System.out.println("Unexpected: " + error.getMessage());\n        }\n    }\n}');
  await expect(page.locator(".code-lab-file-tab")).toHaveText("ClubScores.java");
  await page.locator("#runCode").click();
  await expect(status).toHaveText("COMPLETED", { timeout: 120_000 });
  await expect(terminalRows).toContainText("Members: 2, total: 100, fib: 55");

  await setCode('public class SyntaxIssue {\n    public static void main(String[] args) {\n        System.out.println("missing semicolon")\n    }\n}');
  await page.locator("#runCode").click();
  await expect(status).toHaveText("ERROR", { timeout: 120_000 });
  await expect(terminalRows).toContainText("SyntaxIssue.java:3:");
  await expect(terminalRows).not.toContainText("[object Object]");
});

test("legacy Code Lab theme switcher updates the hub, workspace, Monaco, and console", async ({ page }) => {
  test.setTimeout(60_000);
  const legacySiteBase = process.env.ITCLUB_LEGACY_SITE_URL ?? "http://127.0.0.1:18001";
  await page.addInitScript(() => localStorage.removeItem("it-club-theme"));
  await page.goto(new URL("/programs.html", legacySiteBase).toString());

  const pythonCard = page.locator('.language-card[data-language="Python"]');
  const languageGrid = page.locator(".language-grid");
  await expect(page.getByRole("heading", { name: "Choose a language" })).toBeVisible();
  const gridColumnCount = async () => (await languageGrid.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns)).split(/\s+/).length;
  expect(await gridColumnCount()).toBe(4);
  await expect(pythonCard.locator("strong")).toHaveText("Python Editor");
  await expect(pythonCard.locator("strong")).toHaveCSS("white-space", "nowrap");
  await expect(pythonCard.locator(".code-lab-card-runtime")).toHaveCount(0);
  await expect(pythonCard.locator("svg.language-logo")).toBeVisible();
  await expect(pythonCard).toHaveCSS("display", "flex");
  await expect(pythonCard).toHaveCSS("flex-direction", "row");
  await page.setViewportSize({ width: 1100, height: 900 });
  expect(await gridColumnCount()).toBe(4);
  await page.setViewportSize({ width: 1099, height: 900 });
  expect(await gridColumnCount()).toBe(2);
  await page.setViewportSize({ width: 768, height: 900 });
  expect(await gridColumnCount()).toBe(2);
  await page.setViewportSize({ width: 600, height: 900 });
  expect(await gridColumnCount()).toBe(1);
  await page.setViewportSize({ width: 480, height: 900 });
  expect(await gridColumnCount()).toBe(1);
  await page.setViewportSize({ width: 360, height: 900 });
  expect(await gridColumnCount()).toBe(1);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(pythonCard).toHaveCSS("background-color", "rgb(20, 31, 46)");
  await page.locator("#themeToggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(pythonCard).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("it-club-theme"))).toBe("light");

  await pythonCard.click();
  await expect(page.locator(".code-lab-theme-toggle")).toBeVisible();
  await expect(page.locator(".monaco-editor")).toHaveClass(/(^|\s)vs(\s|$)/);
  await expect(page.locator("#codeEditorPanel")).toHaveCSS("background-color", "rgb(255, 255, 255)");

  await page.locator("#codeOutputTab").click();
  await expect(page.locator(".code-output-terminal .xterm")).toBeVisible();
  await expect(page.locator(".code-output-terminal")).toHaveCSS("background-color", "rgb(248, 250, 252)");
  await page.getByRole("tab", { name: "Terminal", exact: true }).click();
  await expect(page.locator(".code-lab-shell-terminal")).toHaveCSS("background-color", "rgb(248, 250, 252)");
  await page.locator(".code-lab-theme-toggle").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  await expect(page.locator(".monaco-editor")).toHaveClass(/(^|\s)vs-dark(\s|$)/);
  await expect(page.locator(".code-lab-shell-terminal")).toHaveCSS("background-color", "rgb(8, 13, 21)");
  await page.getByRole("tab", { name: "Program output" }).click();
  await expect(page.locator(".code-output-terminal")).toHaveCSS("background-color", "rgb(8, 13, 21)");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("it-club-theme"))).toBe("dark");

  await page.getByRole("button", { name: "All Languages" }).click();
  await expect(page.getByRole("heading", { name: "Choose a language" })).toBeVisible();
  await expect(pythonCard).toHaveCSS("background-color", "rgb(20, 31, 46)");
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
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    overflowing: Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .map((element) => ({
        selector: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${typeof element.className === "string" && element.className ? `.${element.className.trim().replace(/\s+/g, ".")}` : ""}`,
        right: Math.round(element.getBoundingClientRect().right),
        width: Math.round(element.getBoundingClientRect().width),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }))
      .filter((element) => element.right > window.innerWidth + 1 || element.scrollWidth > element.clientWidth + 1)
      .slice(0, 12),
  }));
  expect(layout.scrollWidth, JSON.stringify(layout.overflowing)).toBeLessThanOrEqual(360);

  await page.locator("#nav").getByRole("button", { name: "Events" }).click();
  const search = page.locator('[data-admin-search="events"]');
  await expect(search).toBeVisible();
  let listRequests = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/admin/records/event" && url.searchParams.has("search")) listRequests += 1;
  });
  await search.evaluate((input) => {
    const field = input as HTMLInputElement;
    for (const value of ["w", "wo", "workshop"]) {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await expect(page.locator(".record-empty-state")).toContainText("No records match these filters.");
  await expect(page.locator(".record-pagination")).toBeVisible();
  expect(listRequests).toBe(1);

  await page.locator("#nav").getByRole("button", { name: "My devices" }).click();
  await expect(page.locator("#content")).toContainText("My devices");
  await expect(page.locator("#sessionList .account-card")).not.toHaveCount(0);
  await expect(page.locator("#sessionList")).not.toContainText(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
});