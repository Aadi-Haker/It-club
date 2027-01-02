"""Small Flask API for queued, disposable-container code execution."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import os
import re
from urllib.parse import urlsplit
from uuid import UUID

from flask import Flask, jsonify, request, send_from_directory
from redis import Redis
from rq import Queue
from rq.job import Job
from rq.exceptions import NoSuchJobError

from worker import execute_job

MAX_SOURCE_BYTES = 100_000
MAX_STDIN_BYTES = 32_000
MAX_REQUEST_BYTES = MAX_SOURCE_BYTES + MAX_STDIN_BYTES + 8_192
LANGUAGES = {
    "python": ("Python", "backend", "python:3.12.8-alpine", True),
    "java": ("Java", "backend", "eclipse-temurin:21.0.6_7-jdk-alpine", True),
    "c": ("C", "backend", "gcc:14.3.0-trixie", True),
    "cpp": ("C++", "backend", "gcc:14.3.0-trixie", True),
    "csharp": ("C#", "backend", "mcr.microsoft.com/dotnet/sdk:9.0.200-alpine3.21", True),
    "php": ("PHP", "backend", "php:8.4.4-cli-alpine3.21", True),
    "go": ("Go", "backend", "golang:1.24.0-alpine3.21", True),
    "rust": ("Rust", "backend", "rust:1.85.0-alpine3.21", True),
    "ruby": ("Ruby", "backend", "ruby:3.4.2-alpine3.21", True),
    "r": ("R", "backend", "r-base:4.4.3", True),
    "kotlin": ("Kotlin", "backend", "gmazzo/kotlin:2.0.20-eclipse-temurin-21", True),
    "scala": ("Scala", "backend", "sbtscala/scala-sbt:eclipse-temurin-21.0.8_9_1.11.7_3.7.4", True),
    "dart": ("Dart", "backend", "dart:3.7.0-sdk", True),
    "swift": ("Swift", "backend", "swift:6.0.3", True),
    "html": ("HTML", "browser", None, True),
    "css": ("CSS", "browser", None, True),
    "javascript": ("JavaScript", "browser", None, True),
    "typescript": ("TypeScript", "browser", None, True),
    "sql": ("SQL (SQLite)", "browser", None, True),
}
LANGUAGE_ALIASES = {"c++": "cpp", "c#": "csharp", "r": "r"}
KEY_PATTERN = re.compile(r"^[A-Za-z0-9._~-]{1,128}$")


def _origins() -> set[str]:
    values = os.getenv("ALLOWED_ORIGINS", "http://127.0.0.1:5000,http://localhost:5000").split(",")
    origins = set()
    for value in values:
        value = value.strip().rstrip("/")
        if not value:
            continue
        parsed = urlsplit(value)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.path or parsed.query or parsed.fragment:
            raise RuntimeError(f"Invalid ALLOWED_ORIGINS entry: {value!r}")
        origins.add(value)
    if not origins:
        raise RuntimeError("ALLOWED_ORIGINS must contain at least one exact HTTP(S) origin.")
    return origins


def _api_keys() -> list[str]:
    keys = [item.strip() for item in os.getenv("API_KEYS", "").split(",") if item.strip()]
    if any(not KEY_PATTERN.fullmatch(item) for item in keys):
        raise RuntimeError("Each API key must be 1-128 URL-safe letters, digits, dots, underscores, tildes, or hyphens.")
    return keys


def create_app(redis_client: Redis | None = None) -> Flask:
    app = Flask(__name__, static_folder="static", static_url_path="/static")
    app.config["MAX_CONTENT_LENGTH"] = MAX_REQUEST_BYTES
    redis = redis_client or Redis.from_url(os.getenv("REDIS_URL", "redis://redis:6379/0"), decode_responses=False)
    queue = Queue("code-runs", connection=redis, default_timeout=210)
    allowed_origins = _origins()
    keys = _api_keys()
    trust_code_lab_proxy_ip = os.getenv("TRUST_CODE_LAB_PROXY_IP", "false").strip().lower() == "true"
    run_rate_limit = int(os.getenv("RUN_RATE_LIMIT_PER_MINUTE", "20"))
    status_rate_limit = int(os.getenv("STATUS_RATE_LIMIT_PER_MINUTE", "120"))
    if not 1 <= run_rate_limit <= 10_000 or not 1 <= status_rate_limit <= 10_000:
        raise RuntimeError("Run/status rate limits must be between 1 and 10000 requests per minute.")
    max_queue_depth = int(os.getenv("MAX_QUEUE_DEPTH", "1000"))
    if not 1 <= max_queue_depth <= 100_000:
        raise RuntimeError("MAX_QUEUE_DEPTH must be between 1 and 100000.")

    @app.after_request
    def cors_headers(response):
        origin = request.headers.get("Origin")
        if origin in allowed_origins:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-API-Key"
            response.headers["Access-Control-Max-Age"] = "600"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        return response

    def reject_untrusted_origin():
        origin = request.headers.get("Origin")
        if origin and origin not in allowed_origins:
            return jsonify(error="origin_not_allowed"), 403
        return None

    def rate_limit_request(scope: str, limit: int):
        client_key = request.headers.get("X-API-Key", "")
        if len(client_key) > 128 or (client_key and not KEY_PATTERN.fullmatch(client_key)):
            return jsonify(error="invalid_api_key_format"), 401
        if keys and not any(hmac.compare_digest(client_key, candidate) for candidate in keys):
            return jsonify(error="valid_api_key_required"), 401
        # Enforce independent IP and API-key buckets so either dimension alone
        # can stop a client from evading a quota by rotating the other one.
        address = request.remote_addr or "unknown"
        forwarded_address = request.headers.get("X-CodeLab-Client-IP", "").strip()
        if trust_code_lab_proxy_ip:
            try:
                address = ipaddress.ip_address(forwarded_address).compressed
            except ValueError:
                pass
        buckets = [f"execution:rate:{scope}:ip:{hashlib.sha256(address.encode()).hexdigest()[:24]}"]
        if client_key:
            key_digest = hashlib.sha256(client_key.encode()).hexdigest()[:24]
            buckets.append(f"execution:rate:{scope}:key:{key_digest}")
        for bucket in buckets:
            count = redis.eval(
                "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
                1, bucket, 60,
            )
            if count > limit:
                ttl = max(1, redis.ttl(bucket))
                response = jsonify(error="rate_limited", retry_after=ttl)
                response.status_code = 429
                response.headers["Retry-After"] = str(ttl)
                return response
        return None

    @app.route("/", methods=["GET"])
    def index():
        return send_from_directory(app.static_folder, "index.html")

    @app.route("/api/languages", methods=["GET", "OPTIONS"])
    def languages():
        if request.method == "OPTIONS":
            denied = reject_untrusted_origin()
            if denied:
                return denied
            return "", 204
        denied = reject_untrusted_origin()
        if denied:
            return denied
        return jsonify(languages=[
            {
                "id": language_id,
                "name": name,
                "mode": mode,
                "supported": available,
                "runner_image_preload_required": mode == "backend",
                "image": image,
                "note": (
                    "Linux Swift is supported; macOS and iOS SDKs, Apple frameworks, and signing are unavailable."
                    if language_id == "swift" else None
                ),
            }
            for language_id, (name, mode, image, available) in LANGUAGES.items()
        ])

    @app.route("/api/run", methods=["POST", "OPTIONS"])
    def run():
        if request.method == "OPTIONS":
            denied = reject_untrusted_origin()
            if denied:
                return denied
            return "", 204
        denied = reject_untrusted_origin()
        if denied:
            return denied
        limited = rate_limit_request("run", run_rate_limit)
        if limited:
            return limited
        if not request.is_json:
            return jsonify(error="content_type_must_be_application_json"), 415
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or set(payload) - {"language", "code", "stdin"}:
            return jsonify(error="body_must_contain_only_language_code_and_optional_stdin"), 400
        language_value = payload.get("language")
        code = payload.get("code")
        stdin = payload.get("stdin", "")
        if not isinstance(language_value, str) or not isinstance(code, str) or not isinstance(stdin, str):
            return jsonify(error="language_code_and_stdin_must_be_text"), 400
        language_id = LANGUAGE_ALIASES.get(language_value.strip().lower(), language_value.strip().lower())
        if language_id not in LANGUAGES:
            return jsonify(error="unsupported_language"), 400
        if not code.strip():
            return jsonify(error="code_must_not_be_empty"), 400
        try:
            source_bytes = code.encode("utf-8")
            stdin_bytes = stdin.encode("utf-8")
        except UnicodeEncodeError:
            return jsonify(error="code_and_stdin_must_be_valid_unicode"), 400
        if len(source_bytes) > MAX_SOURCE_BYTES:
            return jsonify(error="source_too_large", max_bytes=MAX_SOURCE_BYTES), 413
        if len(stdin_bytes) > MAX_STDIN_BYTES:
            return jsonify(error="stdin_too_large", max_bytes=MAX_STDIN_BYTES), 413
        if LANGUAGES[language_id][1] == "browser":
            return jsonify(error="browser_language", message="Run this language locally in the browser IDE."), 409
        if queue.count >= max_queue_depth:
            response = jsonify(error="queue_full", message="The execution queue is at capacity. Try again shortly.")
            response.status_code = 503
            response.headers["Retry-After"] = "5"
            return response

        job = queue.enqueue(
            execute_job, language_id, code, stdin,
            job_timeout=210, result_ttl=600, failure_ttl=600, ttl=300,
        )
        return jsonify(job_id=job.id, status="queued", status_url=f"/api/jobs/{job.id}"), 202

    @app.route("/api/jobs/<job_id>", methods=["GET", "OPTIONS"])
    def get_job(job_id: str):
        if request.method == "OPTIONS":
            denied = reject_untrusted_origin()
            if denied:
                return denied
            return "", 204
        denied = reject_untrusted_origin()
        if denied:
            return denied
        limited = rate_limit_request("status", status_rate_limit)
        if limited:
            return limited
        try:
            UUID(job_id)
        except (ValueError, TypeError):
            return jsonify(error="invalid_job_id"), 400
        try:
            job = Job.fetch(job_id, connection=redis)
        except NoSuchJobError:
            return jsonify(error="job_not_found_or_expired"), 404
        status = job.get_status(refresh=True) or "unknown"
        body = {"job_id": job.id, "status": status}
        if status == "finished":
            body["result"] = job.result
        elif status == "failed":
            body["result"] = job.meta.get("result") or {
                "stdout": "", "stderr": "Execution worker failed.", "compile_error": None,
                "runtime_error": "Execution worker failed.", "execution_time_ms": None,
            }
        elif status in {"queued", "deferred", "scheduled"}:
            body["queue_position"] = queue.get_job_position(job.id)
        return jsonify(body)

    @app.route("/api/jobs/<job_id>/cancel", methods=["POST", "OPTIONS"])
    def cancel_job(job_id: str):
        if request.method == "OPTIONS":
            denied = reject_untrusted_origin()
            if denied:
                return denied
            return "", 204
        denied = reject_untrusted_origin()
        if denied:
            return denied
        limited = rate_limit_request("cancel", run_rate_limit)
        if limited:
            return limited
        try:
            UUID(job_id)
        except (ValueError, TypeError):
            return jsonify(error="invalid_job_id"), 400
        try:
            job = Job.fetch(job_id, connection=redis)
        except NoSuchJobError:
            return jsonify(error="job_not_found_or_expired"), 404
        redis.setex(f"execution:cancel:{job_id}", 240, b"1")
        if job.get_status(refresh=True) in {"queued", "deferred", "scheduled"}:
            job.cancel()
        return jsonify(job_id=job_id, status="cancellation_requested"), 202

    @app.errorhandler(413)
    def too_large(_error):
        return jsonify(error="request_too_large", max_bytes=MAX_REQUEST_BYTES), 413

    @app.errorhandler(429)
    def too_many(_error):
        return jsonify(error="rate_limited"), 429

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), threaded=True)
