import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url);
const readProjectFile = (name: string) => readFileSync(new URL(name, root), "utf8");
const publicScript = readProjectFile("script.js");
const teamPage = readProjectFile("team.html");
const homePage = readProjectFile("index.html");
const communityPage = readProjectFile("community.html");
const nextHeader = readProjectFile("frontend/components/site-header.tsx");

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