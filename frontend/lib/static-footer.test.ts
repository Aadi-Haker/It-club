import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const footerScript = readFileSync(new URL("../../footer.js", import.meta.url), "utf8");

class FooterLink {
  dataset: Record<string, string>;
  hidden = true;
  href = "";
  discordRow: { hidden: boolean } | null;

  constructor(destination: string, discordRow: { hidden: boolean } | null = null) {
    this.dataset = { footerDestination: destination };
    this.discordRow = discordRow;
  }

  closest(selector: string) {
    return selector === "[data-footer-discord-row]" ? this.discordRow : null;
  }
}

function renderFooterSettings(settings: Record<string, string>) {
  const discordRow = { hidden: true };
  const links = [
    new FooterLink("facebook_url"),
    new FooterLink("instagram_url"),
    new FooterLink("discord_url"),
    new FooterLink("discord_url", discordRow),
    new FooterLink("newsletter_url"),
  ];
  const socials = {
    hidden: true,
    querySelector: () => links.slice(0, 3).find((link) => !link.hidden) ?? null,
  };
  const footer = {
    querySelectorAll: () => links,
    querySelector: () => socials,
  };
  const start = footerScript.indexOf("function safeDestination(value)");
  const end = footerScript.indexOf("\n  fetch(", start);
  if (start < 0 || end < 0) throw new Error("Static footer destination renderer was not found");
  runInNewContext(`${footerScript.slice(start, end)}\napplyFooterSettings(footer, settings);`, { footer, settings, URL });
  return { links, socials, discordRow };
}

describe("static footer destinations", () => {
  it("keeps unset destinations hidden", () => {
    const { links, socials, discordRow } = renderFooterSettings({});

    expect(links.every((link) => link.hidden)).toBe(true);
    expect(socials.hidden).toBe(true);
    expect(discordRow.hidden).toBe(true);
  });

  it("shows only configured HTTPS destinations and the Discord contact row", () => {
    const { links, socials, discordRow } = renderFooterSettings({
      facebook_url: "https://facebook.com/itclub",
      instagram_url: "javascript:alert(1)",
      discord_url: "https://discord.gg/itclub",
      newsletter_url: "https://newsletter.example.com/subscribe",
    });

    expect(links[0].hidden).toBe(false);
    expect(links[0].href).toBe("https://facebook.com/itclub");
    expect(links[1].hidden).toBe(true);
    expect(links[2].href).toBe("https://discord.gg/itclub");
    expect(links[3].hidden).toBe(false);
    expect(discordRow.hidden).toBe(false);
    expect(links[4].href).toBe("https://newsletter.example.com/subscribe");
    expect(socials.hidden).toBe(false);
  });

  it("uses hosted signup without collecting visitor email addresses", () => {
    expect(footerScript).toContain("/api/public/site-settings");
    expect(footerScript).toContain('data-footer-destination="newsletter_url"');
    expect(footerScript).not.toContain("club-footer-email");
  });

  it("renders a dynamic copyright bar with a secure author link", () => {
    expect(footerScript).toContain("© ${new Date().getFullYear()} IT Club. All rights reserved. | Built by");
    expect(footerScript).toContain('href="https://www.instagram.com/aadi_32121/" target="_blank" rel="noopener noreferrer"');
    expect(footerScript).toContain('class="club-footer-copyright"');
  });
});