import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("Admin uploads an image that is normalized to WebP", async ({ page }) => {
  const username = process.env.E2E_ADMIN_USERNAME;
  const password = process.env.E2E_ADMIN_PASSWORD;
  test.skip(!username || !password, "Isolated browser-test credentials were not provided.");

  await page.goto("/admin/");
  await page.getByLabel("Super Admin ID or Admin ID").fill(username!);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.locator("#app")).toBeVisible();
  await expect(page.locator("#heading")).toHaveText("Executive overview");
  await expect(page.locator("#nav")).toContainText("Media");
  await page.locator("#nav").getByRole("button", { name: "Media" }).click();

  const uploadResponse = page.waitForResponse((response) => {
    const request = response.request();
    return new URL(response.url()).pathname === "/api/admin/media" && request.method() === "POST";
  });
  const logo = await readFile(new URL("../../assets/logo.png", import.meta.url));
  await page.locator('#mediaUploadForm input[name="file"]').setInputFiles({
    name: "synthetic-test-logo.png",
    mimeType: "image/png",
    buffer: logo,
  });
  await page.locator('#mediaUploadForm button[type="submit"]').click();

  const response = await uploadResponse;
  expect(response.status()).toBe(200);
  const result = await response.json() as { filename: string };
  expect(result.filename).toMatch(/^[a-f0-9]{32}\.webp$/);
  await expect(page.locator("#mediaStatus")).toHaveText("Asset uploaded.");
  await expect(page.getByText(result.filename, { exact: true })).toBeVisible();
});