FROM node:22-alpine AS code-lab-assets

WORKDIR /vendor
COPY backend/assets/package.json backend/assets/package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund

FROM golang:1.27-alpine AS age-runtime
ENV CGO_ENABLED=0
RUN mkdir -p /out \
    && GOBIN=/out go install filippo.io/age/cmd/...@v1.4.0

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    SITE_ROOT=/app/site

RUN groupadd --system app \
    && useradd --system --gid app --home-dir /app --no-create-home app

COPY --from=age-runtime /out/age /usr/local/bin/age
RUN age --version

WORKDIR /app

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=app:app backend/app ./app
COPY --chown=app:app backend/alembic ./alembic
COPY --chown=app:app backend/alembic.ini ./alembic.ini
COPY --chown=app:app backend/scripts ./scripts
COPY --chown=app:app 404.html 500.html admin-preview-bridge.js index.html community.html code-runner.html events.html gallery.html join.html privacy.html programs.html results.html team.html footer.css footer.js gallery.css site-content.js /app/site/
COPY --chown=app:app code-runner.js code-lab-legacy.js code-lab-worker.js ghost-terminal.js gallery.js styles.css script.js /app/site/
COPY --chown=app:app admin /app/site/admin
COPY --chown=app:app assets /app/site/assets
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@xterm/xterm/lib/xterm.mjs /app/site/assets/vendor/xterm/xterm.mjs
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@xterm/xterm/css/xterm.css /app/site/assets/vendor/xterm/xterm.css
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/monaco-editor/min/vs /app/site/assets/vendor/monaco/vs
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/pyodide /app/site/assets/vendor/pyodide
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/sql.js/dist /app/site/assets/vendor/sqljs
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/typescript/lib/typescript.js /app/site/assets/vendor/typescript/5.9.3/typescript.js
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/webr /app/site/assets/vendor/webr/0.6.1
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@ruby/3.4-wasm-wasi /app/site/assets/vendor/ruby/3.4-wasm-wasi/2.11.1
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@ruby/wasm-wasi /app/site/assets/vendor/ruby/wasm-wasi/2.11.1
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@bjorn3/browser_wasi_shim /app/site/assets/vendor/browser-wasi-shim/0.4.2
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/php-cli-wasm /app/site/assets/vendor/php-cli-wasm/0.2.0
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@yowasp/clang /app/site/assets/vendor/yowasp-clang/21.1.4-3
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/typescript/LICENSE.txt /app/site/assets/vendor/licenses/typescript-5.9.3.txt
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/php-cli-wasm/LICENSE /app/site/assets/vendor/licenses/php-cli-wasm-0.2.0-apache.txt
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/php-cli-wasm/LICENSE-GPL /app/site/assets/vendor/licenses/php-cli-wasm-0.2.0-gpl.txt
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/php-cli-wasm/NOTICE /app/site/assets/vendor/licenses/php-cli-wasm-0.2.0-notice.txt
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/webr/LICENSE.md /app/site/assets/vendor/licenses/webr-0.6.1.txt
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@ruby/3.4-wasm-wasi/dist/LICENSE /app/site/assets/vendor/licenses/ruby-3.4-wasm-wasi.txt
RUN mkdir -p /app/media /var/lib/itclub/media /var/lib/itclub/backups /var/lib/celery \
    && chown -R app:app /app/media /var/lib/itclub /var/lib/celery

USER app:app
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health/ready', timeout=3)" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]