import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const adminScript = readFileSync(new URL("../../admin/admin.js", import.meta.url), "utf8");

async function initialRequestUrl(
  hostname: string,
  configuredApiBase?: string,
): Promise<string> {
  const requestedUrls: string[] = [];
  const elements: Record<string, { addEventListener?: () => void }> = {
    "#loginForm": { addEventListener: vi.fn() },
    "#refresh": {},
    "#logout": {},
  };
  const document = {
    cookie: "",
    querySelector: (selector: string) => elements[selector] ?? null,
    querySelectorAll: () => [],
    addEventListener: vi.fn(),
  };
  const window = configuredApiBase === undefined ? { addEventListener: vi.fn() } : { ITCLUB_API_BASE: configuredApiBase, addEventListener: vi.fn() };

  runInNewContext(adminScript, {
    document,
    fetch: vi.fn(async (url: string) => {
      requestedUrls.push(url);
      return { ok: false, status: 401, json: async () => ({ detail: "Authentication required" }) };
    }),
    location: { hostname, protocol: "http:" },
    window,
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  return requestedUrls[0];
}

async function adminResourceRequestUrls(paths: string[]): Promise<string[]> {
  const requestedUrls: string[] = [];
  const elements: Record<string, { addEventListener?: () => void }> = {
    "#loginForm": { addEventListener: vi.fn() },
    "#refresh": {},
    "#logout": {},
  };
  const context = {
    document: {
      cookie: "",
      querySelector: (selector: string) => elements[selector] ?? null,
      querySelectorAll: () => [],
      addEventListener: vi.fn(),
    },
    fetch: vi.fn(async (url: string) => {
      requestedUrls.push(url);
      return { ok: false, status: 401, json: async () => ({ detail: "Authentication required" }) };
    }),
    location: { hostname: "club.example.org", protocol: "https:" },
    window: { addEventListener: vi.fn() },
    URLSearchParams,
  };

  runInNewContext(adminScript, context);
  const initialRequestCount = requestedUrls.length;
  const adminContext = context as typeof context & { req: (path: string) => Promise<unknown> };
  await Promise.all(paths.map((path) => adminContext.req(path).catch(() => undefined)));
  return requestedUrls.slice(initialRequestCount);
}

async function adminRecordMutationRequestUrls(): Promise<string[]> {
  const requestedUrls: string[] = [];
  const elements: Record<string, { addEventListener?: () => void }> = {
    "#loginForm": { addEventListener: vi.fn() },
    "#refresh": {},
    "#logout": {},
  };
  const context = {
    document: {
      cookie: "",
      querySelector: (selector: string) => elements[selector] ?? null,
      querySelectorAll: () => [],
      addEventListener: vi.fn(),
    },
    fetch: vi.fn(async (url: string) => {
      requestedUrls.push(url);
      return { ok: false, status: 401, json: async () => ({ detail: "Authentication required" }) };
    }),
    location: { hostname: "club.example.org", protocol: "https:" },
    window: { addEventListener: vi.fn() },
    URLSearchParams,
  };

  runInNewContext(adminScript, context);
  const initialRequestCount = requestedUrls.length;
  const adminContext = context as typeof context & { req: (path: string, options: { method: string; body: string }) => Promise<unknown> };
  await Promise.all([
    adminContext.req("/api/admin/records/events", { method: "POST", body: "{}" }).catch(() => undefined),
    adminContext.req("/api/admin/records/123", { method: "PATCH", body: "{}" }).catch(() => undefined),
  ]);
  return requestedUrls.slice(initialRequestCount);
}

async function failedStatusMutationState() {
  const clickHandlers: Array<(event: { target: { closest: (selector: string) => unknown }; preventDefault: () => void; stopImmediatePropagation: () => void }) => unknown> = [];
  const statusCell: { textContent: string; firstChild: { textContent: string }; querySelectorAll: (selector: string) => unknown[]; replaceChildren: (...nodes: { textContent: string }[]) => void; append: (...nodes: { textContent: string }[]) => void } = {
    textContent: "draft",
    firstChild: { textContent: "draft" },
    querySelectorAll: () => [],
    replaceChildren(...nodes) {
      statusCell.textContent = nodes.map((node) => node.textContent).join("");
      statusCell.firstChild = nodes[0];
    },
    append(...nodes) {
      statusCell.textContent += nodes.map((node) => node.textContent).join("");
    },
  };
  const button = {
    dataset: { id: "99", status: "published" },
    textContent: "Publish",
    disabled: false,
    closest: (selector: string) => selector === "tr" ? row : null,
  };
  const row = { cells: [null, null, null, null, statusCell], querySelectorAll: () => [button] };
  const elements: Record<string, { addEventListener?: () => void }> = {
    "#loginForm": { addEventListener: vi.fn() },
    "#refresh": {},
    "#logout": {},
  };
  const document = {
    cookie: "",
    querySelector: (selector: string) => elements[selector] ?? null,
    querySelectorAll: () => [],
    addEventListener: (type: string, handler: unknown, capture?: boolean) => {
      if (type === "click" && capture) clickHandlers.push(handler as typeof clickHandlers[number]);
    },
    createTextNode: (textContent: string) => ({ textContent }),
    createElement: () => ({ className: "", textContent: "", setAttribute: vi.fn() }),
  };
  const context = {
    document,
    fetch: vi.fn(async (url: string) => {
      if (url.endsWith("/api/admin/records/99")) return { ok: false, status: 409, json: async () => ({ detail: "Status update rejected" }) };
      return { ok: false, status: 401, json: async () => ({ detail: "Authentication required" }) };
    }),
    location: { hostname: "club.example.org", protocol: "https:" },
    window: { addEventListener: vi.fn() },
    URLSearchParams,
  };

  runInNewContext(adminScript, context);
  const event = {
    target: { closest: (selector: string) => selector === "#content button[data-id][data-status]" ? button : null },
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  };
  await clickHandlers[0]?.(event);
  return { button, statusCell };
}

function renderAdminTable(kind: string, status: string): string {
  const elements: Record<string, { addEventListener?: () => void }> = {
    "#loginForm": { addEventListener: vi.fn() },
    "#refresh": {},
    "#logout": {},
  };
  const context = {
    document: {
      cookie: "",
      querySelector: (selector: string) => elements[selector] ?? null,
      querySelectorAll: () => [],
      addEventListener: vi.fn(),
    },
    fetch: vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ detail: "Authentication required" }) })),
    location: { hostname: "club.example.org", protocol: "https:" },
    window: { addEventListener: vi.fn() },
  };

  runInNewContext(adminScript, context);
  const adminContext = context as typeof context & { table: (rows: object[]) => string };
  return adminContext.table([{ id: 1, kind, status, reference: "TEST-REF" }]);
}

