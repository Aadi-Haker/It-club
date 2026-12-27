import { expect, test } from "@playwright/test";

test("contact form submits with an empty server-checked honeypot", async ({ page }) => {
  let submittedBody: unknown;
  await page.route("**/api/public/contacts", async (route) => {
    submittedBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "0123456789ABCDEF0123456789ABCDEF", status: "new" }),
    });
  });

  await page.goto("/index.html");
  const honeypot = page.locator('#contactPageForm [name="itclub_form_check"]');
  await expect(honeypot).toHaveCount(1);
  await expect(honeypot).toHaveAttribute("autocomplete", "off");

  await page.locator('#contactPageForm [name="name"]').fill("Regression Visitor");
  await page.locator('#contactPageForm [name="email"]').fill("contact-test@example.com");
  await page.locator('#contactPageForm [name="subject"]').fill("Contact form check");
  await page.locator('#contactPageForm [name="message"]').fill("Please contact me about the club.");
  await page.locator('#contactPageForm button[type="submit"]').click();

  await expect(page.locator("#contactSuccess")).toContainText("Your message was received.");
  expect(submittedBody).toMatchObject({
    name: "Regression Visitor",
    email: "contact-test@example.com",
    website: "",
    data: {
      subject: "Contact form check",
      message: "Please contact me about the club.",
    },
  });
});