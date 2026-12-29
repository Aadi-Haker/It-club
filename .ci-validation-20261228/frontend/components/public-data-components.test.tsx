import { existsSync, readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataLoadError } from "./data-load-error";
import { FeaturedEvents } from "./featured-events";
import { HomeContent } from "./home-content";

function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function renderWithClient(client: QueryClient, component: ReactNode) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>{component}</QueryClientProvider>,
  );
}

describe("public data loading and empty states", () => {
  it("reserves featured-event card geometry while events load", () => {
    const markup = renderWithClient(createQueryClient(), <FeaturedEvents />);

    expect(markup).toContain('aria-busy="true"');
    expect(markup.match(/feature-card-skeleton/g)).toHaveLength(3);
  });

  it("shows a clear empty state when no events are published", () => {
    const client = createQueryClient();
    client.setQueryData(["public-events", "featured"], []);

    expect(renderWithClient(client, <FeaturedEvents />)).toContain("There are no published upcoming events yet.");
  });

  it("reserves home-update geometry while content loads", () => {
    const markup = renderWithClient(createQueryClient(), <HomeContent />);

    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain("content-state-skeleton");
  });

  it("shows an empty state when no home update is published", () => {
    const client = createQueryClient();
    client.setQueryData(["public-content", "home"], null);

    expect(renderWithClient(client, <HomeContent />)).toContain("There are no published updates yet.");
  });

  it("offers a retry action for a public request error", () => {
    const markup = renderWithClient(createQueryClient(), <DataLoadError isFetching={false} message="Events are unavailable." onRetry={() => undefined} />);

    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Try again");
    expect(markup).toContain("Events are unavailable.");
  });

  it("keeps all displayed team photos WebP-first with JPEG fallbacks and intrinsic dimensions", () => {
    const markup = ["index.html", "team.html"]
      .map((page) => readFileSync(new URL(`../../${page}`, import.meta.url), "utf8"))
      .join("\n");
    const photos = [...markup.matchAll(/<picture><source srcset="([^"]+\.webp)" type="image\/webp" \/><img src="([^"]+\.jpeg)" alt="([^"]*)" class="team-photo" loading="lazy" decoding="async" width="1080" height="1350" \/><\/picture>/g)];

    expect(photos).toHaveLength(22);
    for (const [, webp, jpeg, alt] of photos) {
      expect(webp?.replace(/\.webp$/, ".jpeg")).toBe(jpeg);
      expect(alt?.trim()).not.toBe("");
      expect(existsSync(new URL(`../../${webp}`, import.meta.url))).toBe(true);
      expect(existsSync(new URL(`../../${jpeg}`, import.meta.url))).toBe(true);
    }
  });
});