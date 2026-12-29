import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { PYODIDE_RUNTIME_VERSION } from "@/lib/code-lab-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const packageResolver = createRequire(`${process.cwd()}/package.json`);
const runtimeDirectory = dirname(packageResolver.resolve("pyodide"));
const runtimeFiles: Readonly<Record<string, string>> = {
  "pyodide.js": "text/javascript; charset=utf-8",
  "pyodide.asm.js": "text/javascript; charset=utf-8",
  "pyodide.asm.wasm": "application/wasm",
  "python_stdlib.zip": "application/zip",
  "pyodide-lock.json": "application/json; charset=utf-8",
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ version: string; asset: string }> },
) {
  const { version, asset } = await params;
  const contentType = runtimeFiles[asset];
  if (version !== PYODIDE_RUNTIME_VERSION || !contentType) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const bytes = await readFile(join(runtimeDirectory, asset));
    return new Response(bytes, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Length": String(bytes.byteLength),
        "Content-Type": contentType,
        "Cross-Origin-Resource-Policy": "cross-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("The local Pyodide runtime asset is unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}