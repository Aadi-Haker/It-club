import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteFooterContent } from "../components/site-footer";

describe("SiteFooter", () => {
  it("hides unset social, Discord, and hosted newsletter destinations", () => {
    const footer = renderToStaticMarkup(createElement(SiteFooterContent, { destinations: {} }));

    expect(footer).toContain("Fostering a culture of innovation and excellence in computer science at CCRC.");
    expect(footer).toContain('href="mailto:itclub@ccrc.edu.np"');
    expect(footer).toContain("CCRC, Balkumari, Kathmandu, Nepal");
    expect(footer).not.toContain('class="club-footer-social"');
    expect(footer).not.toContain("Join our Discord");
    expect(footer).not.toContain("Subscribe to Updates");
    expect(footer).not.toContain('type="email"');
    expect(footer.match(/class="club-footer-heading"/g)).toHaveLength(3);
  });

  it("renders only configured HTTPS destinations and the hosted signup link", () => {
    const footer = renderToStaticMarkup(createElement(SiteFooterContent, { destinations: {
      facebook_url: "https://facebook.com/itclub",
      instagram_url: "javascript:alert(1)",
      discord_url: "https://discord.gg/itclub",
      newsletter_url: "https://newsletter.example.com/subscribe",
    } }));

    expect(footer).toContain('href="https://facebook.com/itclub"');
    expect(footer).toContain('href="https://discord.gg/itclub"');
    expect(footer).toContain('href="https://newsletter.example.com/subscribe"');
    expect(footer).toContain("Join our Discord");
    expect(footer).toContain("Subscribe to Updates");
    expect(footer).not.toContain("javascript:");
    expect(footer).not.toContain('type="email"');
  });

  it("renders a current-year copyright bar with a secure author link", () => {
    const footer = renderToStaticMarkup(createElement(SiteFooterContent, { destinations: {} }));

    expect(footer).toContain(`© ${new Date().getFullYear()} IT Club. All rights reserved. | Built by`);
    expect(footer).toContain('href="https://www.instagram.com/aadi_32121/"');
    expect(footer).toContain('target="_blank"');
    expect(footer).toContain('rel="noopener noreferrer"');
    expect(footer).toContain('class="club-footer-copyright"');
  });
});