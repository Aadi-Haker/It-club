export const CODE_LAB_RUNNER_PROTOCOL_VERSION = 1;
export const PYODIDE_RUNTIME_VERSION = "0.29.3";
export const MONACO_EDITOR_VERSION = "0.58.0";
export const TYPESCRIPT_RUNTIME_VERSION = "5.9.3";
export const SQLJS_RUNTIME_VERSION = "1.17.0";
export const PHP_WASM_RUNTIME_VERSION = "0.2.0";
export const WEBR_RUNTIME_VERSION = "0.6.1";
export const RUBY_WASM_RUNTIME_VERSION = "2.11.1";
export const CODE_PLAYPAD_RUNTIME_VERSION = "0.23.2";
export const GO_TOOLCHAIN_VERSION = "0.2.0";
export const SWIFT_WASM_RUNTIME_VERSION = "0.1.0";
export const KOTLIN_WASM_RUNTIME_VERSION = "0.4.1";
export const SCALA_WASM_RUNTIME_VERSION = "0.1.2";
export const DART_WASM_RUNTIME_VERSION = "0.7.0";
export const CODE_LAB_LIMITS = Object.freeze({
  sourceBytes: 100_000,
  inputBytes: 32_000,
  outputCharacters: 100_000,
  runTimeMs: 20_000,
  runCooldownMs: 1_000,
});

export function codeLabRunTimeLimit(languageId: string): number {
  if (["swift", "kotlin", "scala", "dart"].includes(languageId)) return 180_000;
  if (["c", "cpp", "csharp", "go", "rust"].includes(languageId)) return 120_000;
  return CODE_LAB_LIMITS.runTimeMs;
}

export function executionClockNow(): number {
  return performance.now();
}

export function createRunRequestId(counter: number): string {
  return `${Date.now().toString(36)}-${counter.toString(36)}`;
}

export function codeLabRequestOrigin(url: string, headers: Headers): string {
  const fallback = new URL(url);
  const host = headers.get("host")?.trim();
  const forwardedProtocol = headers.get("x-forwarded-proto")?.split(",", 1)[0].trim();
  const protocol = forwardedProtocol || fallback.protocol.slice(0, -1);
  if (!host || !/^[A-Za-z0-9.\[\]:-]+$/.test(host) || (protocol !== "http" && protocol !== "https")) {
    return fallback.origin;
  }

  try {
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    return fallback.origin;
  }
}