describe("admin API base URL", () => {
  it("uses the local FastAPI port for loopback development", async () => {
    await expect(initialRequestUrl("127.0.0.1")).resolves.toBe(
      "http://127.0.0.1:18001/api/auth/me",
    );
  });

  it("keeps production requests same-origin unless an API origin is configured", async () => {
    await expect(initialRequestUrl("club.example.org")).resolves.toBe("/api/auth/me");
    await expect(initialRequestUrl("club.example.org", "https://api.example.org/")).resolves.toBe(
      "https://api.example.org/api/auth/me",
    );
  });
});

describe("admin resource API kinds", () => {
  it("maps plural list and export URLs to singular backend record kinds", async () => {
    const kinds = ["memberships", "registrations", "events", "projects", "team", "contact", "content"];
    const paths = kinds.flatMap((kind) => [
      `/api/admin/records/${kind}`,
      `/api/admin/export/${kind}`,
    ]);
    const expected = kinds.flatMap((kind) => {
      const apiKind = ({ memberships: "membership", registrations: "registration", events: "event", projects: "project" } as Record<string, string>)[kind] ?? kind;
      return [`/api/admin/records/${apiKind}?page=1&page_size=50`, `/api/admin/export/${apiKind}`];
    });

    await expect(adminResourceRequestUrls(paths)).resolves.toEqual(expected);
  });

  it("renders only lifecycle actions valid for each record kind", () => {
    const membership = renderAdminTable("membership", "new");
    expect(membership).toContain('data-status="reviewing"');
    expect(membership).toContain('data-status="selected"');
    expect(membership).not.toContain('data-status="approved"');

    const event = renderAdminTable("event", "draft");
    expect(event).toContain('data-status="published"');
    expect(event).toContain('data-status="completed"');
    expect(event).toContain('data-status="cancelled"');
    expect(event).not.toContain('data-status="rejected"');
  });

  it("keeps create and record-update routes out of the list pagination adapter", async () => {
    await expect(adminRecordMutationRequestUrls()).resolves.toEqual([
      "/api/admin/records/event",
      "/api/admin/records/123",
    ]);
  });

  it("rolls back an optimistic status and restores controls after rejection", async () => {
    const { button, statusCell } = await failedStatusMutationState();

    expect(statusCell.textContent).toBe("draft Status update rejected");
    expect(button.textContent).toBe("Publish");
    expect(button.disabled).toBe(false);
  });
});