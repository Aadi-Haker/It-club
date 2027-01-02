import { expect, test, type Page, type Route } from "@playwright/test";
import { readFile } from "node:fs/promises";

type ContentKind = "event" | "team" | "content";
type PreviewRecord = {
  id: number;
  reference: string;
  kind: ContentKind;
  name: string;
  status: string;
  created_at: string;
  data: Record<string, unknown>;
};

function textValue(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  return typeof value === "string" ? value : "";
}

function orderValue(data: Record<string, unknown>): number {
  return typeof data.order === "number" && Number.isInteger(data.order) ? data.order : 0;
}

const cases: Array<{
  resource: string;
  kind: ContentKind;
  page: string;
  title: string;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  previewSelector: string;
}> = [
  { resource: "Events", kind: "event", page: "events.html", title: "Workshop Before", fieldLabel: "Description", oldValue: "Old event copy", newValue: "New event copy", previewSelector: "#eventsGrid .event-card" },
  { resource: "Team members", kind: "team", page: "team.html", title: "Member Before", fieldLabel: "Biography", oldValue: "Old team biography", newValue: "New team biography", previewSelector: "#fullTeamGrid .team-card" },
  { resource: "Website content", kind: "content", page: "index.html", title: "Homepage Before", fieldLabel: "Summary", oldValue: "Old homepage summary", newValue: "New homepage summary", previewSelector: ".hero" },
];

function publicItems(records: PreviewRecord[], kind: ContentKind) {
  return records.filter((record) => record.status === "published" || (kind === "event" && record.status === "completed")).map((record) => {
    const data = record.data;
    if (kind === "event") return { id: record.reference, title: record.name, description: textValue(data, "description") || textValue(data, "summary"), date: textValue(data, "date"), location: textValue(data, "location"), status: record.status, registration_open: data.registration_open === true, image: textValue(data, "image"), order: orderValue(data) };
    if (kind === "team") return { id: record.reference, title: record.name, image: textValue(data, "image"), order: orderValue(data), role: textValue(data, "role"), bio: textValue(data, "bio"), group: textValue(data, "group") };
    return { title: textValue(data, "title") || record.name, summary: textValue(data, "summary") };
  });
}

async function installMocks(page: Page, item: (typeof cases)[number]) {
  let record: PreviewRecord = {
    id: 1,
    reference: `existing-${item.kind}`,
    kind: item.kind,
    name: item.title,
    status: "published",
    created_at: "2026-01-01T00:00:00+00:00",
    data: item.kind === "event"
      ? { description: item.oldValue, date: "2027-01-18", location: "Main Hall", registration_open: true, order: 1 }
      : item.kind === "team"
        ? { role: "Developer", bio: item.oldValue, group: "BOD", order: 1 }
        : { slug: "home", title: item.title, summary: item.oldValue },
  };
  const records = [record];

  const principal = { username: "super-admin", authenticated: true, role: "super_admin", is_super_admin: true, acting_as: null, permissions: [] };
  await page.route("**/api/auth/logout", (route) => route.fulfill({ status: 401, json: { detail: "Authentication required" } }));
  await page.route("**/api/auth/login", (route) => route.fulfill({ json: principal }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: principal }));
  await page.route("**/api/admin/overview", (route) => route.fulfill({ json: { counts: { event: 1, team: 1, content: 1 }, recent: [], metrics: { total_users: 3, total_members: 12, upcoming_events: 2, pending_submissions: 4, media_storage_bytes: 4096 }, traffic: [], activity: [] } }));
  await page.route("**/api/public/site-settings", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/admin/media", (route) => route.fulfill({ json: { filename: `${"a".repeat(32)}.png`, stored: true } }));
  await page.route("**/api/public/events*", (route) => route.fulfill({ json: item.kind === "event" ? publicItems(records, item.kind) : [] }));
  await page.route("**/api/public/team*", (route) => route.fulfill({ json: item.kind === "team" ? publicItems(records, item.kind) : [] }));
  await page.route("**/api/public/content/home", (route) => {
    if (item.kind !== "content") return route.fulfill({ status: 404, json: { detail: "Content not found" } });
    const current = records.find((entry) => entry.status === "published");
    return current ? route.fulfill({ json: { title: current.data.title || current.name, summary: current.data.summary || "" } }) : route.fulfill({ status: 404, json: { detail: "Content not found" } });
  });
  await page.route("**/api/admin/records/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const last = url.pathname.split("/").at(-1) || "";
    if (last === item.kind && method === "GET") {
      const search = (url.searchParams.get("search") || "").toLowerCase();
      const visible = records.filter((entry) => !search || entry.name.toLowerCase().includes(search) || entry.reference.toLowerCase().includes(search));
      return route.fulfill({ json: { items: visible, total: visible.length, page: 1, page_size: 50 } });
    }
    if (last === "1" && method === "PATCH") {
      const body = request.postDataJSON();
      record = { ...record, ...body, data: body.data || record.data };
      records[0] = record;
      return route.fulfill({ json: record });
    }
    return route.fulfill({ status: 404, json: { detail: "Not found" } });
  });
  await page.route("**/admin/preview/*.html*", async (route) => {
    const path = new URL(route.request().url()).pathname.split("/").at(-1) || "index.html";
    if (!["index.html", "events.html", "team.html"].includes(path)) return route.fulfill({ status: 404 });
    const body = (await readFile(new URL(`../../${path}`, import.meta.url), "utf8")).replace("<head>", '<head><base href="/">');
    await route.fulfill({ status: 200, contentType: "text/html", body });
  });
  return { records, getRecord: () => record };
}

