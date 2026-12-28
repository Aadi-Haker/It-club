import { expect, test } from "@playwright/test";

test("selection results require the private reference and never search or echo a name", async ({ page }) => {
  const reference = "0123456789ABCDEF0123456789ABCDEF";
  let submittedBody: unknown;
  await page.route("**/api/public/selection-check", async (route) => {
    submittedBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ result: "selected", message: "You are selected for the IT Club. Congratulations!" }),
    });
  });

  await page.goto("/results.html");
  const form = page.locator("#selectionCheckForm");
  await expect(form.locator('[name="reference"]')).toHaveJSProperty("required", true);
  await expect(form.locator('[name="name"]')).toHaveCount(0);
  await expect(page.locator("#selectionReferenceHelp")).toContainText("If you lost it");
  await form.locator('[name="reference"]').fill(reference);
  await form.getByRole("button", { name: "Search Result" }).click();

  await expect(page.locator("#selectionResultMessage")).toContainText("You are selected");
  await expect(page.locator("#selectionResultTitle")).toHaveText("Your selection result");
  await expect(page.locator("#selectionResultCard")).not.toContainText(reference);
  await expect(page.locator("#selectionResultCard")).not.toContainText("Regression Applicant");
  expect(submittedBody).toEqual({ reference });
});