export function createRunnerContentSecurityPolicy(origin: string): string {
  const runnerOrigin = new URL(origin).origin;
  return [
    "default-src 'none'",
    `script-src ${runnerOrigin}/code-lab/runner/ ${runnerOrigin}/assets/vendor/ ${runnerOrigin}/pyodide/ ${runnerOrigin}/typescript/ ${runnerOrigin}/code-lab/java-wasm/ blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'`,
    `connect-src ${runnerOrigin}/code-lab/runner/workers/ ${runnerOrigin}/assets/vendor/ ${runnerOrigin}/pyodide/ ${runnerOrigin}/code-lab/java-wasm/ https://cdn.jsdelivr.net/npm/@code-playpad/`,
    "worker-src 'self' blob: data:",
    "style-src 'none'",
    "img-src 'none'",
    "font-src 'none'",
    "media-src 'none'",
    `frame-src ${runnerOrigin} about: blob: data:`,
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

export type CodeLabRuntimeId =
  | "python" | "javascript" | "typescript" | "java" | "sql" | "php" | "r" | "ruby"
  | "c" | "cpp" | "csharp" | "swift" | "kotlin" | "go" | "rust" | "scala" | "dart";
export type CodeLabOutputStream = "stdout" | "stderr";
export type CodeLabErrorCategory = "syntax" | "transpile" | "runtime" | "runtime-load" | "protocol" | "input";

export interface CodeLabRunRequest {
  kind: "run";
  requestId: string;
  languageId: CodeLabRuntimeId;
  code: string;
  stdin: string;
}

export interface CodeLabRunnerEvent {
  kind: string;
  requestId?: string;
  [key: string]: unknown;
}

export class CodeLabProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodeLabProtocolError";
  }
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function validateCodeLabRunRequest(value: unknown): CodeLabRunRequest {
  if (!value || typeof value !== "object") {
    throw new CodeLabProtocolError("The run request must be an object.");
  }

  const candidate = value as Record<string, unknown>;
  if (candidate.kind !== "run" || typeof candidate.requestId !== "string" || !candidate.requestId.trim() || candidate.requestId.length > 128) {
    throw new CodeLabProtocolError("The run request is missing a valid request ID.");
  }
  if (
    typeof candidate.languageId !== "string" ||
    ![
      "python", "javascript", "typescript", "java", "sql", "php", "r", "ruby",
      "c", "cpp", "csharp", "swift", "kotlin", "go", "rust", "scala", "dart",
    ].includes(candidate.languageId)
  ) {
    throw new CodeLabProtocolError("This language has no local execution runtime.");
  }
  if (typeof candidate.code !== "string" || typeof candidate.stdin !== "string") {
    throw new CodeLabProtocolError("Source code and input must be text.");
  }
  if (utf8ByteLength(candidate.code) > CODE_LAB_LIMITS.sourceBytes) {
    throw new CodeLabProtocolError(`Source code exceeds the ${CODE_LAB_LIMITS.sourceBytes.toLocaleString()} byte limit.`);
  }
  if (utf8ByteLength(candidate.stdin) > CODE_LAB_LIMITS.inputBytes) {
    throw new CodeLabProtocolError(`Program input exceeds the ${CODE_LAB_LIMITS.inputBytes.toLocaleString()} byte limit.`);
  }

  return {
    kind: "run",
    requestId: candidate.requestId,
    languageId: candidate.languageId as CodeLabRuntimeId,
    code: candidate.code,
    stdin: candidate.stdin,
  };
}

export function createStdinLines(input: string): string[] {
  if (input.length === 0) return [];

  const lines = input.split(/\r\n|\n|\r/);
  if (/(?:\r\n|\r|\n)$/.test(input)) lines.pop();
  return lines;
}

export function appendBoundedOutput(
  currentLength: number,
  value: string,
  maximum: number = CODE_LAB_LIMITS.outputCharacters,
): { text: string; nextLength: number; truncated: boolean } {
  const remaining = Math.max(0, maximum - currentLength);
  const text = value.slice(0, remaining);
  return { text, nextLength: currentLength + text.length, truncated: text.length < value.length };
}

export function isCodeLabRunnerEvent(value: unknown, requestId?: string): value is CodeLabRunnerEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  if (typeof event.kind !== "string") return false;
  if (requestId !== undefined && event.requestId !== requestId) return false;

  switch (event.kind) {
    case "ready":
      return event.protocolVersion === CODE_LAB_RUNNER_PROTOCOL_VERSION;
    case "started":
    case "runtime-loading":
    case "completed":
    case "cancelled":
    case "timeout":
    case "output-limit":
      return typeof event.requestId === "string";
    case "output":
      return typeof event.requestId === "string" && (event.stream === "stdout" || event.stream === "stderr") && typeof event.text === "string";
    case "error":
      return typeof event.requestId === "string" && typeof event.message === "string" &&
        (event.category === "syntax" || event.category === "transpile" || event.category === "runtime" || event.category === "runtime-load" || event.category === "protocol" || event.category === "input");
    default:
      return false;
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type RunCadenceResult = { allowed: true } | { allowed: false; retryAfterMs: number };

export function claimCodeLabRun(
  storage: StorageLike,
  now = Date.now(),
  key = "itclub-code-lab-run-cooldown-v1",
): RunCadenceResult {
  try {
    const previous = Number(storage.getItem(key));
    const elapsed = now - previous;
    if (Number.isFinite(previous) && previous > 0 && elapsed >= 0 && elapsed < CODE_LAB_LIMITS.runCooldownMs) {
      return { allowed: false, retryAfterMs: CODE_LAB_LIMITS.runCooldownMs - elapsed };
    }
    storage.setItem(key, String(now));
  } catch {
    // This is an accidental-repeat guard, not a security boundary; storage can be unavailable in private modes.
  }
  return { allowed: true };
}

export class RunGeneration {
  private generation = 0;

  start(): number {
    this.generation += 1;
    return this.generation;
  }

  cancel(): void {
    this.generation += 1;
  }

  isCurrent(generation: number): boolean {
    return generation === this.generation;
  }
}

export function pythonTracebackLine(message: string): number | undefined {
  const match = message.match(/File ["'][^"']*["'], line (\d+)/);
  return match ? Number(match[1]) : undefined;
}
