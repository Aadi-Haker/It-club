import { describe, expect, it } from "vitest";
import { languageCatalog } from "./language-catalog";
import {
  appendBoundedOutput,
  claimCodeLabRun,
  CODE_LAB_LIMITS,
  codeLabRunTimeLimit,
  codeLabRequestOrigin,
  createRunnerContentSecurityPolicy,
  createStdinLines,
  isCodeLabRunnerEvent,
  RunGeneration,
  pythonTracebackLine,
  validateCodeLabRunRequest,
} from "./code-lab-runtime";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key) { return values.get(key) ?? null; },
    key(index) { return [...values.keys()][index] ?? null; },
    removeItem(key) { values.delete(key); },
    setItem(key, value) { values.set(key, value); },
  };
}

describe("Code Lab browser runtime protocol", () => {
  it("enables browser-local runtimes and an isolated HTML preview", () => {
    const enabled = languageCatalog.filter((language) => language.executionSupported);
    expect(enabled.map((language) => language.id).sort()).toEqual([
      "c", "cpp", "csharp", "css", "dart", "go", "html", "java", "javascript", "kotlin", "php", "python", "r", "ruby", "rust", "scala", "sql", "swift", "typescript",
    ]);
  });

  it("validates supported requests and rejects unsupported languages and oversized UTF-8 payloads", () => {
    expect(validateCodeLabRunRequest({ kind: "run", requestId: "run-1", languageId: "python", code: "print(1)", stdin: "" }))
      .toMatchObject({ languageId: "python", code: "print(1)" });
    expect(validateCodeLabRunRequest({ kind: "run", requestId: "run-ts", languageId: "typescript", code: "console.log(1)", stdin: "" }))
      .toMatchObject({ languageId: "typescript", code: "console.log(1)" });
    expect(validateCodeLabRunRequest({ kind: "run", requestId: "run-java", languageId: "java", code: "public class Main {}", stdin: "" }))
      .toMatchObject({ languageId: "java", code: "public class Main {}" });
    for (const languageId of ["sql", "php", "r", "ruby"] as const) {
      expect(validateCodeLabRunRequest({ kind: "run", requestId: `run-${languageId}`, languageId, code: "", stdin: "" }))
        .toMatchObject({ languageId });
    }
    for (const languageId of ["c", "cpp", "csharp", "swift", "kotlin", "go", "rust", "scala", "dart"] as const) {
      expect(validateCodeLabRunRequest({ kind: "run", requestId: `run-${languageId}`, languageId, code: "main", stdin: "" }))
        .toMatchObject({ languageId, code: "main" });
    }
    expect(() => validateCodeLabRunRequest({
      kind: "run", requestId: "run-3", languageId: "javascript", code: "🙂".repeat(CODE_LAB_LIMITS.sourceBytes), stdin: "",
    })).toThrow("Source code exceeds");
    expect(() => validateCodeLabRunRequest({
      kind: "run", requestId: "run-4", languageId: "python", code: "", stdin: "x".repeat(CODE_LAB_LIMITS.inputBytes + 1),
    })).toThrow("Program input exceeds");
  });

  it("allows the larger first-run compiler toolchains their configured startup window", () => {
    expect(codeLabRunTimeLimit("c")).toBe(120_000);
    expect(codeLabRunTimeLimit("go")).toBe(120_000);
    expect(codeLabRunTimeLimit("swift")).toBe(180_000);
    expect(codeLabRunTimeLimit("kotlin")).toBe(180_000);
    expect(codeLabRunTimeLimit("scala")).toBe(180_000);
    expect(codeLabRunTimeLimit("javascript")).toBe(CODE_LAB_LIMITS.runTimeMs);
  });

  it("creates fresh line input while preserving blank lines and treating empty input as EOF", () => {
    expect(createStdinLines("")).toEqual([]);
    expect(createStdinLines("12.5\n\n42\n")).toEqual(["12.5", "", "42"]);
    expect(createStdinLines("\n")).toEqual([""]);
    expect(createStdinLines("first\r\nsecond")).toEqual(["first", "second"]);
    expect(createStdinLines("12\n42")).not.toBe(createStdinLines("12\n42"));
  });

  it("bounds combined output and identifies stale or malformed runner messages", () => {
    expect(appendBoundedOutput(4, "abcdef", 8)).toEqual({ text: "abcd", nextLength: 8, truncated: true });
    expect(isCodeLabRunnerEvent({ kind: "output", requestId: "run-a", stream: "stdout", text: "ok" }, "run-a")).toBe(true);
    expect(isCodeLabRunnerEvent({ kind: "output", requestId: "run-old", stream: "stdout", text: "stale" }, "run-a")).toBe(false);
    expect(isCodeLabRunnerEvent({ kind: "output", requestId: "run-a", stream: "network", text: "bad" }, "run-a")).toBe(false);
    expect(isCodeLabRunnerEvent({ kind: "error", requestId: "run-a", category: "syntax", message: "invalid syntax" })).toBe(true);
    expect(isCodeLabRunnerEvent({ kind: "error", requestId: "run-a", category: "transpile", message: "invalid TypeScript" })).toBe(true);
  });

  it("tracks cancellation and suppresses messages from superseded runs", () => {
    const runs = new RunGeneration();
    const first = runs.start();
    expect(runs.isCurrent(first)).toBe(true);
    const second = runs.start();
    expect(runs.isCurrent(first)).toBe(false);
    expect(runs.isCurrent(second)).toBe(true);
    runs.cancel();
    expect(runs.isCurrent(second)).toBe(false);
  });

  it("enforces an accidental-repeat cooldown per session tab", () => {
    const storage = memoryStorage();
    expect(claimCodeLabRun(storage, 10_000)).toEqual({ allowed: true });
    expect(claimCodeLabRun(storage, 10_999)).toEqual({ allowed: false, retryAfterMs: 1 });
    expect(claimCodeLabRun(storage, 11_000)).toEqual({ allowed: true });
    expect(claimCodeLabRun({
      getItem() { throw new Error("storage disabled"); },
      setItem() { throw new Error("storage disabled"); },
    }, 12_000)).toEqual({ allowed: true });
  });

  it("scopes the runner CSP to its local assets and denies general network access", () => {
    const policy = createRunnerContentSecurityPolicy("https://code.example.test/some/path");

    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toContain("connect-src https://code.example.test/code-lab/runner/workers/ https://code.example.test/assets/vendor/ https://code.example.test/pyodide/");
    expect(policy).toContain("https://cdn.jsdelivr.net/npm/@code-playpad/");
    expect(policy).toContain("worker-src 'self' blob: data:");
    expect(policy).toContain("frame-src https://code.example.test about: blob: data:");
    expect(policy).toContain("script-src https://code.example.test/code-lab/runner/ https://code.example.test/assets/vendor/ https://code.example.test/pyodide/ https://code.example.test/typescript/");
    expect(policy).not.toContain("connect-src 'self'");
    expect(policy).not.toContain("*");
    expect(policy).not.toContain("https://api.");
  });

  it("uses the request host and ignores forwarded host overrides", () => {
    expect(codeLabRequestOrigin("http://localhost:3000/code-lab/runner", new Headers({
      host: "127.0.0.1:3000",
      "x-forwarded-host": "attacker.example",
    })))
      .toBe("http://127.0.0.1:3000");
    expect(codeLabRequestOrigin("https://code.example.test/code-lab/runner", new Headers({
      "x-forwarded-host": "attacker.example",
    }))).toBe("https://code.example.test");
    expect(codeLabRequestOrigin("https://code.example.test/code-lab/runner", new Headers({ host: "bad host" })))
      .toBe("https://code.example.test");
  });

  it("extracts available Python traceback line numbers", () => {
    expect(pythonTracebackLine('  File "<exec>", line 7, in <module>')).toBe(7);
    expect(pythonTracebackLine("PythonError: runtime failure")).toBeUndefined();
  });
});
