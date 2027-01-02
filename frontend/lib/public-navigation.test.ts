import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url);
const readProjectFile = (name: string) => readFileSync(new URL(name, root), "utf8");
const publicScript = readProjectFile("script.js");
const publicStyles = readProjectFile("styles.css").replace(/\r\n/g, "\n");
const siteContentScript = readProjectFile("site-content.js");
const teamPage = readProjectFile("team.html");
const homePage = readProjectFile("index.html");
const communityPage = readProjectFile("community.html");
const nextHeader = readProjectFile("frontend/components/site-header.tsx");
const publicPages = ["index.html", "events.html", "gallery.html", "join.html", "results.html", "team.html"];

describe("public navigation and team content", () => {
  it("corrects the legacy community logo path and uses the shared navigation labels", () => {
    expect(communityPage).toContain("assets/logo.jpeg");
    expect(publicScript).toContain('img[src="assets/logo.jpeg"]');
    expect(publicScript).toContain("image.src='assets/logo.png'");
    expect(publicScript).toContain("link.textContent='About Us'");
    expect(publicScript).toContain("teamLink.textContent='Our Team'");
    expect(publicScript).toContain("joinCta.textContent='Join Club'");
    expect(nextHeader).toContain('["About Us", "/index.html#about"]');
    expect(nextHeader).toContain('["Our Team", "/team.html"]');
  });

  it("removes Projects from public navigation", () => {
    expect(existsSync(new URL("projects.html", root))).toBe(false);
    for (const page of publicPages) {
      expect(readProjectFile(page)).not.toMatch(/href=["'][^"']*projects\.html/i);
    }
    expect(nextHeader).not.toContain('["Projects", "/projects.html"]');
    expect(publicScript).toContain("link.getAttribute('href')?.toLowerCase()==='projects.html'");
    expect(publicScript).toContain("link.textContent.trim().toLowerCase()==='projects'");
    expect(siteContentScript).toContain("!/^\\/?projects\\.html(?:#.*)?$/i.test(String(item.href||''))");
  });

  it("keeps navigation links neutral until hover, keyboard focus, or press", () => {
    expect(publicStyles).toMatch(/\.nav-links a\s*\{[^}]*color:\s*var\(--text\);/);
    expect(publicStyles).toContain(".nav-links a.active { color: var(--text); }");
    expect(publicStyles).toContain(".nav-links a:focus-visible,\n.nav-links a:active {");
    expect(publicStyles).toContain("@media (hover: hover) and (pointer: fine) {\n  .nav-links a:hover {");
    expect(publicStyles).not.toContain(".nav-links a.active::after");
    expect(publicStyles).toContain('.nav-links[data-pill-accent="true"]::before');
    expect(publicStyles).toContain('[data-theme="light"] .nav-links a { --nav-color: var(--nav-color-light); }');
    for (const [key, dark, light] of [
      ["home", "#00ff66", "#007a31"],
      ["about", "#00e5ff", "#006c7a"],
      ["events", "#ffb000", "#8a5600"],
      ["code-lab", "#b6ff00", "#547500"],
      ["team", "#9d6bff", "#5930a8"],
      ["results", "#ff3b5c", "#ba1237"],
    ]) {
      expect(publicStyles).toContain(`.nav-links a[data-nav-theme="${key}"] { --nav-color-dark: ${dark}; --nav-color-light: ${light}; }`);
    }
    expect(publicScript).toContain("getComputedStyle(link).color");
    expect(publicScript).toContain("closest('.nav-links a:focus-visible')");
    expect(publicScript).toContain("event.pointerType!=='touch'");
  });

  it("keeps the public roster read-only and gives each team photo a meaningful alt", () => {
    expect(teamPage).not.toContain("openAddMemberBtn");
    expect(teamPage).not.toContain("addMemberModal");
    expect(publicScript).not.toContain("addMemberForm");
    expect(homePage).toContain('alt="Christina Poudel"');
    expect(homePage).toContain("<h3>Christina Poudel</h3>");
    expect(teamPage).toContain('alt="Christina Poudel"');
    expect(teamPage).toContain("<h3>Christina Poudel</h3>");

    for (const page of [homePage, teamPage]) {
      const photoTags = page.match(/<img\b[^>]*class="team-photo"[^>]*>/g) ?? [];
      expect(photoTags.length).toBeGreaterThan(0);
      expect(photoTags.every((tag) => /\balt="[^"]+"/.test(tag))).toBe(true);
    }
  });
});