import argparse
import io
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlsplit
from xml.sax.saxutils import escape

from backend.app.security_headers import api_content_security_policy, code_lab_worker_content_security_policy, legacy_content_security_policy, websocket_sources_for_origin


STATIC_ASSET_SUFFIXES = {
    ".avif",
    ".bin",
    ".cjs",
    ".css",
    ".csv",
    ".eot",
    ".gif",
    ".ico",
    ".jpeg",
    ".jpg",
    ".js",
    ".json",
    ".mjs",
    ".mp3",
    ".mp4",
    ".otf",
    ".pdf",
    ".png",
    ".svg",
    ".tar",
    ".ttf",
    ".txt",
    ".wasm",
    ".webm",
    ".webmanifest",
    ".webp",
    ".woff",
    ".woff2",
    ".xml",
}
PUBLIC_SITE_FILES = {
    "404.html", "500.html", "code-lab-legacy.js", "community.html", "code-runner.html", "code-runner.js", "events.html", "gallery.css", "gallery.html", "gallery.js",
    "footer.css", "footer.js", "index.html", "join.html", "privacy.html", "programs.html", "results.html", "script.js", "site-content.js", "sitemap.xml",
    "styles.css", "team.html",
}
PUBLIC_SITE_FILES.add("code-lab-worker.js")
PUBLIC_SITE_FILES.add("ghost-terminal.js")
PUBLIC_SITE_DIRECTORIES = {"admin", "assets"}
PRIVATE_SITE_ROOTS = {"backend", "docs", "frontend", "node_modules", "platform", ".git"}
PINNED_SINGLE_ASSET_FILES = {
    "/assets/vendor/xterm/xterm.mjs": (
        "assets/vendor/xterm/xterm.mjs",
        "frontend/node_modules/@xterm/xterm/lib/xterm.mjs",
    ),
    "/assets/vendor/xterm/xterm.css": (
        "assets/vendor/xterm/xterm.css",
        "frontend/node_modules/@xterm/xterm/css/xterm.css",
    ),
    "/assets/vendor/typescript/5.9.3/typescript.js": (
        "assets/vendor/typescript/5.9.3/typescript.js",
        "frontend/node_modules/typescript/lib/typescript.js",
    ),
    "/assets/vendor/licenses/typescript-5.9.3.txt": (
        "assets/vendor/licenses/typescript-5.9.3.txt",
        "frontend/node_modules/typescript/LICENSE.txt",
    ),
    "/assets/vendor/licenses/php-cli-wasm-0.2.0-apache.txt": (
        "assets/vendor/licenses/php-cli-wasm-0.2.0-apache.txt",
        "frontend/node_modules/php-cli-wasm/LICENSE",
    ),
    "/assets/vendor/licenses/php-cli-wasm-0.2.0-gpl.txt": (
        "assets/vendor/licenses/php-cli-wasm-0.2.0-gpl.txt",
        "frontend/node_modules/php-cli-wasm/LICENSE-GPL",
    ),
    "/assets/vendor/licenses/php-cli-wasm-0.2.0-notice.txt": (
        "assets/vendor/licenses/php-cli-wasm-0.2.0-notice.txt",
        "frontend/node_modules/php-cli-wasm/NOTICE",
    ),
    "/assets/vendor/licenses/webr-0.6.1.txt": (
        "assets/vendor/licenses/webr-0.6.1.txt",
        "frontend/node_modules/webr/LICENSE.md",
    ),
    "/assets/vendor/licenses/ruby-3.4-wasm-wasi.txt": (
        "assets/vendor/licenses/ruby-3.4-wasm-wasi.txt",
        "frontend/node_modules/@ruby/3.4-wasm-wasi/dist/LICENSE",
    ),
}
MONACO_ASSET_PREFIX = "/assets/vendor/monaco/vs/"
PYODIDE_ASSET_PREFIX = "/assets/vendor/pyodide/"
SQLJS_ASSET_PREFIX = "/assets/vendor/sqljs/"
WEBR_ASSET_PREFIX = "/assets/vendor/webr/0.6.1/"
RUBY_ASSET_PREFIX = "/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/"
RUBY_WASI_ASSET_PREFIX = "/assets/vendor/ruby/wasm-wasi/2.11.1/"
WASI_SHIM_ASSET_PREFIX = "/assets/vendor/browser-wasi-shim/0.4.2/"
PHP_CLI_WASM_ASSET_PREFIX = "/assets/vendor/php-cli-wasm/0.2.0/"
JAVA_WASM_ASSET_PREFIX = "/assets/vendor/java-wasm/0.1.0/"
CLANG_WASM_ASSET_PREFIX = "/assets/vendor/yowasp-clang/21.1.4-3/"
CODE_LAB_VENDOR_PREFIXES = (
    MONACO_ASSET_PREFIX,
    PYODIDE_ASSET_PREFIX,
    SQLJS_ASSET_PREFIX,
    WEBR_ASSET_PREFIX,
    RUBY_ASSET_PREFIX,
    RUBY_WASI_ASSET_PREFIX,
    WASI_SHIM_ASSET_PREFIX,
    PHP_CLI_WASM_ASSET_PREFIX,
    JAVA_WASM_ASSET_PREFIX,
    CLANG_WASM_ASSET_PREFIX,
)
CODE_LAB_VENDOR_SUFFIXES = {".bin", ".css", ".data", ".gif", ".js", ".json", ".mjs", ".png", ".svg", ".tar", ".ttf", ".wasm", ".webp", ".woff", ".woff2", ".zip"}
SITEMAP_PATHS = ("/", "/events.html", "/programs.html", "/team.html", "/results.html", "/community.html", "/join.html", "/gallery.html", "/privacy.html")


