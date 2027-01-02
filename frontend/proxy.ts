import { NextResponse, type NextRequest } from "next/server";
import { codeLabRequestOrigin, createRunnerContentSecurityPolicy } from "@/lib/code-lab-runtime";

function originFrom(value: string | undefined, fallback: string): string {
  try {
    return new URL(value ?? fallback).origin;
  } catch {
    return new URL(fallback).origin;
  }
}

export function proxy(request: NextRequest) {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const isDevelopment = process.env.NODE_ENV === "development";
  const isRunnerFrame = request.nextUrl.pathname === "/code-lab/runner";
  const isCodeLabPage = request.nextUrl.pathname === "/code-lab";
  const apiOrigin = originFrom(process.env.NEXT_PUBLIC_API_BASE_URL, request.url);
  const csp = isRunnerFrame ? createRunnerContentSecurityPolicy(codeLabRequestOrigin(request.url, request.headers)) : [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    ...(isCodeLabPage ? ["style-src-elem 'self' 'unsafe-inline'"] : []),
    ...(isCodeLabPage ? ["style-src-attr 'unsafe-inline'"] : []),
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    `connect-src 'self' ${apiOrigin}${isDevelopment ? " ws://localhost:* ws://127.0.0.1:*" : ""}`,
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDevelopment ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", isRunnerFrame ? "SAMEORIGIN" : "DENY");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:avif|css|gif|ico|jpe?g|js|map|png|svg|webp|woff2?)$).*)"],
};
