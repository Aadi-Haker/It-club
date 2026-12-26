import {
  codeLabRequestOrigin,
  createRunnerContentSecurityPolicy,
  PYODIDE_RUNTIME_VERSION,
  TYPESCRIPT_RUNTIME_VERSION,
} from "@/lib/code-lab-runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = codeLabRequestOrigin(request.url, request.headers);
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Code Lab isolated runner</title>
    <script defer src="/code-lab/runner/runner.js"></script>
  </head>
  <body>
    <main aria-label="Isolated Code Lab runner" data-pyodide-version="${PYODIDE_RUNTIME_VERSION}" data-typescript-version="${TYPESCRIPT_RUNTIME_VERSION}">
      <p id="runner-status" role="status">Waiting for a Code Lab run request.</p>
    </main>
  </body>
</html>`;

  return new Response(html, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": createRunnerContentSecurityPolicy(origin),
      "X-Frame-Options": "SAMEORIGIN",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}