import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { MONACO_EDITOR_VERSION } from "@/lib/code-lab-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const packageResolver = createRequire(`${process.cwd()}/package.json`);
const monacoPackageRoot = resolve(dirname(packageResolver.resolve("monaco-editor")), "../..");
const monacoAssetsDirectory = resolve(monacoPackageRoot, "min");
const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ version: string; path: string[] }> },
) {
  const { version, path } = await params;
  if (
    version !== MONACO_EDITOR_VERSION ||
    !Array.isArray(path) ||
    path.length === 0 ||
    path[0] !== "vs" ||
    path.some((part) => !part || part === "." || part === ".." || part.includes("/") || part.includes("\\"))
  ) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const filePath = resolve(monacoAssetsDirectory, ...path);
  const pathFromRoot = relative(monacoAssetsDirectory, filePath);
  const contentType = contentTypes[extname(filePath).toLowerCase()];
  if (!pathFromRoot || pathFromRoot.startsWith(`..${sep}`) || pathFromRoot === ".." || !contentType) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const bytes = await readFile(filePath);
    return new Response(bytes, {
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Length": String(bytes.byteLength),
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("The local Monaco asset is unavailable.", {
      status: 404,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}