def build_sitemap(base_url):
    configured = os.getenv("PUBLIC_SITE_URL", "").strip()
    if configured:
        parsed = urlsplit(configured)
        if parsed.scheme in {"http", "https"} and parsed.netloc and not parsed.username and not parsed.password and parsed.path in {"", "/"} and not parsed.query and not parsed.fragment:
            base_url = f"{parsed.scheme}://{parsed.netloc}"
    base_url = base_url.rstrip("/")
    entries = "".join(f"  <url><loc>{escape(base_url + path)}</loc></url>\n" for path in SITEMAP_PATHS)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{entries}</urlset>\n'.encode("utf-8")


class ITClubRequestHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
    }

    def translate_path(self, path):
        request_path = urlsplit(path).path
        if request_path in PINNED_SINGLE_ASSET_FILES:
            site_root = Path(self.directory).resolve()
            for candidate in PINNED_SINGLE_ASSET_FILES[request_path]:
                resolved = (site_root / candidate).resolve()
                if resolved.is_relative_to(site_root) and resolved.is_file():
                    return str(resolved)
            return str(site_root / "__missing_pinned_asset__")
        vendor_prefix = next((prefix for prefix in CODE_LAB_VENDOR_PREFIXES if request_path.startswith(prefix)), None)
        if vendor_prefix:
            site_root = Path(self.directory).resolve()
            relative = PurePosixPath(request_path[len(vendor_prefix):])
            if not relative.parts or any(part in {"", ".", ".."} or part.startswith(".") for part in relative.parts):
                return str(site_root / "__missing_code_lab_asset__")
            if relative.suffix.lower() not in CODE_LAB_VENDOR_SUFFIXES or relative.suffix.lower() == ".map":
                return str(site_root / "__missing_code_lab_asset__")
            roots = {
                MONACO_ASSET_PREFIX: ("assets/vendor/monaco/vs", "frontend/node_modules/monaco-editor/min/vs"),
                PYODIDE_ASSET_PREFIX: ("assets/vendor/pyodide", "frontend/node_modules/pyodide"),
                SQLJS_ASSET_PREFIX: ("assets/vendor/sqljs", "frontend/node_modules/sql.js/dist"),
                WEBR_ASSET_PREFIX: ("assets/vendor/webr/0.6.1", "frontend/node_modules/webr"),
                RUBY_ASSET_PREFIX: ("assets/vendor/ruby/3.4-wasm-wasi/2.11.1", "frontend/node_modules/@ruby/3.4-wasm-wasi"),
                RUBY_WASI_ASSET_PREFIX: ("assets/vendor/ruby/wasm-wasi/2.11.1", "frontend/node_modules/@ruby/wasm-wasi"),
                WASI_SHIM_ASSET_PREFIX: ("assets/vendor/browser-wasi-shim/0.4.2", "frontend/node_modules/@bjorn3/browser_wasi_shim"),
                PHP_CLI_WASM_ASSET_PREFIX: ("assets/vendor/php-cli-wasm/0.2.0", "frontend/node_modules/php-cli-wasm"),
                JAVA_WASM_ASSET_PREFIX: ("assets/vendor/java-wasm/0.1.0",),
                CLANG_WASM_ASSET_PREFIX: ("frontend/node_modules/@yowasp/clang",),
            }[vendor_prefix]
            for root in roots:
                resolved_root = (site_root / root).resolve()
                resolved = (resolved_root / Path(*relative.parts)).resolve()
                if resolved_root.is_relative_to(site_root) and resolved.is_relative_to(resolved_root) and resolved.is_file():
                    return str(resolved)
            return str(site_root / "__missing_code_lab_asset__")
        return super().translate_path(path)

    def _is_private_request(self, request_path):
        if request_path in PINNED_SINGLE_ASSET_FILES or request_path.startswith(CODE_LAB_VENDOR_PREFIXES):
            site_root = Path(self.directory).resolve()
            asset = Path(self.translate_path(request_path)).resolve()
            return not asset.is_relative_to(site_root) or not asset.is_file()
        decoded_path = unquote(request_path)
        if "\\" in decoded_path:
            return True
        relative = PurePosixPath(decoded_path.lstrip("/"))
        if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
            return True
        try:
            site_root = Path(self.directory).resolve()
            requested_path = Path(self.translate_path(decoded_path)).resolve()
            if not requested_path.is_relative_to(site_root):
                return True
        except (OSError, ValueError, RuntimeError):
            return True
        if request_path == "/favicon.ico":
            return False
        parts = relative.parts
        if not parts:
            return False
        if parts[0].startswith(".") or parts[0] in PRIVATE_SITE_ROOTS or parts[0] in {"api", "docs", "openapi.json", "redoc"}:
            return True
        if parts[0] in PUBLIC_SITE_DIRECTORIES:
            return relative.suffix.lower() == ".map" or any(part.startswith(".") for part in parts)
        if len(parts) == 1 and parts[0] in PUBLIC_SITE_FILES:
            return False
        return bool(relative.suffix)

    def send_error(self, code, message=None, explain=None):
        error_page = {404: "404.html", 500: "500.html"}.get(code)
        page_path = Path(self.directory) / error_page if error_page else None
        if page_path is None or not page_path.is_file():
            return super().send_error(code, message, explain)

        body = page_path.read_bytes()
        original_path = self.path
        self.path = f"/{error_page}"
        try:
            self.send_response(code)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
        finally:
            self.path = original_path
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_head(self):
        request_path = urlsplit(self.path).path
        if request_path == "/sitemap.xml":
            host = self.headers.get("Host", "localhost:8080")
            body = build_sitemap(f"http://{host}")
            self.send_response(200)
            self.send_header("Content-Type", "application/xml; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "public, max-age=3600")
            self.end_headers()
            return io.BytesIO(body)
        requested_file = Path(self.translate_path(request_path))
        missing_document = not requested_file.exists()
        directory_without_index = requested_file.is_dir() and not (requested_file / "index.html").is_file()
        is_static_asset = Path(request_path).suffix.lower() in STATIC_ASSET_SUFFIXES
        is_api_request = request_path == "/api" or request_path.startswith("/api/")

        if self._is_private_request(request_path):
            self.send_error(404, "File not found")
            return None
        if request_path == "/favicon.ico" and not requested_file.is_file():
            self.path = "/assets/logo.png"
        elif (missing_document or directory_without_index) and not is_static_asset and not is_api_request:
            self.send_error(404, "File not found")
            return None

        return super().send_head()

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        request_path = urlsplit(self.path).path
        if request_path in {"/programs.html", "/code-runner.html", "/code-lab-worker.js", f"{JAVA_WASM_ASSET_PREFIX}worker-java.js"}:
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        if request_path == "/programs.html":
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        if request_path == "/code-runner.js" or request_path.startswith(("/assets/vendor/pyodide/", "/assets/vendor/sqljs/")):
            self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        elif request_path.startswith(("/assets/vendor/typescript/", WEBR_ASSET_PREFIX, RUBY_ASSET_PREFIX, RUBY_WASI_ASSET_PREFIX, WASI_SHIM_ASSET_PREFIX, PHP_CLI_WASM_ASSET_PREFIX, JAVA_WASM_ASSET_PREFIX, CLANG_WASM_ASSET_PREFIX)):
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        page_path = Path(self.translate_path(request_path))
        if page_path.is_dir() and (page_path / "index.html").is_file():
            page_path = page_path / "index.html"
            request_path = f"{request_path.rstrip('/')}/index.html" if request_path != "/" else "/index.html"
        if request_path in {"/code-lab-worker.js", f"{WEBR_ASSET_PREFIX}dist/webr-worker.js", f"{JAVA_WASM_ASSET_PREFIX}worker-java.js"}:
            origin = f"http://{self.headers.get('Host', '127.0.0.1')}"
            self.send_header("Content-Security-Policy", code_lab_worker_content_security_policy(origin))
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("X-Frame-Options", "DENY")
        elif page_path.is_file() and page_path.suffix.lower() == ".html":
            sandbox_runner = request_path == "/code-runner.html"
            monaco_editor = request_path == "/programs.html"
            websocket_sources = () if sandbox_runner else websocket_sources_for_origin(f"http://{self.headers.get('Host', '127.0.0.1')}", True)
            site_origin = f"http://{self.headers.get('Host', '127.0.0.1')}"
            self.send_header("Content-Security-Policy", legacy_content_security_policy(page_path.read_bytes(), sandbox_runner, websocket_sources, monaco_editor, site_origin=site_origin))
            self.send_header("X-Frame-Options", "SAMEORIGIN" if sandbox_runner else "DENY")
        else:
            self.send_header("Content-Security-Policy", api_content_security_policy())
            self.send_header("X-Frame-Options", "DENY")
        super().end_headers()


def build_argument_parser():
    parser = argparse.ArgumentParser(description="Serve the IT Club public site with explicit 404 responses.")
    parser.add_argument("--bind", default="127.0.0.1", help="interface to bind (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8080, help="port to serve on (default: 8080)")
    parser.add_argument(
        "--directory",
        default=str(Path(__file__).resolve().parent),
        help="site directory (default: directory containing serve.py)",
    )
    return parser


def main():
    args = build_argument_parser().parse_args()

    handler = partial(ITClubRequestHandler, directory=args.directory)
    server = ThreadingHTTPServer((args.bind, args.port), handler)
    print(f"Serving IT Club site at http://{args.bind}:{args.port}/ (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()