async function signInAsSuperAdmin(page: Page) {
  await page.getByLabel("Super Admin ID or Admin ID").fill("super-admin");
  await page.getByLabel("Password").fill("not-a-live-credential");
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.locator("#heading")).toHaveText("Executive overview");
}

for (const item of cases) {
  test(`Super Admin ${item.kind} preview updates, discards, and publishes`, async ({ page }) => {
    const state = await installMocks(page, item);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/admin/");
    await signInAsSuperAdmin(page);
    await expect(page.locator(".admin-preview-panel")).toBeVisible();
    await page.locator("#nav").getByRole("button", { name: item.resource, exact: true }).click({ noWaitAfter: true });
    await expect(page.locator("#heading")).toHaveText(item.resource === "Events" ? "Events" : item.resource === "Team members" ? "Team members" : "Website content");
    const row = page.locator("#content tbody tr").filter({ hasText: item.title });
    await expect(row.getByRole("button", { name: "Edit" })).toBeVisible();
    await row.getByRole("button", { name: "Edit" }).click();

    const frame = page.frameLocator("iframe.admin-preview-frame");
    const card = frame.locator(item.previewSelector).filter({ hasText: item.title });
    await expect(card).toContainText(item.oldValue);
    await page.getByLabel("Name / title").fill(`${item.title} Updated`);
    await page.getByLabel(item.fieldLabel).fill(item.newValue);
    if (item.kind === "event") {
      await page.getByLabel("Registration is open").uncheck();
      await expect(frame.locator(item.previewSelector).filter({ hasText: `${item.title} Updated` })).toContainText("Registration closed");
    }
    await expect(frame.locator(item.previewSelector).filter({ hasText: `${item.title} Updated` })).toContainText(item.newValue);
    expect(state.getRecord().name).toBe(item.title);
    expect(state.getRecord().data[item.kind === "event" ? "description" : item.kind === "team" ? "bio" : "summary"]).toBe(item.oldValue);

    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(frame.locator(item.previewSelector).filter({ hasText: item.title })).toContainText(item.oldValue);
    await expect(frame.locator(item.previewSelector).filter({ hasText: `${item.title} Updated` })).toHaveCount(0);

    const restoredRow = page.locator("#content tbody tr").filter({ hasText: item.title });
    await restoredRow.getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Name / title").fill(`${item.title} Published`);
    await page.getByLabel(item.fieldLabel).fill(`Published ${item.newValue}`);
    await expect(frame.locator(item.previewSelector).filter({ hasText: `${item.title} Published` })).toContainText(`Published ${item.newValue}`);
    await expect(page.locator(".admin-preview-status")).toContainText("visitors still see the published version");
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.locator(".admin-preview-status")).toContainText("Published. The public page now uses the saved content.");
    await expect(frame.locator(item.previewSelector).filter({ hasText: `${item.title} Published` })).toContainText(`Published ${item.newValue}`);
    expect(state.getRecord().name).toBe(`${item.title} Published`);
    expect(state.getRecord().data[item.kind === "event" ? "description" : item.kind === "team" ? "bio" : "summary"]).toBe(`Published ${item.newValue}`);
  });
}

