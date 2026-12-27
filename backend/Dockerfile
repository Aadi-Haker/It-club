FROM node:22-alpine AS code-lab-assets

WORKDIR /vendor
RUN npm init -y \
    && npm install --ignore-scripts --no-save --omit=dev --no-audit --no-fund \
        '@xterm/xterm@6.0.0' 'monaco-editor@0.58.0' 'pyodide@0.29.3' 'sql.js@1.17.0' 'typescript@5.9.3'

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    SITE_ROOT=/app/site

RUN groupadd --system app \
    && useradd --system --gid app --home-dir /app --no-create-home app

RUN apt-get update \
    && apt-get install --no-install-recommends --yes age \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=app:app backend/app ./app
COPY --chown=app:app backend/alembic ./alembic
COPY --chown=app:app backend/alembic.ini ./alembic.ini
COPY --chown=app:app backend/scripts ./scripts
COPY --chown=app:app 404.html 500.html admin-preview-bridge.js index.html community.html code-runner.html events.html gallery.html join.html programs.html projects.html results.html team.html footer.css footer.js gallery.css site-content.js /app/site/
COPY --chown=app:app code-runner.js code-lab-legacy.js code-lab-worker.js ghost-terminal.js gallery.js styles.css script.js /app/site/
COPY --chown=app:app admin /app/site/admin
COPY --chown=app:app assets /app/site/assets
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@xterm/xterm/lib/xterm.mjs /app/site/assets/vendor/xterm/xterm.mjs
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@xterm/xterm/css/xterm.css /app/site/assets/vendor/xterm/xterm.css
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/monaco-editor/min/vs /app/site/assets/vendor/monaco/vs
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/pyodide /app/site/assets/vendor/pyodide
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/sql.js/dist /app/site/assets/vendor/sqljs
COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/typescript/lib/typescript.js /app/site/assets/vendor/typescript/5.9.3/typescript.js
RUN mkdir -p /app/media /var/lib/itclub/backups /var/lib/celery \
    && chown -R app:app /app/media /var/lib/itclub /var/lib/celery

USER app:app
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health/ready', timeout=3)" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]