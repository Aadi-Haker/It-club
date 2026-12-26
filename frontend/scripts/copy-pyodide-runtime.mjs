import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageRoot = join(frontendRoot, "node_modules", "pyodide");
const publicRoot = join(frontendRoot, "public", "pyodide");
const expectedVersion = "0.27.7";
const files = ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "pyodide-lock.json", "python_stdlib.zip"];

const packageMetadata = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
if (packageMetadata.version !== expectedVersion) {
  throw new Error(`Expected Pyodide ${expectedVersion}; found ${packageMetadata.version ?? "an unknown version"}.`);
}

await mkdir(publicRoot, { recursive: true });
for (const file of files) {
  await copyFile(join(packageRoot, file), join(publicRoot, file));
}

console.info(`Copied pinned Pyodide ${expectedVersion} runtime assets into frontend/public/pyodide.`);