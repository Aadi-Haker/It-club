# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: site-and-admin.spec.ts >> admin login uses server auth and debounces record search
- Location: e2e\site-and-admin.spec.ts:732:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: locator('#nav')
Expected substring: "Events"
Received string:    "IT CLUBCONTROL CENTERMy devices"
Timeout: 10000ms

Call log:
  - Expect "toContainText" locator('#nav') with timeout 10000ms
  - waiting for locator('#nav')
    23 × locator resolved to <nav id="nav" class="admin-sidebar" aria-label="Control center navigation">…</nav>
       - unexpected value "IT CLUBCONTROL CENTERMy devices"

```

```yaml
- navigation "Control center navigation":
  - link "IT CLUB":
    - /url: /
    - strong: IT CLUB
  - button "My devices"
```

# Test source

```ts
  643 |   await expect(page.locator(".code-lab-file-tab")).toHaveText("LargestOfThree.java");
  644 |   await page.locator("#runCode").click();
  645 |   await expect(status).toHaveText("WAITING FOR INPUT", { timeout: 120_000 });
  646 |   await expect(terminalRows).toContainText("Enter the first number:");
  647 |   await expect(terminalRows).not.toContainText("Program is waiting for input");
  648 |   await enterConsoleLine("10");
  649 |   await expect(terminalRows).toContainText("Enter the second number:");
  650 |   await expect(status).toHaveText("WAITING FOR INPUT");
  651 |   await enterConsoleLine("20 30");
  652 |   await expect(status).toHaveText("COMPLETED", { timeout: 120_000 });
  653 |   await expect(terminalRows).toContainText("10");
  654 |   await expect(terminalRows).toContainText("20 30");
  655 |   await expect(terminalRows).toContainText("Enter the third number:");
  656 |   await expect(terminalRows).toContainText("The largest number is: 30.0");
  657 |   await expect(terminalRows).not.toContainText("Program is waiting for input");
  658 |   await expect(terminalRows).not.toContainText("docker pull");
  659 | 
  660 |   await setCode('import java.util.ArrayList;\nimport java.util.HashMap;\nclass ScoreBook {\n    private final ArrayList<String> members = new ArrayList<>();\n    private final HashMap<String, Integer> scores = new HashMap<>();\n    void add(String name, int score) { members.add(name); scores.put(name, score); }\n    int total() { int value = 0; for (String name : members) value += scores.get(name); return value; }\n}\npublic class ClubScores {\n    static int fibonacci(int n) { return n < 2 ? n : fibonacci(n - 1) + fibonacci(n - 2); }\n    public static void main(String[] args) {\n        try {\n            ScoreBook book = new ScoreBook();\n            book.add("Ada", 42);\n            book.add("Grace", 58);\n            System.out.println("Members: 2, total: " + book.total() + ", fib: " + fibonacci(10));\n        } catch (RuntimeException error) {\n            System.out.println("Unexpected: " + error.getMessage());\n        }\n    }\n}');
  661 |   await expect(page.locator(".code-lab-file-tab")).toHaveText("ClubScores.java");
  662 |   await page.locator("#runCode").click();
  663 |   await expect(status).toHaveText("COMPLETED", { timeout: 120_000 });
  664 |   await expect(terminalRows).toContainText("Members: 2, total: 100, fib: 55");
  665 | 
  666 |   await setCode('public class SyntaxIssue {\n    public static void main(String[] args) {\n        System.out.println("missing semicolon")\n    }\n}');
  667 |   await page.locator("#runCode").click();
  668 |   await expect(status).toHaveText("ERROR", { timeout: 120_000 });
  669 |   await expect(terminalRows).toContainText("SyntaxIssue.java:3:");
  670 |   await expect(terminalRows).not.toContainText("[object Object]");
  671 | });
  672 | 
  673 | test("legacy Code Lab theme switcher updates the hub, workspace, Monaco, and console", async ({ page }) => {
  674 |   test.setTimeout(60_000);
  675 |   const legacySiteBase = process.env.ITCLUB_LEGACY_SITE_URL ?? "http://127.0.0.1:18001";
  676 |   await page.addInitScript(() => localStorage.removeItem("it-club-theme"));
  677 |   await page.goto(new URL("/programs.html", legacySiteBase).toString());
  678 | 
  679 |   const pythonCard = page.locator('.language-card[data-language="Python"]');
  680 |   const languageGrid = page.locator(".language-grid");
  681 |   await expect(page.getByRole("heading", { name: "Choose a language" })).toBeVisible();
  682 |   const gridColumnCount = async () => (await languageGrid.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns)).split(/\s+/).length;
  683 |   expect(await gridColumnCount()).toBe(4);
  684 |   await expect(pythonCard.locator("strong")).toHaveText("Python Editor");
  685 |   await expect(pythonCard.locator("strong")).toHaveCSS("white-space", "nowrap");
  686 |   await expect(pythonCard.locator(".code-lab-card-runtime")).toHaveCount(0);
  687 |   await expect(pythonCard.locator("svg.language-logo")).toBeVisible();
  688 |   await expect(pythonCard).toHaveCSS("display", "flex");
  689 |   await expect(pythonCard).toHaveCSS("flex-direction", "row");
  690 |   await page.setViewportSize({ width: 1100, height: 900 });
  691 |   expect(await gridColumnCount()).toBe(4);
  692 |   await page.setViewportSize({ width: 1099, height: 900 });
  693 |   expect(await gridColumnCount()).toBe(2);
  694 |   await page.setViewportSize({ width: 768, height: 900 });
  695 |   expect(await gridColumnCount()).toBe(2);
  696 |   await page.setViewportSize({ width: 600, height: 900 });
  697 |   expect(await gridColumnCount()).toBe(1);
  698 |   await page.setViewportSize({ width: 480, height: 900 });
  699 |   expect(await gridColumnCount()).toBe(1);
  700 |   await page.setViewportSize({ width: 360, height: 900 });
  701 |   expect(await gridColumnCount()).toBe(1);
  702 |   await page.setViewportSize({ width: 1280, height: 900 });
  703 |   await expect(pythonCard).toHaveCSS("background-color", "rgb(20, 31, 46)");
  704 |   await page.locator("#themeToggle").click();
  705 |   await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  706 |   await expect(pythonCard).toHaveCSS("background-color", "rgb(255, 255, 255)");
  707 |   await expect.poll(() => page.evaluate(() => localStorage.getItem("it-club-theme"))).toBe("light");
  708 | 
  709 |   await pythonCard.click();
  710 |   await expect(page.locator(".code-lab-theme-toggle")).toBeVisible();
  711 |   await expect(page.locator(".monaco-editor")).toHaveClass(/(^|\s)vs(\s|$)/);
  712 |   await expect(page.locator("#codeEditorPanel")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  713 | 
  714 |   await page.locator("#codeOutputTab").click();
  715 |   await expect(page.locator(".code-output-terminal .xterm")).toBeVisible();
  716 |   await expect(page.locator(".code-output-terminal")).toHaveCSS("background-color", "rgb(248, 250, 252)");
  717 |   await page.getByRole("tab", { name: "Terminal", exact: true }).click();
  718 |   await expect(page.locator(".code-lab-shell-terminal")).toHaveCSS("background-color", "rgb(248, 250, 252)");
  719 |   await page.locator(".code-lab-theme-toggle").click();
  720 |   await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  721 |   await expect(page.locator(".monaco-editor")).toHaveClass(/(^|\s)vs-dark(\s|$)/);
  722 |   await expect(page.locator(".code-lab-shell-terminal")).toHaveCSS("background-color", "rgb(8, 13, 21)");
  723 |   await page.getByRole("tab", { name: "Program output" }).click();
  724 |   await expect(page.locator(".code-output-terminal")).toHaveCSS("background-color", "rgb(8, 13, 21)");
  725 |   await expect.poll(() => page.evaluate(() => localStorage.getItem("it-club-theme"))).toBe("dark");
  726 | 
  727 |   await page.getByRole("button", { name: "All Languages" }).click();
  728 |   await expect(page.getByRole("heading", { name: "Choose a language" })).toBeVisible();
  729 |   await expect(pythonCard).toHaveCSS("background-color", "rgb(20, 31, 46)");
  730 | });
  731 | 
  732 | test("admin login uses server auth and debounces record search", async ({ page }) => {
  733 |   const username = process.env.E2E_ADMIN_USERNAME;
  734 |   const password = process.env.E2E_ADMIN_PASSWORD;
  735 |   test.skip(!username || !password, "Compose integration credentials were not provided.");
  736 |   await page.setViewportSize({ width: 360, height: 900 });
  737 |   await page.goto("/admin/");
  738 |   await page.getByLabel("Super Admin ID or Admin ID").fill(username!);
  739 |   await page.getByLabel("Password").fill(password!);
  740 |   await page.getByRole("button", { name: "Sign in securely" }).click();
  741 |   await expect(page.locator("#app")).toBeVisible();
  742 |   await expect(page.locator("#heading")).toHaveText("Overview");
> 743 |   await expect(page.locator("#nav")).toContainText("Events");
      |                                      ^ Error: expect(locator).toContainText(expected) failed
  744 |   expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  745 | 
  746 |   await page.locator("#nav").getByRole("button", { name: "Events" }).click();
  747 |   const search = page.locator('[data-admin-search="events"]');
  748 |   await expect(search).toBeVisible();
  749 |   let listRequests = 0;
  750 |   page.on("request", (request) => {
  751 |     const url = new URL(request.url());
  752 |     if (url.pathname === "/api/admin/records/event" && url.searchParams.has("search")) listRequests += 1;
  753 |   });
  754 |   await search.evaluate((input) => {
  755 |     const field = input as HTMLInputElement;
  756 |     for (const value of ["w", "wo", "workshop"]) {
  757 |       field.value = value;
  758 |       field.dispatchEvent(new Event("input", { bubbles: true }));
  759 |     }
  760 |   });
  761 |   await expect(page.locator(".record-empty-state")).toContainText("No records match these filters.");
  762 |   await expect(page.locator(".record-pagination")).toBeVisible();
  763 |   expect(listRequests).toBe(1);
  764 | 
  765 |   await page.locator("#nav").getByRole("button", { name: "My devices" }).click();
  766 |   await expect(page.locator("#content")).toContainText("My devices");
  767 |   await expect(page.locator("#sessionList .account-card")).not.toHaveCount(0);
  768 |   await expect(page.locator("#sessionList")).not.toContainText(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
  769 | });
```