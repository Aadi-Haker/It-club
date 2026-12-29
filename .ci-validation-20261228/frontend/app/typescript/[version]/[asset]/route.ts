import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { TYPESCRIPT_RUNTIME_VERSION } from "@/lib/code-lab-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const packageResolver = createRequire(`${process.cwd()}/package.json`);
const typescriptLibraryDirectory = dirname(packageResolver.resolve("typescript"));
const typescriptCompilerPath = resolve(typescriptLibraryDirectory, "typescript.js");

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ version: string; asset: string }> },
) {
  const { version, asset } = await params;
  if (version !== TYPESCRIPT_RUNTIME_VERSION || asset !== "typescript.js") {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const bytes = await readFile(typescriptCompilerPath);
    return new Response(bytes, {
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Length": String(bytes.byteLength),
        "Content-Type": "text/javascript; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Access-Control-Allow-Origin": "*",
        "Cross-Origin-Resource-Policy": "cross-origin",
      },
    });
  } catch {
    return new Response("The local TypeScript compiler asset is unavailable.", {
      status: 404,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}