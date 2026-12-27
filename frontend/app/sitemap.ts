import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

  return [
    { url: siteUrl, changeFrequency: "weekly", priority: 1 },
    { url: `${siteUrl}/code-lab`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${siteUrl}/gallery.html`, changeFrequency: "weekly", priority: 0.7 },
  ];
}