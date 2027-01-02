import { expect, test, type Page } from "@playwright/test";

const principal = {
  username: "dashboard-e2e",
  authenticated: true,
  role: "super_admin",
  is_super_admin: true,
  acting_as: null,
  permissions: [],
};

async function installAuthMocks(page: Page, options: { staleSession?: boolean; failFirstLogin?: boolean } = {}) {
  let logoutCalls = 0;
  let loginCalls = 0;
  let meCalls = 0;
  let mediaUploaded = false;
  await page.route("**/api/auth/logout*", async (route) => {
    logoutCalls++;
    const isLock = new URL(route.request().url()).searchParams.get("reason") === "lock";
    await route.fulfill({
      status: isLock || (options.staleSession && logoutCalls === 1) ? 200 : 401,
      contentType: "application/json",
      body: JSON.stringify(isLock || (options.staleSession && logoutCalls === 1) ? { ok: true } : { detail: "Authentication required" }),
    });
  });
  await page.route("**/api/auth/login", async (route) => {
    loginCalls++;
    if (options.failFirstLogin && loginCalls === 1) {
      await route.fulfill({ status: 401, contentType: "application/json", body: '{"detail":"Invalid username or password"}' });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(principal) });
  });
  await page.route("**/api/auth/me", async (route) => {
    meCalls++;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(principal) });
  });
  await page.route("**/api/admin/overview", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      counts: { event: 2, team: 3, content: 4 },
      recent: [],
      metrics: { total_users: 14, total_members: 11, upcoming_events: 2, pending_submissions: 5, media_storage_bytes: 4096 },
      traffic: [{ date: "2026-12-24", views: 2 }, { date: "2026-12-25", views: 5 }, { date: "2026-12-26", views: 7 }, { date: "2026-12-27", views: 4 }, { date: "2026-12-28", views: 9 }, { date: "2026-12-29", views: 8 }, { date: "2026-12-30", views: 12 }],
      activity: [{ id: 1, actor: "dashboard-e2e", action: "login", resource: "session", created_at: "2026-12-30T10:00:00+00:00" }],
    }),
  }));
  await page.route("**/api/admin/media", async (route) => {
    if (route.request().method() === "POST") {
      mediaUploaded = true;
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ filename: `${"a".repeat(32)}.png`, stored: true }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(mediaUploaded ? [{ filename: `${"a".repeat(32)}.png`, url: "/api/public/media/asset.png" }] : []),
    });
  });
  return { getLogoutCalls: () => logoutCalls, getMeCalls: () => meCalls };
}

async function signIn(page: Page) {
  await page.getByLabel("Super Admin ID or Admin ID").fill("dashboard-e2e");
  await page.getByLabel("Password").fill("not-a-live-credential");
  await page.getByRole("button", { name: "Sign in securely" }).click();
}

test("dashboard requires a fresh login, reports failures, and locks through the header", async ({ page }) => {
  const requests = await installAuthMocks(page, { staleSession: true, failFirstLogin: true });
  await page.goto("/admin/");
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.getByRole("button", { name: "Sign in securely" })).toBeEnabled();
  expect(requests.getLogoutCalls()).toBe(1);
  expect(requests.getMeCalls()).toBe(0);

  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password")).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(page.getByLabel("Password")).toHaveAttribute("type", "password");

  await signIn(page);
  await expect(page.locator("#loginError")).toContainText("Sign-in attempt 1 failed");
  await signIn(page);
  await expect(page.locator("#heading")).toHaveText("Executive overview");
  await expect(page.locator(".dashboard-metric")).toHaveCount(5);
  await expect(page.locator(".traffic-bars .traffic-day")).toHaveCount(7);
  await expect(page.locator(".activity-feed")).toContainText("login");

  const lockRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/auth/logout" && new URL(request.url()).searchParams.get("reason") === "lock");
  await page.locator("#logout").click();
  await lockRequest;
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.getByRole("button", { name: "Sign in securely" })).toBeEnabled();
});

test("strict visibility policy locks and revokes an active dashboard", async ({ page }) => {
  await installAuthMocks(page);
  await page.goto("/admin/");
  await expect(page.getByRole("button", { name: "Sign in securely" })).toBeEnabled();
  await signIn(page);
  await expect(page.locator("#heading")).toHaveText("Executive overview");

  const lockRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/auth/logout" && new URL(request.url()).searchParams.get("reason") === "lock");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await lockRequest;
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
});

test("Media accepts a dropped image and uploads it through the media form", async ({ page }) => {
  await installAuthMocks(page);
  await page.goto("/admin/");
  await expect(page.getByRole("button", { name: "Sign in securely" })).toBeEnabled();
  await signIn(page);
  await expect(page.locator("#heading")).toHaveText("Executive overview");
  await page.locator("#nav").getByRole("button", { name: "Media", exact: true }).click();
  await expect(page.locator("#mediaDropZone")).toBeVisible();

  await page.evaluate(() => {
    const file = new File([new Uint8Array([137, 80, 78, 71])], "dashboard-test.png", { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    document.querySelector("#mediaDropZone")?.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.locator("#mediaStatus")).toContainText("dashboard-test.png is ready");

  const uploaded = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/admin/media" && request.method() === "POST");
  await page.getByRole("button", { name: "Upload asset" }).click();
  await uploaded;
  await expect(page.locator("#mediaStatus")).toHaveText("Asset uploaded.");
  await expect(page.locator(".media-card")).toHaveCount(1);
});