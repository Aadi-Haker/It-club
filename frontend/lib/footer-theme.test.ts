import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const footerStylesheets = [
  {
    name: "static site",
    css: readFileSync(new URL("../../footer.css", import.meta.url), "utf8"),
    foreground: "--text",
  },
  {
    name: "Next.js app",
    css: readFileSync(new URL("../app/globals.css", import.meta.url), "utf8"),
    foreground: "--foreground",
  },
];

function contrastRatio(foreground: string, background: string) {
  function luminance(color: string) {
    const channels = color.slice(1).match(/.{2}/g)?.map((channel) => Number.parseInt(channel, 16) / 255) ?? [];
    const [red, green, blue] = channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }

  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((first, second) => second - first);
  return (lighter + 0.05) / (darker + 0.05);
}

describe.each(footerStylesheets)("$name footer theme", ({ css, foreground }) => {
  it("follows the light page palette without forcing a dark surface", () => {
    const lightRule = css.match(/:root\[data-theme="light"\]\s+\.club-footer\s*\{([^}]*)\}/)?.[1];

    expect(lightRule).toBeDefined();
    expect(lightRule).toContain(`--footer-text: var(${foreground}`);
    expect(lightRule).toContain("--footer-body: var(--muted");
    expect(lightRule).toContain("--footer-muted: var(--muted");
    expect(lightRule).toContain("--footer-border: var(--border");
    expect(lightRule).not.toMatch(/(?:^|;)\s*background(?:-color)?\s*:/);
    expect(css).not.toContain("--footer-dark-background");
  });

  it("uses AA-contrast-safe colors for light footer text and accents", () => {
    const lightRule = css.match(/:root\[data-theme="light"\]\s+\.club-footer\s*\{([^}]*)\}/)?.[1];

    expect(lightRule).toContain("--footer-accent-color: #0369a1");
    expect(lightRule).toContain("--footer-hover-color: #4338ca");
    for (const color of ["#0f172a", "#475569", "#0369a1", "#4338ca"]) {
      expect(contrastRatio(color, "#f8fafc")).toBeGreaterThanOrEqual(4.5);
    }
  });
});