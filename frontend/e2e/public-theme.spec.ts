import { expect, test } from "@playwright/test";

const publicPages = [
  "index.html",
  "community.html",
  "events.html",
  "join.html",
  "programs.html",
  "projects.html",
  "results.html",
  "team.html",
];

const configuredTheme = {
  accent: "#d946ef",
  accent_secondary: "#1d4ed8",
  background: "#101820",
};

type HomepageLoadState = Window & {
  homeContentLoaded?: boolean;
  siteContentLoaded?: boolean;
};

for (const startingTheme of ["dark", "light"] as const) {
  for (const publicPage of publicPages) {
    test(`${publicPage} switches themes instantly starting in ${startingTheme} mode`, async ({ page }) => {
      await page.route("**/api/public/site-content", (route) => route.fulfill({
        status: 200,
        contentType: "application/json",
        json: { theme: configuredTheme },
      }));
      await page.addInitScript((theme) => {
        localStorage.setItem("it-club-theme", theme);
      }, startingTheme);

      await page.goto(`/${publicPage}`);
      await page.waitForFunction(() => Boolean((window as Window & { __itclubSiteContent?: unknown }).__itclubSiteContent));

      const expectTheme = async (theme: "dark" | "light") => {
        const background = theme === "light" ? "rgb(248, 250, 252)" : "rgb(16, 24, 32)";
        const colors = theme === "light"
          ? { accent: "#0284c7", purple: "#8b5cf6", gradient: "#4f46e5", hero: "#0f172a" }
          : { accent: configuredTheme.accent, purple: configuredTheme.accent_secondary, gradient: configuredTheme.accent_secondary, hero: configuredTheme.accent };
        await expect.poll(() => page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor)).toBe(background);
        const variables = await page.locator("html").evaluate((root) => {
          const style = getComputedStyle(root);
          return {
            accent: style.getPropertyValue("--cyan").trim(),
            purple: style.getPropertyValue("--purple").trim(),
            gradient: style.getPropertyValue("--grad").trim(),
            hero: style.getPropertyValue("--grad-text").trim(),
          };
        });
        expect(variables.accent).toBe(colors.accent);
        expect(variables.purple).toBe(colors.purple);
        expect(variables.gradient).toContain(colors.gradient);
        expect(variables.hero).toContain(colors.hero);
        expect(await page.locator("html").getAttribute("style")).toBeNull();
        await expect(page.locator("#itclub-site-content-theme")).toHaveCount(1);
      };

      await expectTheme(startingTheme);
      await page.locator("#themeToggle").click();
      await expectTheme(startingTheme === "dark" ? "light" : "dark");
      await page.locator("#themeToggle").click();
      await expectTheme(startingTheme);
    });
  }
}

test("homepage keeps its index copy when only generic published placeholders are available", async ({ page }) => {
  await page.route("**/api/public/site-content", (route) => route.fulfill({ status: 503, json: { detail: "Unavailable" } }));
  await page.route("**/api/public/content/home", (route) => route.fulfill({ json: { title: "Welcome", summary: "Public announcement" } }));

  for (const path of ["/", "/index.html"]) {
    await page.goto(path);

    await expect(page.locator("[data-home-content-title]")).toHaveText("BUILDING THE NEXT GENERATION OF BUILDERS.");
    await expect(page.locator("[data-home-content-summary]")).toHaveText("The Premier IT & Software Development Club • Building Real-World Tech & Community");
  }
});

test("homepage still applies non-placeholder published copy", async ({ page }) => {
  await page.route("**/api/public/site-content", (route) => route.fulfill({ status: 503, json: { detail: "Unavailable" } }));
  await page.route("**/api/public/content/home", (route) => route.fulfill({ json: { title: "Custom homepage title", summary: "Custom homepage summary" } }));

  await page.goto("/");

  await expect(page.locator("[data-home-content-title]")).toHaveText("Custom homepage title");
  await expect(page.locator("[data-home-content-summary]")).toHaveText("Custom homepage summary");
});

test("live homepage content leaves the index hero copy intact", async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as HomepageLoadState;
    state.homeContentLoaded = false;
    state.siteContentLoaded = false;
    document.addEventListener("itclub:published-content-loaded", () => { state.homeContentLoaded = true; });
    window.addEventListener("itclub:site-content-loaded", () => { state.siteContentLoaded = true; });
  });

  for (const path of ["/", "/index.html"]) {
    await page.goto(path);
    await expect.poll(() => page.evaluate(() => {
      const state = window as HomepageLoadState;
      return state.homeContentLoaded && state.siteContentLoaded;
    })).toBe(true);

    await expect(page.locator("[data-home-content-title]")).toHaveText("BUILDING THE NEXT GENERATION OF BUILDERS.");
    await expect(page.locator("[data-home-content-summary]")).toHaveText("The Premier IT & Software Development Club • Building Real-World Tech & Community");
  }
});