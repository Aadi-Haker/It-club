import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const publicScript = readFileSync(new URL("../../script.js", import.meta.url), "utf8");

class FakeElement {
  children: FakeElement[] = [];
  dataset: Record<string, string> = {};
  hidden = true;
  listeners = new Map<string, () => void | Promise<void>>();
  style: Record<string, string> = {};
  textContent = "";
  className = "";
  type = "";

  append(...children: FakeElement[]) {
    this.children.push(...children);
  }

  replaceChildren(...children: FakeElement[]) {
    this.children = children;
  }

  setAttribute() {}
  focus() {}
  scrollIntoView() {}

  addEventListener(type: string, listener: () => void | Promise<void>) {
    this.listeners.set(type, listener);
  }
}

function renderReferencePanel(panel: FakeElement) {
  const start = publicScript.indexOf("function showReferenceSuccess(");
  const end = publicScript.indexOf("\nasync function apiPost", start);
  if (start < 0 || end < 0) throw new Error("Reference panel renderer was not found");
  const document = { createElement: () => new FakeElement() };
  return runInNewContext(
    `${publicScript.slice(start, end)}\nshowReferenceSuccess(panel, "Application received.", "A1B2C3D4E5F60718293A4B5C6D7E8F90")`,
    { document, matchMedia: () => ({ matches: true }), navigator: { clipboard: { writeText: vi.fn(async () => {}) } }, panel },
  );
}

describe("public submission reference feedback", () => {
  it("keeps the reference and save warning visible and confirms Copy", async () => {
    const panel = new FakeElement();
    renderReferencePanel(panel);

    expect(panel.hidden).toBe(false);
    const row = panel.children[2];
    expect(row.children[1].textContent).toBe("A1B2C3D4E5F60718293A4B5C6D7E8F90");
    expect(panel.children[3].textContent).toContain("Save this reference");

    await row.children[2].listeners.get("click")?.();

    expect(panel.children[4].textContent).toBe("Reference copied.");
    expect(panel.hidden).toBe(false);
  });
});