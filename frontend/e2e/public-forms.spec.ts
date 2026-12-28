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
  const consent = page.locator("#contactPrivacyConsent");
  await expect(consent).toHaveJSProperty("required", true);
  await page.locator('#contactPageForm button[type="submit"]').click();
  expect(submittedBody).toBeUndefined();
  await consent.check();
  await page.locator('#contactPageForm button[type="submit"]').click();

  await expect(page.locator("#contactSuccess")).toContainText("Your message was received.");
  expect(submittedBody).toMatchObject({
    name: "Regression Visitor",
    email: "contact-test@example.com",
    consent: true,
    website: "",
    data: {
      subject: "Contact form check",
      message: "Please contact me about the club.",
    },
  });
});

test("membership form requires consent and submits the accepted value", async ({ page }) => {
  let submittedBody: unknown;
  await page.route("**/api/public/memberships", async (route) => {
    submittedBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "0123456789ABCDEF0123456789ABCDEF", status: "new" }),
    });
  });

  await page.goto("/join.html");
  await page.locator('#joinPageForm [name="name"]').fill("Regression Applicant");
  await page.locator('#joinPageForm [name="email"]').fill("applicant-test@example.com");
  await page.locator('#joinPageForm [name="phone"]').fill("+977 9812345678");
  await page.locator('#joinPageForm [name="class_name"]').fill("Class 12");
  await page.locator('#joinPageForm [name="section"]').fill("A");
  await page.locator('#joinPageForm [name="stream"]').selectOption("Science");
  await page.locator('#joinPageForm [name="motivation"]').fill("I want to learn and build with the club.");

  const consent = page.locator("#joinPrivacyConsent");
  await expect(consent).toHaveJSProperty("required", true);
  await page.locator('#joinPageForm button[type="submit"]').click();
  expect(submittedBody).toBeUndefined();
  await consent.check();
  await page.locator('#joinPageForm button[type="submit"]').click();

  await expect(page.locator("#membershipSuccess")).toContainText("Your membership application was received.");
  expect(submittedBody).toMatchObject({ consent: true, email: "applicant-test@example.com" });
});

test("event registration requires consent and sends it to the API", async ({ page }) => {
  const eventId = "ABCDEF0123456789ABCDEF0123456789";
  let submittedBody: unknown;
  await page.route("**/api/public/events*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{ id: eventId, title: "Consent Test Event", status: "published", registration_open: true }]),
    });
  });
  await page.route("**/api/public/registrations", async (route) => {
    submittedBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "FEDCBA9876543210FEDCBA9876543210", status: "new" }),
    });
  });

  await page.goto("/events.html");
  await page.locator(`[data-register-event="${eventId}"]`).click();
  await page.locator('#registerForm [name="name"]').fill("Regression Attendee");
  await page.locator('#registerForm [name="email"]').fill("attendee-test@example.com");
  await page.locator('#registerForm [name="class_name"]').fill("Class 12");
  await page.locator('#registerForm [name="section"]').fill("A");
  await page.locator('#registerForm [name="stream"]').selectOption("Science");

  const consent = page.locator("#registrationPrivacyConsent");
  await expect(consent).toHaveJSProperty("required", true);
  await page.locator('#registerForm button[type="submit"]').click();
  expect(submittedBody).toBeUndefined();
  await consent.check();
  await page.locator('#registerForm button[type="submit"]').click();

  await expect(page.locator("#registrationSuccess")).toContainText("Your event registration was received.");
  expect(submittedBody).toMatchObject({ consent: true, data: { event_id: eventId } });
});