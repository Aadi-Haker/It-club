import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, relative, resolve, sep } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const packageResolver = createRequire(`${process.cwd()}/package.json`);
const roots = [
  { prefix: ["code-playpad", "0.23.2"], packageName: "code-playpad", packagePath: "" },
  { prefix: ["go-toolchain", "0.2.0"], packageName: "@code-playpad/toolchain-for-go", packagePath: "dist" },
  { prefix: ["swift-wasm", "0.1.0"], packageName: "@live-codes/swift-wasm", packagePath: "" },
  { prefix: ["kotlin-wasm", "0.4.1"], packageName: "@live-codes/kotlin-wasm", packagePath: "" },
  { prefix: ["scala-wasm", "0.1.2"], packageName: "@live-codes/scala-wasm", packagePath: "" },
  { prefix: ["dart-wasm", "0.7.0"], packageName: "@live-codes/dart-wasm", packagePath: "dist" },
  { prefix: ["sqljs"], packageName: "sql.js", packagePath: "dist" },
  { prefix: ["php-cli-wasm", "0.2.0"], packageName: "php-cli-wasm", packagePath: "" },
  { prefix: ["webr", "0.6.1", "dist"], packageName: "webr", packagePath: "dist" },
  { prefix: ["ruby", "3.4-wasm-wasi", "2.11.1", "dist"], packageName: "@ruby/3.4-wasm-wasi", packagePath: "dist" },
  { prefix: ["ruby", "wasm-wasi", "2.11.1"], packageName: "@ruby/wasm-wasi", packagePath: "" },
  { prefix: ["browser-wasi-shim", "0.4.2"], packageName: "@bjorn3/browser_wasi_shim", packagePath: "" },
] as const;

const contentTypes: Readonly<Record<string, string>> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".ts": "text/typescript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".zip": "application/zip",
  ".html": "text/html; charset=utf-8",
  ".data": "application/octet-stream",
  ".bin": "application/octet-stream",
  ".gz": "application/octet-stream",
  ".0": "application/octet-stream",
  ".1": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  ".frag": "text/plain; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".otf": "font/otf",
  ".map": "application/json; charset=utf-8",
};
const packageRootCache = new Map<string, Promise<string>>();

function findPackageRoot(packageName: string): Promise<string> {
  const cached = packageRootCache.get(packageName);
  if (cached) return cached;
  const pending = (async () => {
    let entry: string;
    try {
      entry = packageResolver.resolve(packageName);
    } catch {
      try {
        entry = packageResolver.resolve(`${packageName}/package.json`);
      } catch {
        entry = resolve(process.cwd(), "node_modules", ...packageName.split("/"), "package.json");
      }
    }
    let directory = dirname(entry);
    while (true) {
      try {
        const metadata = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as { name?: string };
        if (metadata.name === packageName) return directory;
      } catch {
        // Keep walking toward node_modules until the package manifest is found.
      }
      const parent = dirname(directory);
      if (parent === directory) throw new Error(`Could not locate the ${packageName} package root.`);
      directory = parent;
    }
  })();
  packageRootCache.set(packageName, pending);
  return pending;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ asset: string[] }> },
) {
  const { asset } = await params;
  if (!Array.isArray(asset) || asset.length < 2 || asset.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const match = roots.find(({ prefix }) => prefix.every((part, index) => asset[index] === part));
  if (!match) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

  let packageRoot: string;
  try {
    packageRoot = await findPackageRoot(match.packageName);
  } catch {
    return new Response("The local browser runtime package is unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const fileName = asset.slice(match.prefix.length).join(sep);
  const target = resolve(packageRoot, match.packagePath, fileName);
  const allowedRoot = resolve(packageRoot, match.packagePath);
  const relativeTarget = relative(allowedRoot, target);
  const contentType = contentTypes[extname(target).toLowerCase()];
  if (!contentType || relativeTarget.startsWith(`..${sep}`) || relativeTarget === ".." || resolve(target) !== target) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const bytes = await readFile(join(allowedRoot, relativeTarget));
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
    return new Response("The local browser runtime asset is unavailable.", {
      status: 404,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
