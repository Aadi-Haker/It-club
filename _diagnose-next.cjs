const { chromium } = require('/app/node_modules/playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const failures = [];
  const errors = [];
  const runnerResponses = [];
  page.on('requestfailed', (request) => {
    if (/code-lab|runner|_next\/static|_next\/hmr/i.test(request.url())) {
      failures.push({ url: request.url(), error: request.failure()?.errorText });
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (/code-lab\/runner|runner\.js|_next\/static/i.test(response.url())) {
      runnerResponses.push({ url: response.url(), status: response.status() });
    }
  });
  await page.goto('http://localhost:3000/code-lab');
  await page.waitForTimeout(5000);
  const status = await page.locator('.runner-connection').textContent().catch(() => null);
  const frames = page.frames().map((frame) => frame.url());
  console.log(JSON.stringify({ status, frames, failures, errors, runnerResponses }, null, 2));
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});