test("Super Admin preview uses a phone-first frame and mobile Edit/Preview tabs", async ({ page }) => {
  await installMocks(page, cases[0]);
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto("/admin/");
  await signInAsSuperAdmin(page);
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    overflowing: Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .map((element) => ({
        selector: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${typeof element.className === "string" && element.className ? `.${element.className.trim().replace(/\s+/g, ".")}` : ""}`,
        right: Math.round(element.getBoundingClientRect().right),
        width: Math.round(element.getBoundingClientRect().width),
      }))
      .filter((element) => element.right > window.innerWidth + 1)
      .slice(0, 8),
  }));
  expect(layout.scrollWidth, JSON.stringify(layout.overflowing)).toBeLessThanOrEqual(360);
  await expect(page.locator(".admin-preview-mobile-tabs")).toBeVisible();
  await expect(page.locator(".admin-preview-frame-shell")).toHaveAttribute("data-device", "mobile");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator(".admin-preview-workspace")).toHaveAttribute("data-panel", "preview");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.locator(".admin-preview-workspace")).toHaveAttribute("data-panel", "edit");
  await expect(page.locator(".admin-preview-status")).toContainText("No unpublished changes");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const frame = page.frameLocator("iframe.admin-preview-frame");
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(frame.locator("html")).not.toHaveAttribute("data-theme");
});

test("Super Admin image files preview locally and upload only on Publish", async ({ page }) => {
  const state = await installMocks(page, cases[0]);
  const uploadedImages: string[] = [];
  await page.route("**/api/admin/media", async (route) => {
    uploadedImages.push("uploaded");
    await route.fulfill({ json: { filename: `${"b".repeat(32)}.png`, stored: true } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/");
  await signInAsSuperAdmin(page);
  await page.locator("#nav").getByRole("button", { name: "Events", exact: true }).click({ noWaitAfter: true });
  await expect(page.locator("#content tbody tr").filter({ hasText: cases[0].title }).getByRole("button", { name: "Edit" })).toBeVisible();
  await page.locator("#content tbody tr").filter({ hasText: cases[0].title }).getByRole("button", { name: "Edit" }).click();

  const image = await readFile(new URL("../../assets/logo.png", import.meta.url));
  await page.getByLabel("Select an image to preview (not uploaded)").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: image });
  const frame = page.frameLocator("iframe.admin-preview-frame");
  const previewImage = frame.locator("#eventsGrid .event-card img");
  await expect(previewImage).toBeVisible();
  await expect(previewImage).toHaveAttribute("src", /^blob:/);
  expect(uploadedImages).toHaveLength(0);

  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator(".admin-preview-status")).toContainText("Published. The public page now uses the saved content.");
  await expect(previewImage).toHaveAttribute("src", /\/api\/public\/media\//);
  expect(uploadedImages).toHaveLength(1);
  expect(state.getRecord().data.image).toBe(`/api/public/media/${"b".repeat(32)}.png`);
});

async function installSiteSettingsMocks(page: Page) {
  await installMocks(page, cases[2]);
  const state = { facebook_url: "https://facebook.com/itclub", instagram_url: "", discord_url: "", newsletter_url: "" };
  await page.route("**/api/super-admin/site-settings", async (route) => {
    if (route.request().method() === "PUT") Object.assign(state, route.request().postDataJSON());
    await route.fulfill({ json: state });
  });
  await page.route("**/api/public/site-settings", (route) => route.fulfill({ json: state }));
  return state;
}

test("Super Admin site settings preview discards back to the public footer", async ({ page }) => {
  const state = await installSiteSettingsMocks(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/");
  await signInAsSuperAdmin(page);
  await page.locator("#nav").getByRole("button", { name: "Site settings", exact: true }).click({ noWaitAfter: true });
  const facebook = page.getByLabel("Facebook URL");
  await expect(facebook).toHaveValue(state.facebook_url);
  const frame = page.frameLocator("iframe.admin-preview-frame");
  const facebookLink = frame.locator('[data-footer-destination="facebook_url"]');
  await expect(facebookLink).toHaveAttribute("href", state.facebook_url);

  await facebook.fill("https://facebook.com/itclub-updated");
  await expect(facebookLink).toHaveAttribute("href", "https://facebook.com/itclub-updated");
  await expect(facebookLink).toHaveClass(/admin-preview-highlight/);
  await page.getByRole("button", { name: "Save footer settings" }).click();
  expect(state.facebook_url).toBe("https://facebook.com/itclub");

  await page.getByRole("button", { name: "Discard changes" }).click({ noWaitAfter: true });
  await expect(facebook).toHaveValue("https://facebook.com/itclub");
  await expect(facebookLink).toHaveAttribute("href", "https://facebook.com/itclub");
  await expect(page.locator(".admin-preview-status")).toContainText("No unpublished changes");
});

test("Super Admin site settings publish only after confirmation", async ({ page }) => {
  const state = await installSiteSettingsMocks(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/");
  await signInAsSuperAdmin(page);
  await page.locator("#nav").getByRole("button", { name: "Site settings", exact: true }).click({ noWaitAfter: true });
  const facebook = page.getByLabel("Facebook URL");
  await expect(facebook).toHaveValue(state.facebook_url);
  const frame = page.frameLocator("iframe.admin-preview-frame");
  const facebookLink = frame.locator('[data-footer-destination="facebook_url"]');
  await facebook.fill("https://facebook.com/itclub-published");
  await expect(facebookLink).toHaveAttribute("href", "https://facebook.com/itclub-published");
  expect(state.facebook_url).toBe("https://facebook.com/itclub");
  await page.getByRole("button", { name: "Publish", exact: true }).click({ noWaitAfter: true });
  await expect(page.locator(".admin-preview-status")).toContainText("Published. The public page now uses the saved content.");
  await expect(facebookLink).toHaveAttribute("href", "https://facebook.com/itclub-published");
  expect(state.facebook_url).toBe("https://facebook.com/itclub-published");
});

test("Logged-out visitors cannot open the admin draft editor or preview", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: { detail: "Authentication required" } }));
  await page.goto("/admin/");
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator(".admin-preview-workspace")).toHaveCount(0);
  await expect(page.locator("iframe.admin-preview-frame")).toHaveCount(0);
});