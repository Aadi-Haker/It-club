import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { PhpCliNode } from "php-cli-wasm/PhpCliNode";
import { WASI, OpenFile, File, ConsoleStdout, PreopenDirectory } from "@bjorn3/browser_wasi_shim";
import { RubyVM } from "@ruby/wasm-wasi";

const frontendRoot = resolve(fileURLToPath(new URL("../", import.meta.url)));

function testTypeScript() {
  const source = 'const value: number = Number(input()); console.log("TypeScript doubled:", value * 2);';
  const result = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 },
  });
  assert.equal((result.diagnostics || []).filter((item) => item.category === ts.DiagnosticCategory.Error).length, 0);
  const output = [];
  new Function("console", "input", result.outputText)({ log: (...values) => output.push(values.join(" ")) }, () => "21");
  assert.deepEqual(output, ["TypeScript doubled: 42"]);
  console.log("PASS TypeScript compiler and execution");
}

async function testPhp() {
  const inputBytes = new TextEncoder().encode("4\n9\n2\n");
  let inputOffset = 0;
  let php;
  php = new PhpCliNode({
    version: "8.4",
    code: 'echo "PHP WASM ready\\n"; $first = (int) trim(fgets(STDIN)); $second = (int) trim(fgets(STDIN)); $third = (int) trim(fgets(STDIN)); echo "PHP WASM largest: ", max($first, $second, $third), "\\n";',
    stdin: () => {
      php?.flush();
      return inputOffset < inputBytes.length ? inputBytes[inputOffset++] : null;
    },
  });
  const output = [];
  php.addEventListener("output", (event) => output.push(...(event.detail || [])));
  php.addEventListener("error", (event) => output.push(...(event.detail || [])));
  await php.binary;
  const exitCode = await php.run();
  assert.equal(inputOffset, inputBytes.length);
  assert.equal(exitCode, 0);
  assert.match(output.join(""), /PHP WASM largest: 9/);
  console.log("PASS PHP 8.4 WASM with STDIN and output");
}

async function testR() {
  const wasmPath = resolve(frontendRoot, "node_modules/webr/dist/R.wasm");
  const wasmModule = await WebAssembly.compile(await readFile(wasmPath));
  assert.ok(WebAssembly.Module.exports(wasmModule).length > 0);
  console.log("PASS R WebAssembly module compiles and exports its runtime");
}

async function testRuby() {
  const wasmPath = resolve(frontendRoot, "node_modules/@ruby/3.4-wasm-wasi/dist/ruby+stdlib.wasm");
  const wasmModule = await WebAssembly.compile(await readFile(wasmPath));
  const input = new OpenFile(new File(new TextEncoder().encode("4\n9\n2\n")));
  const output = [];
  const errors = [];
  const decoder = new TextDecoder();
  const stdout = new ConsoleStdout((bytes) => output.push(decoder.decode(bytes, { stream: true })));
  const stderr = new ConsoleStdout((bytes) => errors.push(decoder.decode(bytes, { stream: true })));
  const wasi = new WASI([], [], [input, stdout, stderr, new PreopenDirectory("/", new Map())]);
  const { vm } = await RubyVM.instantiateModule({ module: wasmModule, wasip1: wasi });
  vm.eval('first = Integer(gets); second = Integer(gets); third = Integer(gets); puts "Ruby WASM largest: #{[first, second, third].max}"');
  assert.match(output.join(""), /Ruby WASM largest: 9/);
  assert.equal(errors.join(""), "");
  console.log("PASS Ruby 3.4 WASM with STDIN and output");
}

testTypeScript();
await testPhp();
await testR();
await testRuby();