import sys
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PROJECT_ROOT))

from serve import ITClubRequestHandler, build_argument_parser


class TestStaticSiteRouting:
    def test_default_site_directory_is_independent_of_working_directory(self, tmp_path, monkeypatch):
        monkeypatch.chdir(tmp_path)
        assert Path(build_argument_parser().parse_args([]).directory) == PROJECT_ROOT
        status, content_type, body = self.get("/favicon.ico")
        assert status == 200
        assert content_type == "image/png"
        assert body == (PROJECT_ROOT / "assets" / "logo.png").read_bytes()

    @classmethod
    def setup_class(cls):
        site_directory = build_argument_parser().parse_args([]).directory
        handler = partial(ITClubRequestHandler, directory=site_directory)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def teardown_class(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def get(self, path):
        try:
            with urlopen(f"{self.base_url}{path}") as response:
                return response.status, response.headers.get_content_type(), response.read()
        except HTTPError as error:
            return error.code, error.headers.get_content_type(), error.read()

    def test_root_routes_serve_home_and_unknown_pages_return_custom_404(self):
        expected = (PROJECT_ROOT / "index.html").read_bytes()
        assert b'<base href="/" />' not in expected

        for path in ("/", "/index.html"):
            status, content_type, body = self.get(path)
            assert status == 200
            assert content_type == "text/html"
            assert body == expected

        for path in ("/nested/section", "/nested/section/"):
            status, content_type, body = self.get(path)
            assert status == 404
            assert content_type == "text/html"
            assert b"404 \xc2\xb7 PAGE NOT FOUND" in body
            assert body != expected

    def test_existing_pages_assets_and_admin_entry_are_preserved(self):
        status, _, page = self.get("/events.html")
        assert status == 200
        assert page != (PROJECT_ROOT / "index.html").read_bytes()
        assert b"Events" in page

        status, content_type, logo = self.get("/assets/logo.png")
        assert status == 200
        assert content_type == "image/png"
        assert logo

        status, _, admin = self.get("/admin/")
        assert status == 200
        assert b"Admin Console" in admin
        assert b"Super Admin ID or Admin ID" in admin
        assert b'name="username"' in admin
        assert b'value="001"' not in admin
        assert b'name="password"' in admin
        assert b'type="password"' in admin
        assert b'id="loginError"' in admin

        status, _, account_access = self.get("/admin/access.html")
        assert status == 200 and b"Users moved into the Control Center" in account_access
        assert b'href="index.html#users"' in account_access

        status, _, member_workspace = self.get("/admin/member.html")
        assert status == 200 and b"Workspace moved into the Control Center" in member_workspace
        assert b"location.replace('index.html')" in member_workspace
        assert self.get("/admin/rbac.js")[0] == 200
        assert self.get("/admin/access.js")[0] == 200
        assert self.get("/admin/member.js")[0] == 200

    def test_results_is_a_dedicated_page_not_the_home_fallback(self):
        status, content_type, page = self.get("/results.html")

        assert status == 200
        assert content_type == "text/html"
        assert page != (PROJECT_ROOT / "index.html").read_bytes()
        assert b"<title>Results" in page
        assert b'id="selectionCheckForm"' in page
        assert b'name="reference"' in page
        assert b'name="name"' not in page
        assert b"contact the IT Club team" in page
        assert b'id="selectionResultCard"' in page
        assert b'assets/logo.png' in page
        assert b'name="class_name"' not in page
        assert b'name="section"' not in page
        assert b"Search Result" in page
        assert b"Verified results" in page
        assert b"No verified results yet" in page

    def test_privacy_notice_is_served_as_an_approval_draft(self):
        status, content_type, page = self.get("/privacy.html")

        assert status == 200
        assert content_type == "text/html"
        assert b"DRAFT" in page
        assert b"[[APPROVED_RETENTION_PERIOD_AND_START_DATE]]" in page
        assert b"[[PRIVACY_CONTACT_AND_CHANNEL]]" in page

    def test_sitemap_includes_the_privacy_notice(self):
        status, content_type, sitemap = self.get("/sitemap.xml")

        assert status == 200
        assert content_type == "application/xml"
        assert b"/privacy.html" in sitemap

    def test_retired_public_page_is_absent_and_no_public_page_links_to_it(self):
        assert not (PROJECT_ROOT / "donations.html").exists()
        for page in PROJECT_ROOT.glob("*.html"):
            assert b"donations.html" not in page.read_bytes()

    def test_terminal_page_is_removed_and_not_served(self):
        assert not (PROJECT_ROOT / "terminal.html").exists()
        assert self.get("/terminal.html")[0] == 404

    def test_browser_terminal_simulation_script_is_served(self):
        status, content_type, script = self.get("/ghost-terminal.js")
        assert status == 200
        assert content_type == "text/javascript"
        assert b"requestAnimationFrame" in script
        assert b"requestFullscreen" in script

    def test_missing_asset_is_not_misserved_as_html(self):
        status, _, _ = self.get("/missing-styles.css")
        assert status == 404

    def test_custom_error_pages_are_allowlisted_and_copied_into_the_api_image(self):
        for page, marker in (("404.html", b"PAGE NOT FOUND"), ("500.html", b"SERVICE UNAVAILABLE")):
            status, content_type, body = self.get(f"/{page}")
            assert status == 200
            assert content_type == "text/html"
            assert marker in body

        dockerfile = (PROJECT_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
        assert "404.html 500.html" in dockerfile

    def test_internal_server_error_uses_the_custom_500_page(self):
        class ErrorHandler(ITClubRequestHandler):
            def do_GET(self):
                self.send_error(500)

        handler = partial(ErrorHandler, directory=build_argument_parser().parse_args([]).directory)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            try:
                with urlopen(f"http://127.0.0.1:{server.server_port}/") as response:
                    status, headers, body = response.status, response.headers, response.read()
            except HTTPError as error:
                status, headers, body = error.code, error.headers, error.read()
            assert status == 500
            assert headers.get_content_type() == "text/html"
            assert "default-src" in headers.get("Content-Security-Policy", "")
            assert b"SERVICE UNAVAILABLE" in body
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_shared_footer_assets_are_served_for_public_site_pages(self):
        for path, content_type in (("/footer.js", "text/javascript"), ("/footer.css", "text/css")):
            status, received_type, body = self.get(path)
            assert status == 200
            assert received_type == content_type
            assert body

        status, _, shared_script = self.get("/script.js")
        assert status == 200
        assert b"footer.js" in shared_script

        for page in ("index.html", "community.html", "events.html", "join.html", "programs.html", "results.html", "team.html"):
            status, _, body = self.get(f"/{page}")
            assert status == 200
            assert b"script.js" in body
        assert self.get("/projects.html")[0] == 404
        sitemap_status, _, sitemap = self.get("/sitemap.xml")
        assert sitemap_status == 200
        assert b"/projects.html" not in sitemap

    def test_legacy_code_lab_terminal_and_monaco_assets_are_local_and_scoped(self):
        for path, marker in (
            ("/code-lab-worker.js", b"runPython"),
            ("/code-lab-legacy.js", b"switchCodeLabTab"),
            ("/assets/vendor/xterm/xterm.mjs", b"Terminal"),
            ("/assets/vendor/xterm/xterm.css", b".xterm"),
            ("/assets/vendor/monaco/vs/loader.js", b"require"),
            ("/assets/vendor/pyodide/pyodide.js", b"loadPyodide"),
            ("/assets/vendor/sqljs/sql-wasm.js", b"initSqlJs"),
            ("/assets/vendor/typescript/5.9.3/typescript.js", b"transpileModule"),
            ("/assets/vendor/webr/0.6.1/dist/webr.js", b"Console"),
            ("/assets/vendor/ruby/wasm-wasi/2.11.1/dist/esm/vm.js", b"RubyVM"),
            ("/assets/vendor/browser-wasi-shim/0.4.2/dist/index.js", b"WASI"),
            ("/assets/vendor/php-cli-wasm/0.2.0/PhpCliWeb.mjs", b"provideInput"),
            ("/assets/vendor/java-wasm/0.1.0/worker-java.js", b"initialized"),
            ("/assets/vendor/licenses.txt", b"IT Club Code Lab browser runtime notices"),
        ):
            status, _, body = self.get(path)
            assert status == 200, path
            assert marker in body

        assert self.get("/assets/vendor/monaco/vs/loader.js.map")[0] == 404
        assert self.get("/assets/vendor/typescript/5.9.3/typescript.js.map")[0] == 404
        clang_bundle = PROJECT_ROOT / "frontend" / "node_modules" / "@yowasp" / "clang" / "gen" / "bundle.js"
        clang_status, _, clang_body = self.get("/assets/vendor/yowasp-clang/21.1.4-3/gen/bundle.js")
        if clang_bundle.is_file():
            assert clang_status == 200
            assert b"runClang" in clang_body
            for asset in ("llvm.core.wasm", "llvm.core2.wasm", "llvm.core3.wasm", "llvm.core4.wasm", "llvm-resources.tar"):
                with urlopen(Request(f"{self.base_url}/assets/vendor/yowasp-clang/21.1.4-3/gen/{asset}", method="HEAD")) as response:
                    assert response.status == 200, asset
                    assert int(response.headers.get("Content-Length", 0)) > 0, asset
                    if asset.endswith(".wasm"):
                        assert (response.headers.get("Content-Type") or "").split(";", 1)[0] == "application/wasm", asset
        else:
            assert clang_status == 404
        assert self.get("/assets/vendor/sqljs/sql-wasm.wasm")[2].startswith(b"\x00asm")
        assert self.get("/assets/vendor/webr/0.6.1/dist/R.wasm")[2].startswith(b"\x00asm")
        assert self.get("/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/dist/ruby+stdlib.wasm")[2].startswith(b"\x00asm")
        wasm_status, wasm_content_type, wasm_body = self.get("/assets/vendor/java-wasm/0.1.0/teavm/compiler.wasm")
        assert wasm_status == 200
        assert wasm_content_type.split(";", 1)[0] == "application/wasm"
        assert wasm_body.startswith(b"\x00asm")
        assert self.get("/assets/vendor/java-wasm/0.1.0/teavm/compile-classlib-teavm.bin")[0] == 200
        assert self.get("/assets/vendor/licenses/webr-0.6.1.txt")[2].startswith(b"# Software Licensing")
        assert self.get("/assets/vendor/webr/0.6.1/dist/webr-worker.js.map")[0] == 404
        with urlopen(f"{self.base_url}/code-lab-worker.js") as response:
            worker_policy = response.headers.get("Content-Security-Policy", "")
            assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"
            assert response.headers.get("Cross-Origin-Embedder-Policy") == "require-corp"
            assert "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'" in worker_policy
            assert f"{self.base_url}/assets/vendor/pyodide/" in worker_policy
            assert f"{self.base_url}/assets/vendor/sqljs/" in worker_policy
            assert f"{self.base_url}/assets/vendor/php-cli-wasm/0.2.0/" in worker_policy
            assert f"{self.base_url}/assets/vendor/webr/0.6.1/" in worker_policy
            assert f"{self.base_url}/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/" in worker_policy
            assert f"{self.base_url}/assets/vendor/yowasp-clang/21.1.4-3/" in worker_policy
            assert "/api/" not in worker_policy
        with urlopen(f"{self.base_url}/assets/vendor/webr/0.6.1/dist/webr-worker.js") as response:
            worker_policy = response.headers.get("Content-Security-Policy", "")
            assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"
            assert "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'" in worker_policy
            assert f"{self.base_url}/assets/vendor/webr/0.6.1/" in worker_policy
        with urlopen(f"{self.base_url}/assets/vendor/java-wasm/0.1.0/worker-java.js") as response:
            worker_policy = response.headers.get("Content-Security-Policy", "")
            assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"
            assert response.headers.get("Cross-Origin-Embedder-Policy") == "require-corp"
            assert "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'" in worker_policy
            assert f"{self.base_url}/assets/vendor/java-wasm/0.1.0/" in worker_policy
        with urlopen(f"{self.base_url}/programs.html") as response:
            policy = response.headers.get("Content-Security-Policy", "")
            assert f"{self.base_url}/assets/vendor/php-cli-wasm/0.2.0/" not in policy
        for path in ("/code-runner.js", "/assets/vendor/pyodide/pyodide.js", "/assets/vendor/sqljs/sql-wasm.wasm"):
            with urlopen(f"{self.base_url}{path}") as response:
                assert response.headers.get("Cross-Origin-Resource-Policy") == "cross-origin"
        with urlopen(f"{self.base_url}/assets/vendor/typescript/5.9.3/typescript.js") as response:
            assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"
        with urlopen(f"{self.base_url}/assets/vendor/java-wasm/0.1.0/teavm/compiler.wasm") as response:
            assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"
        if clang_bundle.is_file():
            with urlopen(f"{self.base_url}/assets/vendor/yowasp-clang/21.1.4-3/gen/bundle.js") as response:
                assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"
        for path in ("/programs.html", "/code-runner.html"):
            with urlopen(f"{self.base_url}{path}") as response:
                assert response.headers.get("Cross-Origin-Embedder-Policy") == "require-corp"
                assert response.headers.get("Cross-Origin-Opener-Policy") == ("same-origin" if path == "/programs.html" else None)
        with urlopen(f"{self.base_url}/programs.html") as response:
            policy = response.headers.get("Content-Security-Policy", "")
            assert f"{self.base_url}/assets/vendor/yowasp-clang/21.1.4-3/" in policy
            assert "style-src-attr 'unsafe-inline'" in policy
            style_element_policy = policy.split("style-src-elem ", 1)[1].split(";", 1)[0]
            assert "blob:" in style_element_policy and "'unsafe-inline'" in style_element_policy
            assert "font-src 'self' https://fonts.gstatic.com data:" in policy
        with urlopen(f"{self.base_url}/") as response:
            assert response.headers.get("Cross-Origin-Opener-Policy") is None
            assert response.headers.get("Cross-Origin-Embedder-Policy") is None

    def test_public_submission_forms_include_the_server_checked_honeypot(self):
        for page in ("index.html", "events.html", "join.html"):
            body = (PROJECT_ROOT / page).read_bytes()
            assert b'name="itclub_form_check"' in body
            assert b'name="website"' not in body
            assert b'form-honeypot' in body

    def test_favicon_uses_the_existing_site_logo(self):
        status, content_type, body = self.get("/favicon.ico")
        assert status == 200
        assert content_type == "image/png"
        assert body == (PROJECT_ROOT / "assets" / "logo.png").read_bytes()

    def test_api_paths_are_not_rewritten_to_the_homepage(self):
        for path in ("/api/health", "/api/auth/me"):
            status, _, body = self.get(path)
            assert status == 404
            assert body != (PROJECT_ROOT / "index.html").read_bytes()

    def test_repository_files_are_not_exposed_by_the_static_server(self):
        for path in ("/README.md", "/backend/app/main.py", "/test_itclub.db", "/.env"):
            assert self.get(path)[0] == 404

    def test_public_directory_symlink_cannot_escape_site_root(self, tmp_path):
        site_root = tmp_path / "site"
        assets = site_root / "assets"
        assets.mkdir(parents=True)
        private_file = tmp_path / "private.txt"
        private_file.write_text("private test content", encoding="utf-8")
        try:
            (assets / "leaked.txt").symlink_to(private_file)
        except OSError as error:
            pytest.skip(f"Symlink creation is unavailable: {error}")

        handler = partial(ITClubRequestHandler, directory=str(site_root))
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            try:
                with urlopen(f"http://127.0.0.1:{server.server_port}/assets/leaked.txt") as response:
                    status = response.status
            except HTTPError as error:
                status = error.code
            assert status == 404
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)