import { isIP } from "node:net";

const maxRunPayloadBytes = 140_192;
const maxApiResponseBytes = 256_000;

type ApiOptions = {
  body?: string;
  method: "GET" | "POST";
};

function jsonError(status: number, error: string, message: string) {
  return Response.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBoundedStream(
  stream: ReadableStream<Uint8Array> | null,
  maximumBytes: number,
): Promise<Uint8Array | null> {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function forwardCodeLabExecutionRequest(
  request: Request,
  apiPath: string,
  options: ApiOptions,
): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return jsonError(403, "origin_not_allowed", "The Code Lab API accepts same-origin requests only.");
  }

  const configuredBase = process.env.CODE_LAB_EXECUTION_API_URL?.trim();
  if (!configuredBase) {
    return jsonError(
      503,
      "execution_api_not_configured",
      "The Flask sandbox service is not configured. Set CODE_LAB_EXECUTION_API_URL for the Next.js server.",
    );
  }

  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(apiPath, configuredBase.endsWith("/") ? configuredBase : `${configuredBase}/`);
    if (!new Set(["http:", "https:"]).has(upstreamUrl.protocol) || upstreamUrl.username || upstreamUrl.password) {
      throw new Error("Unsupported API URL.");
    }
  } catch {
    return jsonError(503, "execution_api_misconfigured", "The Flask sandbox service URL is invalid.");
  }

  const headers = new Headers({ Accept: "application/json" });
  const apiKey = process.env.CODE_LAB_EXECUTION_API_KEY?.trim();
  if (apiKey) headers.set("X-API-Key", apiKey);
  const proxyAddress = request.headers.get("x-real-ip")?.trim()
    || request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim();
  if (proxyAddress && isIP(proxyAddress)) headers.set("X-CodeLab-Client-IP", proxyAddress);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  try {
    const upstream = await fetch(upstreamUrl, {
      method: options.method,
      headers,
      ...(options.body !== undefined ? { body: options.body } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const raw = await readBoundedStream(upstream.body, maxApiResponseBytes);
    if (!raw) {
      return jsonError(502, "execution_api_response_too_large", "The sandbox service returned an oversized response.");
    }
    let responseBody: string;
    try {
      responseBody = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      return jsonError(502, "execution_api_invalid_response", "The sandbox service returned an invalid response.");
    }
    const responseHeaders = new Headers({
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
    });
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter && /^\d{1,5}$/.test(retryAfter)) responseHeaders.set("Retry-After", retryAfter);
    return new Response(responseBody, { status: upstream.status, headers: responseHeaders });
  } catch {
    return jsonError(503, "execution_api_unavailable", "The Flask sandbox service could not be reached. Try again shortly.");
  }
}

export async function forwardCodeLabRunRequest(request: Request): Promise<Response> {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return jsonError(415, "content_type_must_be_application_json", "Send a JSON run request.");
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxRunPayloadBytes) {
    return jsonError(413, "request_too_large", "The Code Lab run request exceeds the 140 KB limit.");
  }
  try {
    const bytes = await readBoundedStream(request.body, maxRunPayloadBytes);
    if (!bytes) {
      return jsonError(413, "request_too_large", "The Code Lab run request exceeds the 140 KB limit.");
    }
    let body: string;
    try {
      body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return jsonError(400, "invalid_request_body", "The Code Lab run request must be valid UTF-8 JSON.");
    }
    return await forwardCodeLabExecutionRequest(request, "/api/run", { method: "POST", body });
  } catch {
    return jsonError(400, "invalid_request_body", "The Code Lab run request could not be read.");
  }
}

