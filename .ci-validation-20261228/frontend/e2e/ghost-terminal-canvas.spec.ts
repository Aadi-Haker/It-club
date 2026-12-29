import { expect, test } from "@playwright/test";

const baseURL = process.env.ITCLUB_E2E_BASE_URL ?? "http://127.0.0.1:18001";
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

test.describe.configure({ mode: "serial" });

for (const deviceScaleFactor of [1, 1.25, 1.5]) {
  for (const viewport of viewports) {
    test(`canvases stay stable at DPR ${deviceScaleFactor} on ${viewport.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        baseURL,
        deviceScaleFactor,
        viewport: { width: viewport.width, height: viewport.height },
      });
      const page = await context.newPage();
      try {
        await page.goto("/index.html");
        await expect(page.locator('script[src*="ghost-terminal.js"]')).toHaveCount(0);
        await page.locator(".terminal-trigger").click();
        await expect(page.locator('script[src*="ghost-terminal.js"]')).toHaveCount(1);
        await expect(page.locator("#ghostTerminal")).toBeVisible();
        await page.evaluate(async () => {
          if (document.fullscreenElement) await document.exitFullscreen();
        });
        await page.keyboard.press("0");
        await expect(page.locator(".gt-screen-canvas")).toBeVisible();

        const getCanvases = () => page.locator("#ghostTerminal canvas").evaluateAll((canvases) => canvases.map((canvas) => {
          const element = canvas as HTMLCanvasElement;
          const bounds = element.getBoundingClientRect();
          return {
            className: element.className,
            width: element.width,
            height: element.height,
            clientWidth: element.clientWidth,
            clientHeight: element.clientHeight,
            left: bounds.left,
            right: bounds.right,
            top: bounds.top,
            bottom: bounds.bottom,
            contextAvailable: Boolean(element.getContext("2d")),
          };
        }));
        const hasExpectedBackingSizes = async () => {
          const canvases = await getCanvases();
          return canvases.length === 4 && canvases.every((canvas) =>
            canvas.width === Math.max(1, Math.round(canvas.clientWidth * deviceScaleFactor))
            && canvas.height === Math.max(1, Math.round(canvas.clientHeight * deviceScaleFactor))
            && canvas.contextAvailable,
          );
        };

        await expect.poll(hasExpectedBackingSizes).toBe(true);
        const initial = await getCanvases();
        await page.waitForTimeout(2500);
        const settled = await getCanvases();
        expect(settled.map(({ className, width, height }) => ({ className, width, height })))
          .toEqual(initial.map(({ className, width, height }) => ({ className, width, height })));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        for (const canvas of settled) {
          expect(canvas.width).toBeLessThanOrEqual(viewport.width * deviceScaleFactor + 2);
          expect(canvas.height).toBeLessThanOrEqual(viewport.height * deviceScaleFactor + 2);
          expect(canvas.left).toBeGreaterThanOrEqual(-1);
          expect(canvas.right).toBeLessThanOrEqual(viewport.width + 1);
          expect(canvas.top).toBeGreaterThanOrEqual(-1);
          expect(canvas.bottom).toBeLessThanOrEqual(viewport.height + 1);
        }
        const renderedPanels = await page.locator(".gt-matrix,.gt-radar,.gt-screen-canvas").evaluateAll((canvases) =>
          canvases.map((canvas) => {
            const element = canvas as HTMLCanvasElement;
            const context = element.getContext("2d");
            if (!context) return { paintedPixels: 0, whitePixels: 1 };
            const pixels = context.getImageData(0, 0, element.width, element.height).data;
            let paintedPixels = 0;
            let whitePixels = 0;
            for (let index = 0; index < pixels.length; index += 4) {
              if (pixels[index + 3] > 0) {
                paintedPixels += 1;
                if (pixels[index] === 255 && pixels[index + 1] === 255 && pixels[index + 2] === 255) whitePixels += 1;
              }
            }
            return { paintedPixels, whitePixels };
          }),
        );
        expect(renderedPanels).toHaveLength(3);
        for (const panel of renderedPanels) {
          expect(panel.paintedPixels).toBeGreaterThan(0);
          expect(panel.whitePixels).toBe(0);
        }

        const cdpSession = await context.newCDPSession(page);
        await cdpSession.send("Emulation.setDeviceMetricsOverride", {
          width: viewport.width - 30,
          height: viewport.height - 40,
          deviceScaleFactor,
          mobile: false,
        });
        await expect.poll(hasExpectedBackingSizes).toBe(true);
        const resized = await getCanvases();
        expect(resized.find((canvas) => canvas.className === "gt-matrix")?.clientWidth)
          .not.toBe(initial.find((canvas) => canvas.className === "gt-matrix")?.clientWidth);

        await page.keyboard.press("3");
        await expect(page.locator(".gt-screen-bar")).toBeVisible();
        await expect.poll(hasExpectedBackingSizes).toBe(true);
        const progressStart = await getCanvases();
        await page.waitForTimeout(750);
        const progressSettled = await getCanvases();
        expect(progressSettled.map(({ className, width, height }) => ({ className, width, height })))
          .toEqual(progressStart.map(({ className, width, height }) => ({ className, width, height })));
      } finally {
        await context.close();
      }
    });
  }
}