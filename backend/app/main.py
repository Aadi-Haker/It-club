import os, secrets, hashlib, hmac, csv, io, json, math, time, ipaddress, re, zlib, base64, asyncio, logging, copy
from collections import OrderedDict, deque
from datetime import date, datetime, timedelta, timezone
from pathlib import Path, PurePosixPath
from threading import BoundedSemaphore, Lock
from typing import Optional, Literal
from dataclasses import dataclass
from uuid import uuid4
from contextvars import ContextVar
from urllib.parse import urlsplit, quote
from xml.sax.saxutils import escape as xml_escape
from .settings import database_url_from_env
from scripts.backup_utils import is_post_quantum_age_recipient

from fastapi import FastAPI, BackgroundTasks, Depends, HTTPException, Query, Request, Response, UploadFile, File, Body
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.middleware.gzip import GZipMiddleware
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired
from pydantic import BaseModel, ConfigDict, EmailStr, Field, StrictBool, ValidationError
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import create_engine, select, func, delete, or_, event, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import sessionmaker, Session
from sqlalchemy.orm.attributes import set_committed_value
from .models import AdminSession, Audit, AuditChainHead, BackupRun, Base, ContentVersion, GalleryAlbum, GalleryPhoto, MemberDraft, MemberEmailGuard, MembershipEmailGuard, MessageReply, PasswordResetToken, RbacAccount, RecycleBinItem, Record, RegistrationEmailGuard, SiteSettings
from .audit_chain import AUDIT_CHAIN_GENESIS, audit_entry_hash, audit_timestamp_text, canonical_audit_entry, redact_audit_detail
from .gallery_images import GalleryImageError, MAX_GALLERY_UPLOAD_BYTES, process_gallery_image
from .ghost_terminal_session import create_ghost_terminal_router
from .code_lab_execution import router as code_lab_execution_router
from .idempotency import begin_idempotency, mark_idempotency_result, replay_idempotency_result
from .kms import KmsUnavailable, OpenBaoTransit
from .password_reset_mail import send_password_reset_email
from .security_headers import api_content_security_policy, code_lab_worker_content_security_policy, legacy_content_security_policy, websocket_sources_for_origin
from .telemetry import init_telemetry, instrument_database, instrument_fastapi, log_event, record_cache_lookup, record_http_request, reset_request_id, set_request_id
from .upload_scanner import ClamAVScanner, MalwareDetected, ScannerUnavailable

APP_ENV=os.getenv('APP_ENV','development').strip().lower()
if APP_ENV not in {'development','test','production'}: raise RuntimeError('APP_ENV must be development, test, or production.')
DATABASE_URL=database_url_from_env()
SECRET=os.getenv('APP_SECRET','').strip()
ADMIN_USER=os.getenv('ADMIN_USERNAME','').strip()
ADMIN_PASSWORD=os.getenv('ADMIN_PASSWORD','')
ADMIN_TOTP_SECRET=os.getenv('ADMIN_TOTP_SECRET','').strip().upper()
REDIS_URL=os.getenv('REDIS_URL','').strip()
FORWARDED_ALLOW_IPS=os.getenv('FORWARDED_ALLOW_IPS','').strip()
def env_bool(name,default=False):
    raw=os.getenv(name,'true' if default else 'false').strip().lower()
    if raw not in {'true','false'}: raise RuntimeError(f'{name} must be true or false.')
    return raw=='true'
def bounded_env_int(name,default,minimum,maximum):
    raw=os.getenv(name,str(default)).strip()
    try: value=int(raw)
    except ValueError: raise RuntimeError(f'{name} must be an integer between {minimum} and {maximum}.')
    if not minimum<=value<=maximum: raise RuntimeError(f'{name} must be an integer between {minimum} and {maximum}.')
    return value
PII_FIELD_ENCRYPTION_ENABLED=env_bool('PII_FIELD_ENCRYPTION_ENABLED')
PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT=env_bool('PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT')
PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT=env_bool('PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT')
KMS_TRANSIT_URL=os.getenv('KMS_TRANSIT_URL','').strip()
KMS_TOKEN=os.getenv('KMS_TOKEN','').strip()
KMS_CA_FILE=os.getenv('KMS_CA_FILE','').strip()
KMS_PII_KEY=os.getenv('KMS_PII_KEY','itclub-pii').strip()
KMS_LOOKUP_KEY=os.getenv('KMS_LOOKUP_KEY','itclub-email-index').strip()
KMS_TOKEN_RENEWAL_ENABLED=env_bool('KMS_TOKEN_RENEWAL_ENABLED')
KMS_TOKEN_RENEWAL_INTERVAL_SECONDS=bounded_env_int('KMS_TOKEN_RENEWAL_INTERVAL_SECONDS',21600,60,86400)
ADMIN_GATE_ENABLED=env_bool('ADMIN_GATE_ENABLED')
ADMIN_GATE_TOKEN=os.getenv('ADMIN_GATE_TOKEN','').strip()
DATABASE_POOL_SIZE=bounded_env_int('DATABASE_POOL_SIZE',5,1,100)
DATABASE_MAX_OVERFLOW=bounded_env_int('DATABASE_MAX_OVERFLOW',2,0,100)
DATABASE_POOL_TIMEOUT_SECONDS=bounded_env_int('DATABASE_POOL_TIMEOUT_SECONDS',5,1,120)
DATABASE_CONNECT_TIMEOUT_SECONDS=bounded_env_int('DATABASE_CONNECT_TIMEOUT_SECONDS',5,1,60)
DATABASE_STATEMENT_TIMEOUT_MS=bounded_env_int('DATABASE_STATEMENT_TIMEOUT_MS',15000,100,300000)
DATABASE_IDLE_TRANSACTION_TIMEOUT_MS=bounded_env_int('DATABASE_IDLE_TRANSACTION_TIMEOUT_MS',30000,1000,300000)
API_REQUEST_TIMEOUT_SECONDS=bounded_env_int('API_REQUEST_TIMEOUT_SECONDS',30,1,120)
HSTS_MAX_AGE_SECONDS=bounded_env_int('HSTS_MAX_AGE_SECONDS',300,300,31536000)
CSP_MODE=os.getenv('CSP_MODE','report-only' if APP_ENV=='production' else 'enforce').strip().lower()
if CSP_MODE not in {'report-only','enforce'}: raise RuntimeError('CSP_MODE must be report-only or enforce.')
SESSION_ROTATION_ENABLED=env_bool('SESSION_ROTATION_ENABLED',APP_ENV=='production')
SESSION_ROTATION_GRACE_SECONDS=bounded_env_int('SESSION_ROTATION_GRACE_SECONDS',10,1,60)
PASSWORD_RESET_ENABLED=env_bool('PASSWORD_RESET_ENABLED')
PASSWORD_RESET_TOKEN_TTL_SECONDS=bounded_env_int('PASSWORD_RESET_TOKEN_TTL_SECONDS',1800,300,3600)
PASSWORD_RESET_EMAIL_LIMIT=bounded_env_int('PASSWORD_RESET_EMAIL_LIMIT',5,1,20)
SMTP_HOST=os.getenv('SMTP_HOST','').strip()
SMTP_PORT=bounded_env_int('SMTP_PORT',587,1,65535)
SMTP_USERNAME=os.getenv('SMTP_USERNAME','').strip()
SMTP_PASSWORD=os.getenv('SMTP_PASSWORD','')
SMTP_FROM=os.getenv('SMTP_FROM','').strip()
SMTP_TIMEOUT_SECONDS=bounded_env_int('SMTP_TIMEOUT_SECONDS',10,1,60)
if PASSWORD_RESET_ENABLED and APP_ENV=='production' and (not SMTP_HOST or not SMTP_FROM or bool(SMTP_USERNAME)!=bool(SMTP_PASSWORD)):
    raise RuntimeError('Password reset requires an approved TLS SMTP relay and complete optional credentials.')
UPLOAD_SCANNING_ENABLED=env_bool('UPLOAD_SCANNING_ENABLED',APP_ENV=='production')
CLAMAV_HOST=os.getenv('CLAMAV_HOST','clamav').strip()
CLAMAV_PORT=bounded_env_int('CLAMAV_PORT',3310,1,65535)
CLAMAV_TIMEOUT_SECONDS=bounded_env_int('CLAMAV_TIMEOUT_SECONDS',15,1,120)
CLAMAV_SCANNER=ClamAVScanner(CLAMAV_HOST,CLAMAV_PORT,CLAMAV_TIMEOUT_SECONDS)
PAGE_VIEW_RETENTION_DAYS=bounded_env_int('PAGE_VIEW_RETENTION_DAYS',90,1,3650)
PERSONAL_DATA_RETENTION_DAYS=bounded_env_int('PERSONAL_DATA_RETENTION_DAYS',0,0,3650)
retention_schedule_setting=os.getenv('RETENTION_SCHEDULE_ENABLED','false').strip().lower()
if retention_schedule_setting not in {'true','false'}: raise RuntimeError('RETENTION_SCHEDULE_ENABLED must be true or false.')
RETENTION_SCHEDULE_ENABLED=retention_schedule_setting=='true'
def public_cache_ttl(name,default):
    try: value=int(os.getenv(name,str(default)))
    except ValueError: raise RuntimeError(f'{name} must be an integer between 1 and 3600.')
    if not 1<=value<=3600: raise RuntimeError(f'{name} must be an integer between 1 and 3600.')
    return value
PUBLIC_EVENTS_CACHE_TTL_SECONDS=public_cache_ttl('PUBLIC_EVENTS_CACHE_TTL_SECONDS',30)
PUBLIC_CONTENT_CACHE_TTL_SECONDS=public_cache_ttl('PUBLIC_CONTENT_CACHE_TTL_SECONDS',60)
PUBLIC_SITE_SETTINGS_CACHE_TTL_SECONDS=public_cache_ttl('PUBLIC_SITE_SETTINGS_CACHE_TTL_SECONDS',60)
SITE_ROOT=Path(os.getenv('SITE_ROOT',Path(__file__).resolve().parents[2])).resolve()
PRIVACY_NOTICE_VERSION=os.getenv('PRIVACY_NOTICE_VERSION','draft-2026-12-27').strip()
PUBLIC_SITE_FILES={'404.html','500.html','admin-preview-bridge.js','code-lab-legacy.js','code-runner.html','code-runner.js','community.html','events.html','footer.css','footer.js','gallery.css','gallery.html','gallery.js','index.html','join.html','password-reset.html','password-reset.js','privacy.html','programs.html','results.html','script.js','site-content.js','sitemap.xml','styles.css','team.html'}
PUBLIC_SITE_FILES.add('code-lab-worker.js')
PUBLIC_SITE_FILES.add('ghost-terminal.js')
PUBLIC_SITE_DIRECTORIES={'admin','assets'}
PRIVATE_SITE_ROOTS={'backend','docs','frontend','node_modules','platform','.git'}
PINNED_SINGLE_ASSET_FILES={
    'assets/vendor/xterm/xterm.mjs':('assets/vendor/xterm/xterm.mjs','frontend/node_modules/@xterm/xterm/lib/xterm.mjs'),
    'assets/vendor/xterm/xterm.css':('assets/vendor/xterm/xterm.css','frontend/node_modules/@xterm/xterm/css/xterm.css'),
    'assets/vendor/typescript/5.9.3/typescript.js':('assets/vendor/typescript/5.9.3/typescript.js','frontend/node_modules/typescript/lib/typescript.js'),
    'assets/vendor/licenses/typescript-5.9.3.txt':('assets/vendor/licenses/typescript-5.9.3.txt','frontend/node_modules/typescript/LICENSE.txt'),
    'assets/vendor/licenses/php-cli-wasm-0.2.0-apache.txt':('assets/vendor/licenses/php-cli-wasm-0.2.0-apache.txt','frontend/node_modules/php-cli-wasm/LICENSE'),
    'assets/vendor/licenses/php-cli-wasm-0.2.0-gpl.txt':('assets/vendor/licenses/php-cli-wasm-0.2.0-gpl.txt','frontend/node_modules/php-cli-wasm/LICENSE-GPL'),
    'assets/vendor/licenses/php-cli-wasm-0.2.0-notice.txt':('assets/vendor/licenses/php-cli-wasm-0.2.0-notice.txt','frontend/node_modules/php-cli-wasm/NOTICE'),
    'assets/vendor/licenses/webr-0.6.1.txt':('assets/vendor/licenses/webr-0.6.1.txt','frontend/node_modules/webr/LICENSE.md'),
    'assets/vendor/licenses/ruby-3.4-wasm-wasi.txt':('assets/vendor/licenses/ruby-3.4-wasm-wasi.txt','frontend/node_modules/@ruby/3.4-wasm-wasi/dist/LICENSE'),
}
MONACO_ASSET_PREFIX='assets/vendor/monaco/vs/'
PYODIDE_ASSET_PREFIX='assets/vendor/pyodide/'
SQLJS_ASSET_PREFIX='assets/vendor/sqljs/'
WEBR_ASSET_PREFIX='assets/vendor/webr/0.6.1/'
RUBY_ASSET_PREFIX='assets/vendor/ruby/3.4-wasm-wasi/2.11.1/'
RUBY_WASI_ASSET_PREFIX='assets/vendor/ruby/wasm-wasi/2.11.1/'
WASI_SHIM_ASSET_PREFIX='assets/vendor/browser-wasi-shim/0.4.2/'
PHP_CLI_WASM_ASSET_PREFIX='assets/vendor/php-cli-wasm/0.2.0/'
JAVA_WASM_ASSET_PREFIX='assets/vendor/java-wasm/0.1.0/'
CLANG_WASM_ASSET_PREFIX='assets/vendor/yowasp-clang/21.1.4-3/'
STATIC_ASSET_SUFFIXES={'.avif','.bin','.cjs','.css','.csv','.eot','.gif','.ico','.jpeg','.jpg','.js','.json','.mjs','.mp3','.mp4','.otf','.pdf','.png','.svg','.tar','.ttf','.txt','.wasm','.webm','.webmanifest','.webp','.woff','.woff2','.xml'}

class PublicAssetCompressionMiddleware:
    def __init__(self,app,minimum_size=500):
        self.app=app
        self.gzip_app=GZipMiddleware(app,minimum_size=minimum_size)

    async def __call__(self,scope,receive,send):
        path=scope.get('path','')
        excluded=path in {'/api','/admin'} or path.startswith(('/api/','/admin/'))
        is_public_asset=path=='/' or (not excluded and (path.lower().endswith('.html') or PurePosixPath(path).suffix.lower() in STATIC_ASSET_SUFFIXES))
        if scope.get('type')=='http' and scope.get('method') in {'GET','HEAD'} and is_public_asset:
            async def add_vary_header(message):
                if message['type']=='http.response.start':
                    message=dict(message)
                    headers=list(message.get('headers',[]))
                    vary_index=next((index for index,(name,value) in enumerate(headers) if name.lower()==b'vary'),None)
                    if vary_index is None:
                        headers.append((b'vary',b'Accept-Encoding'))
                    elif b'accept-encoding' not in {part.strip().lower() for part in headers[vary_index][1].split(b',')}:
                        name,value=headers[vary_index]
                        headers[vary_index]=(name,value+b', Accept-Encoding')
                    message['headers']=headers
                await send(message)
            await self.gzip_app(scope,receive,add_vary_header)
        else:
            await self.app(scope,receive,send)

if not SECRET or len(SECRET)<32: raise RuntimeError('Set APP_SECRET to a random value of at least 32 characters.')
if not ADMIN_PASSWORD or len(ADMIN_PASSWORD)<14: raise RuntimeError('Set ADMIN_PASSWORD to a unique password of at least 14 characters.')
if not ADMIN_USER: raise RuntimeError('Set ADMIN_USERNAME to the Super Admin sign-in ID.')
if not re.fullmatch(r'[A-Za-z0-9._-]{1,64}',PRIVACY_NOTICE_VERSION): raise RuntimeError('PRIVACY_NOTICE_VERSION must be a short version identifier.')
if ADMIN_TOTP_SECRET and not re.fullmatch(r'[A-Z2-7]{32,64}',ADMIN_TOTP_SECRET): raise RuntimeError('ADMIN_TOTP_SECRET must be an unpadded Base32 secret of 32 to 64 characters.')
if PII_FIELD_ENCRYPTION_ENABLED and (not KMS_TRANSIT_URL or not KMS_TOKEN):
    raise RuntimeError('KMS_TRANSIT_URL and KMS_TOKEN are required when field encryption is enabled.')
if (PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT or PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT) and not PII_FIELD_ENCRYPTION_ENABLED:
    raise RuntimeError('Ciphertext enforcement and plaintext erasure require PII_FIELD_ENCRYPTION_ENABLED=true.')
if ADMIN_GATE_ENABLED and len(ADMIN_GATE_TOKEN)<32:
    raise RuntimeError('ADMIN_GATE_TOKEN must contain at least 32 characters when the Admin gate is enabled.')
COOKIE_SECURE=os.getenv('COOKIE_SECURE','false').strip().lower()=='true'
cors_origins=[origin.strip().rstrip('/') for origin in os.getenv('CORS_ORIGINS','http://localhost:18001,http://127.0.0.1:18001,http://localhost:8080,http://127.0.0.1:8080,http://localhost:3000,http://127.0.0.1:3000').split(',') if origin.strip()]
if '*' in cors_origins: raise RuntimeError('CORS_ORIGINS cannot contain a wildcard when credentialed requests are enabled.')

def valid_totp_secret(secret):
    if not isinstance(secret,str) or not re.fullmatch(r'[A-Z2-7]{32,64}',secret): return False
    try: return len(base64.b32decode(secret+'='*((8-len(secret)%8)%8),casefold=True))>=20
    except (ValueError,base64.binascii.Error): return False

def validate_production_config():
    if APP_ENV!='production': return
    if not SESSION_ROTATION_ENABLED: raise RuntimeError('Production requires SESSION_ROTATION_ENABLED=true.')
    if not UPLOAD_SCANNING_ENABLED: raise RuntimeError('Production requires UPLOAD_SCANNING_ENABLED=true.')
    if not re.fullmatch(r'[0-9a-fA-F]{64,}',SECRET) or len(set(SECRET.lower()))<12: raise RuntimeError('Production APP_SECRET must be 64+ diverse hexadecimal characters generated from at least 32 random bytes.')
    if not valid_totp_secret(ADMIN_TOTP_SECRET): raise RuntimeError('Production requires a valid ADMIN_TOTP_SECRET for Super Admin MFA.')
    if not COOKIE_SECURE: raise RuntimeError('Production requires COOKIE_SECURE=true.')
    if not DATABASE_URL.startswith('postgresql+psycopg://'): raise RuntimeError('Production requires a PostgreSQL DATABASE_URL using the psycopg driver.')
    if any(marker in DATABASE_URL.lower() for marker in ('replace','change-me','your-')):
        raise RuntimeError('Replace the placeholder DATABASE_URL before production startup.')
    if not ADMIN_USER or ADMIN_USER.lower()=='admin' or ADMIN_USER.lower().startswith(('replace','change-me','your-')):
        raise RuntimeError('Production requires a unique ADMIN_USERNAME; the default admin account is not allowed.')
    if SECRET.lower().startswith(('replace','change-me','your-')) or ADMIN_PASSWORD.lower().startswith(('replace','change-me','your-')):
        raise RuntimeError('Replace all placeholder secret and password values before production startup.')
    if not cors_origins: raise RuntimeError('Production requires at least one HTTPS CORS_ORIGINS entry.')
    for origin in cors_origins:
        try:
            parsed=urlsplit(origin)
            hostname=parsed.hostname
            parsed.port
        except ValueError:
            raise RuntimeError('Production CORS_ORIGINS entries must be valid HTTPS origins.')
        if parsed.scheme!='https' or not parsed.netloc or not hostname or parsed.path not in ('','/') or parsed.query or parsed.fragment or parsed.username or parsed.password:
            raise RuntimeError('Production CORS_ORIGINS entries must be HTTPS origins without paths or credentials.')
        hostname=hostname.lower().rstrip('.')
        if hostname=='localhost' or hostname.startswith(('replace','change-me','your-')) or hostname.endswith(('.localhost','.local','.test','.invalid','.example','.example.com','.example.net','.example.org')) or hostname in {'example.com','example.net','example.org'}:
            raise RuntimeError('Production CORS_ORIGINS cannot use local or reserved hostnames.')
        try:
            address=ipaddress.ip_address(hostname)
        except ValueError:
            address=None
        if address is not None and not address.is_global:
            raise RuntimeError('Production CORS_ORIGINS cannot use private or reserved IP addresses.')
        if address is None and (len(hostname)>253 or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?',label) for label in hostname.split('.'))):
            raise RuntimeError('Production CORS_ORIGINS must use valid public DNS hostnames.')
    try:
        redis_url=urlsplit(REDIS_URL)
        redis_url.port
    except ValueError:
        raise RuntimeError('Production requires a valid authenticated TLS REDIS_URL.')
    if redis_url.scheme!='rediss' or not redis_url.hostname or not redis_url.password or redis_url.path not in ('','/0') or redis_url.query or redis_url.fragment:
        raise RuntimeError('Production requires an authenticated TLS REDIS_URL using the default Redis database.')
    if any(marker in REDIS_URL.lower() for marker in ('replace','change-me','your-')):
        raise RuntimeError('Replace the placeholder REDIS_URL before production startup.')
    if not FORWARDED_ALLOW_IPS or FORWARDED_ALLOW_IPS=='*':
        raise RuntimeError('Production requires FORWARDED_ALLOW_IPS with explicit trusted proxy IPs or CIDRs.')
    for proxy in FORWARDED_ALLOW_IPS.split(','):
        try:
            network=ipaddress.ip_network(proxy.strip(),strict=False)
        except ValueError:
            raise RuntimeError('FORWARDED_ALLOW_IPS must contain only valid proxy IPs or CIDRs.')
        if network.prefixlen==0:
            raise RuntimeError('FORWARDED_ALLOW_IPS cannot trust every address.')
    if not RETENTION_SCHEDULE_ENABLED: raise RuntimeError('Production requires RETENTION_SCHEDULE_ENABLED=true and the Celery scheduler running.')
    if PERSONAL_DATA_RETENTION_DAYS<1: raise RuntimeError('Production requires an approved positive PERSONAL_DATA_RETENTION_DAYS value.')
    if os.getenv('BACKUP_SCHEDULE_ENABLED','false').strip().lower()!='true': raise RuntimeError('Production requires BACKUP_SCHEDULE_ENABLED=true.')
    if not is_post_quantum_age_recipient(os.getenv('BACKUP_AGE_RECIPIENT','').strip()):
        raise RuntimeError('Production requires an age 1.4 post-quantum BACKUP_AGE_RECIPIENT.')
    privacy_notice_path=SITE_ROOT/'privacy.html'
    if PRIVACY_NOTICE_VERSION.lower().startswith(('draft','replace','todo')) or not privacy_notice_path.is_file():
        raise RuntimeError('Production requires an approved privacy notice and PRIVACY_NOTICE_VERSION.')
    privacy_notice_text=privacy_notice_path.read_text(encoding='utf-8')
    normalized_notice=privacy_notice_text.casefold()
    if ('[[' in privacy_notice_text or ']]' in privacy_notice_text
            or 'draft — approval required' in normalized_notice
            or 'not approved for production' in normalized_notice):
        raise RuntimeError('Production privacy notice still contains approval placeholders or draft text.')
    if not ADMIN_GATE_ENABLED or len(ADMIN_GATE_TOKEN)<32:
        raise RuntimeError('Production requires ADMIN_GATE_ENABLED=true and a protected ADMIN_GATE_TOKEN.')
    if not PII_FIELD_ENCRYPTION_ENABLED or not PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT or not PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT:
        raise RuntimeError('Production requires enabled field encryption, ciphertext enforcement, and plaintext erasure.')
    if not KMS_TRANSIT_URL or not KMS_TOKEN:
        raise RuntimeError('Production requires OpenBao Transit URL and a restricted KMS_TOKEN.')
    if not KMS_CA_FILE or not Path(KMS_CA_FILE).is_file():
        raise RuntimeError('Production requires a readable KMS_CA_FILE for the self-hosted OpenBao certificate.')
    if not KMS_TOKEN_RENEWAL_ENABLED:
        raise RuntimeError('Production requires KMS_TOKEN_RENEWAL_ENABLED=true for renewable Transit credentials.')
    if PASSWORD_RESET_ENABLED:
        reset_origin=os.getenv('PUBLIC_SITE_URL','').strip().rstrip('/')
        if not reset_origin or reset_origin not in cors_origins:
            raise RuntimeError('Enabled password reset requires PUBLIC_SITE_URL to exactly match a configured HTTPS CORS origin.')

validate_production_config()
if DATABASE_URL.startswith('sqlite'):
    engine=create_engine(DATABASE_URL,connect_args={'check_same_thread':False,'timeout':DATABASE_CONNECT_TIMEOUT_SECONDS},pool_pre_ping=True)
else:
    connect_args={
        'connect_timeout':DATABASE_CONNECT_TIMEOUT_SECONDS,
        'options':f'-c statement_timeout={DATABASE_STATEMENT_TIMEOUT_MS} -c idle_in_transaction_session_timeout={DATABASE_IDLE_TRANSACTION_TIMEOUT_MS}',
    }
    engine=create_engine(DATABASE_URL,connect_args=connect_args,pool_pre_ping=True,pool_size=DATABASE_POOL_SIZE,
                         max_overflow=DATABASE_MAX_OVERFLOW,pool_timeout=DATABASE_POOL_TIMEOUT_SECONDS,pool_recycle=1800)
SessionLocal=sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
redis_client=Redis.from_url(REDIS_URL,socket_connect_timeout=2,socket_timeout=2,health_check_interval=30) if REDIS_URL else None
kms_client=OpenBaoTransit(KMS_TRANSIT_URL,KMS_TOKEN,KMS_PII_KEY,KMS_LOOKUP_KEY,timeout=3,require_tls=APP_ENV=='production',ca_file=KMS_CA_FILE,
                          renewal_enabled=KMS_TOKEN_RENEWAL_ENABLED,renewal_interval=KMS_TOKEN_RENEWAL_INTERVAL_SECONDS) if KMS_TRANSIT_URL and KMS_TOKEN else None
signer=URLSafeTimedSerializer(SECRET,salt='itclub-admin-session-v1',signer_kwargs={'digest_method':hashlib.sha256,'key_derivation':'hmac'})
export_signer=URLSafeTimedSerializer(SECRET,salt='itclub-private-export-v1',signer_kwargs={'digest_method':hashlib.sha256,'key_derivation':'hmac'})
PRIVATE_DOWNLOAD_URL_TTL_SECONDS=bounded_env_int('PRIVATE_DOWNLOAD_URL_TTL_SECONDS',300,30,900)
init_telemetry(os.getenv('OTEL_SERVICE_NAME','itclub-api'))
instrument_database(engine)

PUBLIC_CACHE_PREFIX='itclub:public:v1'
PUBLIC_SITE_SETTINGS_CACHE_KEY=f'{PUBLIC_CACHE_PREFIX}:site-settings'
PUBLIC_SITE_CONTENT_CACHE_KEY=f'{PUBLIC_CACHE_PREFIX}:site-content'
def public_cache_get(key):
    if redis_client is None:
        record_cache_lookup('public','miss')
        return None
    try: cached=redis_client.get(key)
    except RedisError:
        record_cache_lookup('public','error')
        return None
    if cached is None:
        record_cache_lookup('public','miss')
        return None
    record_cache_lookup('public','hit')
    try: return json.loads(cached)
    except (TypeError,ValueError):
        try: redis_client.delete(key)
        except RedisError: pass
        return None
def public_cache_set(key,value,ttl):
    if redis_client is None: return
    try: redis_client.set(key,json.dumps(value,separators=(',',':'),ensure_ascii=False),ex=ttl)
    except RedisError: pass
def invalidate_public_cache_keys(*keys):
    if redis_client is None or not keys: return
    try: redis_client.delete(*keys)
    except RedisError: pass
def invalidate_public_events_cache():
    invalidate_public_cache_keys(*(f'{PUBLIC_CACHE_PREFIX}:events:{limit}' for limit in range(1,51)))
def public_collection_cache_key(kind):
    return f'{PUBLIC_CACHE_PREFIX}:{kind}'
def public_content_cache_key(slug):
    slug_hash=hashlib.sha256(slug.encode('utf-8')).hexdigest()
    return f'{PUBLIC_CACHE_PREFIX}:content:{slug_hash}'
def invalidate_public_record_cache(kind,*content_slugs):
    if kind=='event': invalidate_public_events_cache()
    elif kind=='team': invalidate_public_cache_keys(public_collection_cache_key(kind))
    elif kind=='content':
        invalidate_public_cache_keys(*(public_content_cache_key(slug) for slug in set(content_slugs) if isinstance(slug,str) and slug))

def db():
    s=SessionLocal()
    try: yield s
    finally: s.close()
PRIVATE_RECORD_KINDS={'membership','registration','contact','member'}
def record_aad(record,field):
    return f'itclub-record-v1:{record.public_id}:{field}'
def record_plaintext_values(record):
    return {'name':record.name or '','email':record.email or '',
            'payload':record.payload if isinstance(record.payload,dict) else {}}
def encrypt_record_values(record,values):
    if kms_client is None: raise HTTPException(503,'Protected records are temporarily unavailable.')
    if not record.public_id: record.public_id=secrets.token_hex(16).upper()
    payload=json.dumps(values['payload'],ensure_ascii=False,separators=(',',':'),sort_keys=True)
    try:
        return {'format':1,
                'name':kms_client.encrypt(values['name'],'itclub-record-v1:'+record.public_id+':name'),
                'email':kms_client.encrypt(values['email'],'itclub-record-v1:'+record.public_id+':email'),
                'payload':kms_client.encrypt(payload,'itclub-record-v1:'+record.public_id+':payload')}
    except KmsUnavailable:
        raise HTTPException(503,'Protected records are temporarily unavailable.') from None
def decrypt_record_values(record,envelope):
    if kms_client is None or not isinstance(envelope,dict) or envelope.get('format')!=1:
        raise HTTPException(503,'Protected records are temporarily unavailable.')
    try:
        name=kms_client.decrypt(envelope['name'],record_aad(record,'name'))
        email=kms_client.decrypt(envelope['email'],record_aad(record,'email'))
        payload=json.loads(kms_client.decrypt(envelope['payload'],record_aad(record,'payload')))
    except (KmsUnavailable,KeyError,TypeError,ValueError):
        raise HTTPException(503,'Protected records are temporarily unavailable.') from None
    if not isinstance(payload,dict): raise HTTPException(503,'Protected records are temporarily unavailable.')
    return {'name':name,'email':email,'payload':payload}
def email_lookup_value(email):
    normalized=str(email or '').strip().casefold()
    if not PII_FIELD_ENCRYPTION_ENABLED: return normalized
    if kms_client is None: raise HTTPException(503,'Protected records are temporarily unavailable.')
    try: return kms_client.hmac(normalized)
    except KmsUnavailable: raise HTTPException(503,'Protected records are temporarily unavailable.') from None
@event.listens_for(Record,'load')
def decrypt_private_record_on_load(record,_context):
    if record.kind not in PRIVATE_RECORD_KINDS: return
    if record.personal_data_ciphertext:
        values=decrypt_record_values(record,record.personal_data_ciphertext)
        for field,value in values.items(): set_committed_value(record,field,value)
    elif PII_FIELD_ENCRYPTION_ENABLED and PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT:
        raise HTTPException(503,'Protected records are temporarily unavailable.')
@event.listens_for(Record,'refresh')
def decrypt_private_record_on_refresh(record,_context,_attrs):
    decrypt_private_record_on_load(record,_context)
def decrypt_private_reply(reply):
    if not reply.body_ciphertext: return
    if kms_client is None: raise HTTPException(503,'Protected records are temporarily unavailable.')
    try: body=kms_client.decrypt(reply.body_ciphertext['body'],f'itclub-contact-reply-v1:{reply.public_id}:body')
    except (KmsUnavailable,KeyError,TypeError,ValueError):
        raise HTTPException(503,'Protected records are temporarily unavailable.') from None
    set_committed_value(reply,'body',body)
@event.listens_for(MessageReply,'load')
def decrypt_private_reply_on_load(reply,_context):
    decrypt_private_reply(reply)
@event.listens_for(MessageReply,'refresh')
def decrypt_private_reply_on_refresh(reply,_context,_attrs):
    decrypt_private_reply(reply)
@event.listens_for(Session,'before_flush')
def encrypt_private_records_before_flush(session,_flush_context,_instances):
    if not PII_FIELD_ENCRYPTION_ENABLED: return
    pending={record for record in session.new.union(session.dirty) if isinstance(record,Record) and record.kind in PRIVATE_RECORD_KINDS}
    replies={reply for reply in session.new.union(session.dirty) if isinstance(reply,MessageReply)}
    if not pending and not replies: return
    values_by_object=session.info.setdefault('encrypted_record_values',{})
    for record in pending:
        values=record_plaintext_values(record)
        envelope=encrypt_record_values(record,values)
        try: lookup_hash=kms_client.hmac((values['email'] or '').strip().casefold())
        except KmsUnavailable: raise HTTPException(503,'Protected records are temporarily unavailable.') from None
        values_by_object[id(record)]=(record,values)
        record.personal_data_ciphertext=envelope
        record.email_lookup_hmac=lookup_hash
        if PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT:
            record.name=''
            record.email=''
            record.payload={}
    if replies and kms_client is None: raise HTTPException(503,'Protected records are temporarily unavailable.')
    encrypted_replies=session.info.setdefault('encrypted_reply_bodies',{})
    for reply in replies:
        if not reply.public_id: reply.public_id=secrets.token_hex(16).upper()
        try:
            ciphertext=kms_client.encrypt(reply.body,f'itclub-contact-reply-v1:{reply.public_id}:body')
        except KmsUnavailable:
            raise HTTPException(503,'Protected records are temporarily unavailable.') from None
        encrypted_replies[id(reply)]=(reply,reply.body)
        reply.body_ciphertext={'body':ciphertext}
        if PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT: reply.body=''
@event.listens_for(Session,'after_flush_postexec')
def restore_private_values_after_flush(session,_flush_context):
    for record,values in session.info.pop('encrypted_record_values',{}).values():
        for field,value in values.items(): set_committed_value(record,field,value)
    for reply,body in session.info.pop('encrypted_reply_bodies',{}).values():
        set_committed_value(reply,'body',body)
def audit_actor(account_id):
    return 'super_admin' if account_id is None else f'account:{account_id}'
_audit_source=ContextVar('itclub_audit_source',default='')
def audit(s,actor,action,resource,rid='',detail='',role=None,page='',commit=True,result='success'):
    if role is None:
        role='super_admin' if actor=='super_admin' else 'anonymous' if actor=='anonymous' else 'unknown'
        if isinstance(actor,str) and actor.startswith('account:'):
            try: account=s.get(RbacAccount,int(actor.partition(':')[2]))
            except ValueError: account=None
            if account: role=account.role
    created_at=datetime.now(timezone.utc)
    source=_audit_source.get()
    safe_detail=redact_audit_detail(detail)
    row=Audit(actor=actor,action=action,resource=resource,resource_id=str(rid),detail=safe_detail,role=role,page=page[:256],source=source,result=result,created_at=created_at)
    if action!='page_view':
        head=s.scalar(select(AuditChainHead).where(AuditChainHead.id==1).with_for_update())
        previous_hash=head.entry_hash if head else AUDIT_CHAIN_GENESIS
        entry=canonical_audit_entry(actor,action,resource,str(rid),safe_detail,role,page[:256],source,result,audit_timestamp_text(created_at))
        row.previous_hash=previous_hash
        row.entry_hash=audit_entry_hash(previous_hash,entry)
        if head: head.entry_hash=row.entry_hash
        else: s.add(AuditChainHead(id=1,entry_hash=row.entry_hash))
    s.add(row)
    if commit: s.commit()

def recycle_item(s,item_type,item_id,label,deleted_by,snapshot=None,deleted_at=None):
    item=RecycleBinItem(item_type=item_type,item_id=str(item_id),label=str(label)[:200],
                        snapshot=snapshot if isinstance(snapshot,dict) else {},deleted_by=deleted_by,
                        deleted_at=deleted_at or datetime.now(timezone.utc))
    s.add(item)
    return item
password_hasher=PasswordHasher(time_cost=3,memory_cost=65536,parallelism=2,hash_len=32,salt_len=16)
def password_hash(pw): return password_hasher.hash(pw)
def legacy_password_hash(pw,salt): return hashlib.pbkdf2_hmac('sha256',pw.encode(),salt,310000).hex()
# Environment-managed credentials are hashed once at startup and are never stored in the database.
_admin_password_digest=password_hash(ADMIN_PASSWORD)
_dummy_password_digest=password_hash(secrets.token_urlsafe(32))
def _verify_argon2(digest,pw):
    try: return password_hasher.verify(digest,pw)
    except (VerificationError,ValueError,TypeError): return False
def valid_admin_password(pw): return _verify_argon2(_admin_password_digest,pw)
def valid_account_password(pw,account):
    digest=account.password_digest
    if isinstance(digest,str) and digest.startswith('$argon2id$'):
        return _verify_argon2(digest,pw)
    try:
        salt=bytes.fromhex(account.password_salt)
        expected=digest.encode('ascii')
        return hmac.compare_digest(legacy_password_hash(pw,salt).encode('ascii'),expected)
    except (AttributeError,UnicodeEncodeError,ValueError,TypeError):
        return False

def account_totp_secret(account):
    if not account.mfa_nonce: return ''
    try: nonce=bytes.fromhex(account.mfa_nonce)
    except (TypeError,ValueError): return ''
    derived=hmac.new(SECRET.encode('utf-8'),b'itclub-admin-totp-v1\0'+nonce,hashlib.sha256).digest()[:20]
    return base64.b32encode(derived).decode('ascii').rstrip('=')

def totp_code_for_counter(secret,counter):
    if not valid_totp_secret(secret): return ''
    key=base64.b32decode(secret+'='*((8-len(secret)%8)%8),casefold=True)
    digest=hmac.new(key,int(counter).to_bytes(8,'big'),hashlib.sha1).digest()
    offset=digest[-1]&0x0f
    value=(int.from_bytes(digest[offset:offset+4],'big')&0x7fffffff)%1_000_000
    return f'{value:06d}'

_used_totp_counters={}
_used_totp_lock=Lock()
def verify_totp_code(secret,code,subject,now=None):
    if not valid_totp_secret(secret) or not isinstance(code,str) or not re.fullmatch(r'\d{6}',code): return False
    current=int((time.time() if now is None else now)//30)
    matching_counter=next((counter for counter in range(max(0,current-1),current+2)
                           if hmac.compare_digest(totp_code_for_counter(secret,counter),code)),None)
    if matching_counter is None: return False
    replay_key=hashlib.sha256(f'{subject}:{matching_counter}'.encode('utf-8')).hexdigest()
    if redis_client is not None:
        try: return bool(redis_client.set(f'itclub:mfa:used:{replay_key}','1',nx=True,ex=90))
        except RedisError: raise HTTPException(503,'MFA verification is temporarily unavailable.')
    with _used_totp_lock:
        previous=_used_totp_counters.get(subject,-1)
        if matching_counter<=previous: return False
        _used_totp_counters[subject]=matching_counter
        return True

def issue_account_totp_setup(account):
    account.mfa_nonce=secrets.token_hex(32)
    secret=account_totp_secret(account)
    label=quote(f'IT Club:{account.username}',safe='')
    issuer=quote('IT Club',safe='')
    return {'secret':secret,'otpauth_uri':f'otpauth://totp/{label}?secret={secret}&issuer={issuer}&algorithm=SHA1&digits=6&period=30'}

ADMIN_PERMISSION_OPTIONS=frozenset({
    'overview:read','content:read','content:create','content:update','content:publish','content:delete',
    'events:read','events:create','events:update','events:delete',
    'submissions:read','submissions:moderate','submissions:delete','media:read','media:upload','media:delete',
    'gallery:read','gallery:upload','gallery:edit','gallery:delete','gallery:publish',
    'members:view','members:create','members:update','members:delete',
})
ADMIN_DEFAULT_PERMISSIONS=frozenset({
    'overview:read','content:read','content:create','content:update',
    'events:read','events:create','events:update',
    'submissions:read','submissions:moderate','media:read','media:upload',
})
MEMBER_PERMISSION_OPTIONS=frozenset({'workspace:read','drafts:read','drafts:create','drafts:update','drafts:delete'})
MEMBER_DEFAULT_PERMISSIONS=frozenset({'workspace:read'})
SUPER_ADMIN_PERMISSION_OPTIONS=ADMIN_PERMISSION_OPTIONS|MEMBER_PERMISSION_OPTIONS|frozenset({'users:manage','roles:manage','security:manage','settings:manage','deployments:manage','team:manage','audit:read'})

@dataclass(frozen=True)
class Principal:
    username:str
    role:str
    permissions:frozenset[str]
    account_id:Optional[int]=None
    acting_as:Optional[dict]=None
    @property
    def is_super_admin(self): return self.role=='super_admin'

def allowed_permissions(role):
    if role=='admin': return ADMIN_PERMISSION_OPTIONS
    if role=='member': return MEMBER_PERMISSION_OPTIONS
    return frozenset()

def default_permissions(role):
    if role=='admin': return ADMIN_DEFAULT_PERMISSIONS
    if role=='member': return MEMBER_DEFAULT_PERMISSIONS
    return frozenset()

def normalized_permissions(role,values):
    if not isinstance(values,(list,tuple,set,frozenset)) or any(not isinstance(value,str) for value in values):
        raise HTTPException(422,'Permissions must be a list of supported permission keys.')
    selected=set(values)
    if len(selected)!=len(values) or not selected.issubset(allowed_permissions(role)):
        raise HTTPException(422,'One or more permissions are outside this role\'s allowed boundary.')
    if role=='member' and selected.intersection({'drafts:create','drafts:update'}) and 'drafts:read' not in selected:
        raise HTTPException(422,'Member draft creation and editing require drafts:read.')
    return sorted(selected)

def has_permission(principal,permission):
    return principal.is_super_admin or permission in principal.permissions

def require_permission(principal,permission):
    if not has_permission(principal,permission): raise HTTPException(403,'Permission denied')

def public_site_file(site_path):
    if site_path=='favicon.ico': site_path='assets/logo.png'
    if '\\' in site_path: return None
    if site_path in PINNED_SINGLE_ASSET_FILES:
        for candidate in PINNED_SINGLE_ASSET_FILES[site_path]:
            path=SITE_ROOT.joinpath(*PurePosixPath(candidate).parts).resolve()
            if path.is_relative_to(SITE_ROOT) and path.is_file(): return path
        return None
    vendor_prefix=None
    vendor_roots=()
    vendor_suffixes=set(STATIC_ASSET_SUFFIXES)
    if site_path.startswith(MONACO_ASSET_PREFIX):
        vendor_prefix=MONACO_ASSET_PREFIX
        vendor_roots=('assets/vendor/monaco/vs','frontend/node_modules/monaco-editor/min/vs')
    elif site_path.startswith(PYODIDE_ASSET_PREFIX):
        vendor_prefix=PYODIDE_ASSET_PREFIX
        vendor_roots=('assets/vendor/pyodide','frontend/node_modules/pyodide')
        vendor_suffixes={'.data','.js','.json','.mjs','.wasm','.zip'}
    elif site_path.startswith(SQLJS_ASSET_PREFIX):
        vendor_prefix=SQLJS_ASSET_PREFIX
        vendor_roots=('assets/vendor/sqljs','frontend/node_modules/sql.js/dist')
        vendor_suffixes={'.js','.wasm'}
    elif site_path.startswith(WEBR_ASSET_PREFIX):
        vendor_prefix=WEBR_ASSET_PREFIX
        vendor_roots=('assets/vendor/webr/0.6.1','frontend/node_modules/webr')
        vendor_suffixes={'.data','.js','.json','.mjs','.wasm'}
    elif site_path.startswith(RUBY_ASSET_PREFIX):
        vendor_prefix=RUBY_ASSET_PREFIX
        vendor_roots=('assets/vendor/ruby/3.4-wasm-wasi/2.11.1','frontend/node_modules/@ruby/3.4-wasm-wasi')
        vendor_suffixes={'.js','.json','.wasm'}
    elif site_path.startswith(RUBY_WASI_ASSET_PREFIX):
        vendor_prefix=RUBY_WASI_ASSET_PREFIX
        vendor_roots=('assets/vendor/ruby/wasm-wasi/2.11.1','frontend/node_modules/@ruby/wasm-wasi')
        vendor_suffixes={'.js','.json'}
    elif site_path.startswith(WASI_SHIM_ASSET_PREFIX):
        vendor_prefix=WASI_SHIM_ASSET_PREFIX
        vendor_roots=('assets/vendor/browser-wasi-shim/0.4.2','frontend/node_modules/@bjorn3/browser_wasi_shim')
        vendor_suffixes={'.js','.json'}
    elif site_path.startswith(PHP_CLI_WASM_ASSET_PREFIX):
        vendor_prefix=PHP_CLI_WASM_ASSET_PREFIX
        vendor_roots=('assets/vendor/php-cli-wasm/0.2.0','frontend/node_modules/php-cli-wasm')
        vendor_suffixes={'.data','.js','.json','.mjs','.wasm'}
    elif site_path.startswith(JAVA_WASM_ASSET_PREFIX):
        vendor_prefix=JAVA_WASM_ASSET_PREFIX
        vendor_roots=('assets/vendor/java-wasm/0.1.0',)
        vendor_suffixes={'.bin','.js','.wasm'}
    elif site_path.startswith(CLANG_WASM_ASSET_PREFIX):
        vendor_prefix=CLANG_WASM_ASSET_PREFIX
        vendor_roots=('assets/vendor/yowasp-clang/21.1.4-3','frontend/node_modules/@yowasp/clang')
        vendor_suffixes={'.bin','.js','.json','.mjs','.tar','.wasm'}
    if vendor_prefix:
        vendor_relative=PurePosixPath(site_path[len(vendor_prefix):])
        if (not vendor_relative.parts or any(part in {'','..','.'} or part.startswith('.') for part in vendor_relative.parts)
                or vendor_relative.suffix.lower() not in vendor_suffixes or vendor_relative.suffix.lower()=='.map'):
            return None
        for root in vendor_roots:
            resolved_root=SITE_ROOT.joinpath(*PurePosixPath(root).parts).resolve()
            path=resolved_root.joinpath(*vendor_relative.parts).resolve()
            if resolved_root.is_relative_to(SITE_ROOT) and path.is_relative_to(resolved_root) and path.is_file(): return path
        return None
    relative=PurePosixPath(site_path)
    if relative.is_absolute() or any(part in {'','..','.'} for part in relative.parts): return None
    if any(part.startswith('.') for part in relative.parts): return None
    if relative.suffix.lower()=='.map': return None
    parts=relative.parts
    if len(parts)==1 and parts[0] in PUBLIC_SITE_FILES: pass
    elif parts and parts[0] in PUBLIC_SITE_DIRECTORIES: pass
    else: return None
    path=SITE_ROOT.joinpath(*parts).resolve()
    if not path.is_relative_to(SITE_ROOT): return None
    if path.is_dir(): path=path/'index.html'
    return path if path.is_file() else None

def current_admin(request:Request,s:Session=Depends(db)):
    token=request.cookies.get('itclub_admin')
    if not token: raise HTTPException(401,'Authentication required')
    try: data=signer.loads(token,max_age=60*60*8)
    except (BadSignature,SignatureExpired): raise HTTPException(401,'Session expired')
    digest=hashlib.sha256(token.encode()).hexdigest()
    now=datetime.now(timezone.utc)
    query=select(AdminSession).where(AdminSession.token_hash==digest,AdminSession.revoked.is_(False))
    if request.url.path=='/api/auth/refresh': query=query.with_for_update()
    row=s.scalar(query)
    if not row:
        family_id=data.get('session_family')
        generation=data.get('session_generation')
        if isinstance(family_id,str) and isinstance(generation,int) and not isinstance(generation,bool):
            family_query=select(AdminSession).where(AdminSession.family_id==family_id)
            if request.url.path=='/api/auth/refresh': family_query=family_query.with_for_update()
            family=s.scalar(family_query)
            if family and not family.revoked:
                rotated_at=family.rotated_at
                if rotated_at and rotated_at.tzinfo is None: rotated_at=rotated_at.replace(tzinfo=timezone.utc)
                concurrent=(generation==family.generation-1 and family.previous_token_hash
                            and hmac.compare_digest(family.previous_token_hash,digest) and rotated_at
                            and now-rotated_at<=timedelta(seconds=SESSION_ROTATION_GRACE_SECONDS))
                if concurrent:
                    row=family
                elif generation<family.generation:
                    family.revoked=True
                    s.commit()
                    raise HTTPException(401,'Session expired')
        else:
            legacy_query=select(AdminSession).where(AdminSession.previous_token_hash==digest,AdminSession.revoked.is_(False))
            legacy=s.scalar(legacy_query)
            if legacy:
                rotated_at=legacy.rotated_at
                if rotated_at and rotated_at.tzinfo is None: rotated_at=rotated_at.replace(tzinfo=timezone.utc)
                if rotated_at and now-rotated_at<=timedelta(seconds=SESSION_ROTATION_GRACE_SECONDS): row=legacy
                else:
                    legacy.revoked=True
                    s.commit()
                    raise HTTPException(401,'Session expired')
    if not row or row.revoked: raise HTTPException(401,'Session expired')
    if row.family_id and data.get('session_family') and (data.get('session_family')!=row.family_id or data.get('session_generation')!=row.generation):
        previous=(data.get('session_family')==row.family_id and data.get('session_generation')==row.generation-1
                  and row.previous_token_hash and hmac.compare_digest(row.previous_token_hash,digest)
                  and row.rotated_at and now-(row.rotated_at.replace(tzinfo=timezone.utc) if row.rotated_at.tzinfo is None else row.rotated_at)
                  <=timedelta(seconds=SESSION_ROTATION_GRACE_SECONDS))
        if not previous:
            if data.get('session_family')==row.family_id and isinstance(data.get('session_generation'),int) and data['session_generation']<row.generation:
                row.revoked=True
                s.commit()
            raise HTTPException(401,'Session expired')
    expires_at=row.expires_at
    if expires_at.tzinfo is None: expires_at=expires_at.replace(tzinfo=timezone.utc)
    if expires_at<now: raise HTTPException(401,'Session expired')
    last_active=row.last_active_at or row.created_at or now
    if last_active.tzinfo is None: last_active=last_active.replace(tzinfo=timezone.utc)
    if now-last_active>=timedelta(minutes=5):
        row.last_active_at=now
        s.commit()
    username=data.get('user')
    if not isinstance(username,str): raise HTTPException(401,'Session expired')
    if hmac.compare_digest(username.encode('utf-8'),ADMIN_USER.encode('utf-8')):
        if row.account_id is not None: raise HTTPException(401,'Session expired')
        if APP_ENV=='production' and data.get('mfa_verified') is not True: raise HTTPException(401,'Session expired')
        acting_as=None
        acting_as_id=data.get('view_as_account_id')
        if isinstance(acting_as_id,int):
            target=s.get(RbacAccount,acting_as_id)
            if target and target.active and target.role=='admin':
                acting_as={'id':target.id,'username':target.username,'role':'admin'}
        return Principal(username=ADMIN_USER,role='super_admin',permissions=SUPER_ADMIN_PERMISSION_OPTIONS,acting_as=acting_as)
    account_id=data.get('account_id')
    if not isinstance(account_id,int) or row.account_id!=account_id: raise HTTPException(401,'Session expired')
    account=s.get(RbacAccount,account_id)
    if not account or not account.active or account.deleted_at is not None or account.username!=username: raise HTTPException(401,'Session expired')
    if account.role=='admin' and APP_ENV=='production':
        expected_mfa_binding=hashlib.sha256(account.mfa_nonce.encode('utf-8')).hexdigest() if account.mfa_nonce else ''
        if not expected_mfa_binding or data.get('mfa_verified') is not True or not hmac.compare_digest(str(data.get('mfa_nonce_hash','')),expected_mfa_binding):
            raise HTTPException(401,'Session expired')
    role_permissions=allowed_permissions(account.role)
    stored_permissions=account.permissions if isinstance(account.permissions,list) else []
    permissions=frozenset(value for value in stored_permissions if isinstance(value,str) and value in role_permissions)
    return Principal(username=account.username,role=account.role,permissions=permissions,account_id=account.id)

app=FastAPI(title='IT Club Management API',version='1.0.0',docs_url=None if APP_ENV=='production' else '/docs',redoc_url=None if APP_ENV=='production' else '/redoc',openapi_url=None if APP_ENV=='production' else '/openapi.json')
app.include_router(create_ghost_terminal_router(cors_origins, allow_loopback_development=APP_ENV=='development'))
app.include_router(code_lab_execution_router)
instrument_fastapi(app)

@app.exception_handler(RequestValidationError)
async def sanitized_validation_error(request:Request,error:RequestValidationError):
    return JSONResponse({'detail':'Request validation failed.'},status_code=422)

MAX_MEDIA_UPLOAD_BYTES=5*1024*1024
MAX_MEDIA_REQUEST_BYTES=MAX_MEDIA_UPLOAD_BYTES+64*1024
MAX_GALLERY_UPLOAD_FILES=10
MAX_GALLERY_REQUEST_BYTES=MAX_GALLERY_UPLOAD_FILES*(MAX_GALLERY_UPLOAD_BYTES+64*1024)
GALLERY_IMAGE_PROCESS_SLOTS=BoundedSemaphore(2)
MAX_API_REQUEST_BYTES=64*1024
MAX_PUBLIC_FORM_REQUEST_BYTES=16*1024
MAX_LOGIN_REQUEST_BYTES=4*1024
MAX_MEMBER_IMPORT_BYTES=2*1024*1024

def scan_uploaded_content(data,max_bytes):
    if not UPLOAD_SCANNING_ENABLED: return
    try: CLAMAV_SCANNER.scan(data,max_bytes)
    except MalwareDetected: raise HTTPException(415,'The upload was rejected by malware scanning.')
    except ScannerUnavailable: raise HTTPException(503,'Malware scanning is temporarily unavailable.')

class MediaRequestSizeLimitMiddleware:
    def __init__(self, app): self.app=app

    async def __call__(self, scope, receive, send):
        path=scope.get('path','')
        is_gallery_upload=bool(re.fullmatch(r'/api/admin/gallery/albums/\d+/photos',path))
        is_media_upload=path=='/api/admin/media'
        is_member_import=path=='/api/admin/members/import'
        if scope['type']!='http' or scope['method']!='POST' or not (is_media_upload or is_gallery_upload or is_member_import):
            await self.app(scope,receive,send)
            return
        maximum_bytes=MAX_MEDIA_REQUEST_BYTES if is_media_upload else MAX_GALLERY_REQUEST_BYTES if is_gallery_upload else MAX_MEMBER_IMPORT_BYTES
        maximum_message='Maximum upload size is 5 MB per file.' if is_media_upload else 'A gallery upload may contain at most 10 images of 5 MB each.' if is_gallery_upload else 'Member CSV upload exceeds 2 MB.'

        content_lengths=[value for name,value in scope.get('headers',[]) if name.lower()==b'content-length']
        if len(content_lengths)>1 or (content_lengths and not re.fullmatch(rb'[0-9]+',content_lengths[0])):
            response=JSONResponse({'detail':'Invalid Content-Length'},status_code=400)
            await response(scope,receive,send)
            return
        if content_lengths:
            declared_length=content_lengths[0].lstrip(b'0') or b'0'
            maximum_length=str(maximum_bytes).encode()
            if len(declared_length)>len(maximum_length) or (len(declared_length)==len(maximum_length) and declared_length>maximum_length):
                response=JSONResponse({'detail':maximum_message},status_code=413)
                await response(scope,receive,send)
                return

        bytes_received=0

        async def receive_with_limit():
            nonlocal bytes_received
            message=await receive()
            if message['type']=='http.request':
                bytes_received+=len(message.get('body',b''))
                if bytes_received>maximum_bytes: raise MediaRequestTooLarge
            return message

        try: await self.app(scope,receive_with_limit,send)
        except MediaRequestTooLarge:
            response=JSONResponse({'detail':maximum_message},status_code=413)
            await response(scope,receive,send)


class MediaRequestTooLarge(Exception): pass

class ApiRequestTooLarge(Exception): pass

def error_response(request,status,detail):
    if 'text/html' in request.headers.get('accept','').lower():
        page=public_site_file('500.html')
        if page: return FileResponse(page,status_code=status,headers={'Cache-Control':'no-store'})
    return JSONResponse({'detail':detail},status_code=status)

class ApiRequestSizeLimitMiddleware:
    def __init__(self, app): self.app=app

    async def __call__(self, scope, receive, send):
        is_gallery_upload=bool(re.fullmatch(r'/api/admin/gallery/albums/\d+/photos',scope.get('path','')))
        is_member_import=scope.get('path')=='/api/admin/members/import'
        if scope['type']!='http' or scope['method'] not in {'POST','PATCH','PUT'} or not scope['path'].startswith('/api/') or scope['path']=='/api/admin/media' or is_gallery_upload or is_member_import:
            await self.app(scope,receive,send)
            return

        path=scope['path']
        limit=MAX_API_REQUEST_BYTES
        if path=='/api/auth/login': limit=MAX_LOGIN_REQUEST_BYTES
        elif path in {'/api/public/memberships','/api/public/registrations','/api/public/selection-check','/api/public/contacts'}:
            limit=MAX_PUBLIC_FORM_REQUEST_BYTES

        content_lengths=[value for name,value in scope.get('headers',[]) if name.lower()==b'content-length']
        if len(content_lengths)>1 or (content_lengths and not re.fullmatch(rb'[0-9]+',content_lengths[0])):
            response=JSONResponse({'detail':'Invalid Content-Length'},status_code=400)
            await response(scope,receive,send)
            return
        if content_lengths:
            declared_length=content_lengths[0].lstrip(b'0') or b'0'
            maximum_length=str(limit).encode()
            if len(declared_length)>len(maximum_length) or (len(declared_length)==len(maximum_length) and declared_length>maximum_length):
                response=JSONResponse({'detail':'Request body exceeds the allowed size'},status_code=413)
                await response(scope,receive,send)
                return

        bytes_received=0

        async def receive_with_limit():
            nonlocal bytes_received
            message=await receive()
            if message['type']=='http.request':
                bytes_received+=len(message.get('body',b''))
                if bytes_received>limit: raise ApiRequestTooLarge
            return message

        try: await self.app(scope,receive_with_limit,send)
        except ApiRequestTooLarge:
            response=JSONResponse({'detail':'Request body exceeds the allowed size'},status_code=413)
            await response(scope,receive,send)


app.add_middleware(MediaRequestSizeLimitMiddleware)
app.add_middleware(ApiRequestSizeLimitMiddleware)
app.add_middleware(PublicAssetCompressionMiddleware)

class AdminAccessGateMiddleware:
    def __init__(self,app): self.app=app
    async def __call__(self,scope,receive,send):
        path=scope.get('path','')
        gated_prefixes=('/api/auth','/api/admin','/api/super-admin','/api/member')
        guarded=(path=='/admin' or path.startswith('/admin/') or any(path==prefix or path.startswith(prefix+'/') for prefix in gated_prefixes))
        if not ADMIN_GATE_ENABLED or scope.get('type')!='http' or not guarded or scope.get('method')=='OPTIONS':
            await self.app(scope,receive,send)
            return
        values=[value for name,value in scope.get('headers',[]) if name.lower()==b'x-itclub-admin-gate']
        try: provided=values[0].decode('ascii') if len(values)==1 else ''
        except UnicodeDecodeError: provided=''
        if not hmac.compare_digest(provided,ADMIN_GATE_TOKEN):
            response=JSONResponse({'detail':'Admin access gate required.'},status_code=403,headers={'Cache-Control':'private, no-store'})
            await response(scope,receive,send)
            return
        await self.app(scope,receive,send)

class AuditSourceMiddleware:
    def __init__(self,app): self.app=app
    async def __call__(self,scope,receive,send):
        if scope.get('type')!='http':
            await self.app(scope,receive,send)
            return
        address=(scope.get('client') or ('',0))[0]
        source=hmac.new(SECRET.encode('utf-8'),b'itclub-audit-source-v1\0'+str(address).encode('utf-8'),hashlib.sha256).hexdigest() if address else ''
        context_token=_audit_source.set(source)
        try: await self.app(scope,receive,send)
        finally: _audit_source.reset(context_token)

class RateLimiter:
    def __init__(self,redis_backend=None):
        self.redis_backend=redis_backend
        self._requests=OrderedDict()
        self._login_backoff=OrderedDict()
        self._lock=Lock()
    def retry_after(self,key,limit,window_seconds):
        if self.redis_backend is not None:
            address,scope=key
            address_hash=hashlib.sha256(address.encode()).hexdigest()
            redis_key=f'itclub:rate:{scope}:{address_hash}'
            retry=self.redis_backend.eval(_REDIS_RATE_LIMIT_SCRIPT,1,redis_key,int(window_seconds*1000),limit,uuid4().hex)
            return int(retry) or None
        now=time.monotonic()
        with self._lock:
            timestamps=self._requests.get(key)
            if timestamps is None:
                if len(self._requests)>=10000: self._requests.popitem(last=False)
                timestamps=deque(); self._requests[key]=timestamps
            else: self._requests.move_to_end(key)
            while timestamps and now-timestamps[0]>=window_seconds: timestamps.popleft()
            if len(timestamps)>=limit: return max(1,math.ceil(window_seconds-(now-timestamps[0])))
            timestamps.append(now)
            return None
    @staticmethod
    def _login_backoff_keys(identity):
        identity_hash=hashlib.sha256(identity.encode('utf-8')).hexdigest()
        prefix=f'itclub:login-backoff:{identity_hash}'
        return f'{prefix}:attempts',f'{prefix}:blocked'
    def login_backoff_retry_after(self,identity):
        attempts_key,blocked_key=self._login_backoff_keys(identity)
        if self.redis_backend is not None:
            remaining=self.redis_backend.pttl(blocked_key)
            return max(1,math.ceil(remaining/1000)) if remaining>0 else None
        now=time.monotonic()
        with self._lock:
            entry=self._login_backoff.get(identity)
            if not entry: return None
            attempts,expires_at,blocked_until=entry
            if expires_at<=now:
                self._login_backoff.pop(identity,None)
                return None
            if blocked_until>now: return max(1,math.ceil(blocked_until-now))
            return None
    def note_login_failure(self,identity):
        attempts_key,blocked_key=self._login_backoff_keys(identity)
        if self.redis_backend is not None:
            return int(self.redis_backend.eval(_REDIS_LOGIN_BACKOFF_SCRIPT,2,attempts_key,blocked_key,900,3,2,60)) or None
        now=time.monotonic()
        with self._lock:
            entry=self._login_backoff.get(identity)
            attempts=entry[0]+1 if entry and entry[1]>now else 1
            if len(self._login_backoff)>=10000 and identity not in self._login_backoff:
                self._login_backoff.popitem(last=False)
            delay=min(60,2**min(6,max(0,attempts-2))) if attempts>=3 else 0
            self._login_backoff[identity]=(attempts,now+900,now+delay if delay else 0)
            return delay or None
    def clear_login_backoff(self,identity):
        attempts_key,blocked_key=self._login_backoff_keys(identity)
        if self.redis_backend is not None:
            self.redis_backend.delete(attempts_key,blocked_key)
        else:
            with self._lock: self._login_backoff.pop(identity,None)

_REDIS_LOGIN_BACKOFF_SCRIPT="""
local attempts = redis.call('INCR', KEYS[1])
if attempts == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
if attempts < tonumber(ARGV[2]) then return 0 end
local exponent = math.min(6, attempts - tonumber(ARGV[2]) + 1)
local delay = math.min(tonumber(ARGV[4]), tonumber(ARGV[3]) * (2 ^ exponent))
redis.call('SET', KEYS[2], '1', 'EX', delay)
return delay
"""

_REDIS_RATE_LIMIT_SCRIPT="""
local now = redis.call('TIME')
local now_ms = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)
local window_ms = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now_ms - window_ms)
if redis.call('ZCARD', KEYS[1]) >= limit then
    local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
    return math.max(1, math.ceil((tonumber(oldest[2]) + window_ms - now_ms) / 1000))
end
redis.call('ZADD', KEYS[1], now_ms, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window_ms)
return 0
"""

rate_limiter=RateLimiter(redis_client)
API_RATE_LIMIT=10000 if APP_ENV=='test' else bounded_env_int('API_RATE_LIMIT',600,1,100000)
API_RATE_WINDOW_SECONDS=bounded_env_int('API_RATE_WINDOW_SECONDS',60,1,3600)

class ApiRateLimitMiddleware:
    def __init__(self,app): self.app=app
    async def __call__(self,scope,receive,send):
        if scope['type']!='http' or scope['method']=='OPTIONS' or not scope.get('path','').startswith('/api/'):
            await self.app(scope,receive,send)
            return
        address=(scope.get('client') or ('unknown',0))[0]
        try: retry=rate_limiter.retry_after((address,'api-global'),API_RATE_LIMIT,API_RATE_WINDOW_SECONDS)
        except RedisError:
            response=JSONResponse({'detail':'Rate limiting is temporarily unavailable.'},status_code=503)
            await response(scope,receive,send)
            return
        if retry is not None:
            response=JSONResponse({'detail':'Too many requests. Please try again later.'},status_code=429,headers={'Retry-After':str(retry)})
            await response(scope,receive,send)
            return
        await self.app(scope,receive,send)

app.add_middleware(ApiRateLimitMiddleware)
app.add_middleware(CORSMiddleware,allow_origins=cors_origins,allow_credentials=True,allow_methods=['GET','POST','PUT','PATCH','DELETE'],allow_headers=['Content-Type','X-CSRF-Token'])
app.add_middleware(AdminAccessGateMiddleware)
app.add_middleware(AuditSourceMiddleware)
def rate_limit_dependency(scope,limit,window_seconds):
    def enforce(request:Request):
        address=request.client.host if request.client else 'unknown'
        try:
            retry=rate_limiter.retry_after((address,scope),limit,window_seconds)
        except RedisError:
            raise HTTPException(503,'Rate limiting is temporarily unavailable.')
        if retry is not None: raise HTTPException(429,'Too many requests. Please try again later.',headers={'Retry-After':str(retry)})
    return Depends(enforce)

login_rate_limit=rate_limit_dependency('admin-login',8,900)
public_form_rate_limit=rate_limit_dependency('public-form',bounded_env_int('PUBLIC_FORM_RATE_LIMIT',120,1,100000),bounded_env_int('PUBLIC_FORM_RATE_WINDOW_SECONDS',60,1,3600))
selection_check_rate_limit=rate_limit_dependency('selection-check',bounded_env_int('SELECTION_CHECK_RATE_LIMIT',120,1,100000),bounded_env_int('SELECTION_CHECK_RATE_WINDOW_SECONDS',60,1,3600))
csp_report_rate_limit=rate_limit_dependency('csp-report',60,60)
password_reset_request_rate_limit=rate_limit_dependency('password-reset-request',10,900)
password_reset_redeem_rate_limit=rate_limit_dependency('password-reset-redeem',20,900)

def login_identity_digest(username):
    return hmac.new(SECRET.encode('utf-8'),username.strip().casefold().encode('utf-8'),hashlib.sha256).hexdigest()

def record_failed_login(username,s=None):
    username_digest=login_identity_digest(username)
    try: rate_limiter.note_login_failure(username_digest)
    except RedisError: raise HTTPException(503,'Rate limiting is temporarily unavailable.')
    try: retry=rate_limiter.retry_after((username_digest,'admin-login-failure'),20,900)
    except RedisError: raise HTTPException(503,'Rate limiting is temporarily unavailable.')
    if retry is not None: raise HTTPException(429,'Too many sign-in attempts. Please try again later.',headers={'Retry-After':str(retry)})
    if s is not None: audit(s,'anonymous','failed_login','auth','login',role='anonymous',page='/admin',result='failure')

class StrictRequestModel(BaseModel):
    model_config=ConfigDict(extra='forbid')

class Login(StrictRequestModel): username:str=Field(min_length=1,max_length=80); password:str=Field(min_length=1,max_length=256); totp_code:Optional[str]=Field(default=None,max_length=6)
class AccountCreate(StrictRequestModel):
    username:str=Field(min_length=3,max_length=80,pattern=r'^[A-Za-z0-9][A-Za-z0-9._@-]*$')
    password:str=Field(min_length=14,max_length=256)
    role:Literal['admin','member']
    permissions:Optional[list[str]]=None
class AccountUpdate(StrictRequestModel):
    username:Optional[str]=Field(default=None,min_length=3,max_length=80,pattern=r'^[A-Za-z0-9][A-Za-z0-9._@-]*$')
    role:Optional[Literal['admin','member']]=None
    active:Optional[bool]=None
    permissions:Optional[list[str]]=None
class AccountBulkAction(StrictRequestModel):
    account_ids:list[int]=Field(min_length=1,max_length=100)
    action:Literal['block','unblock','delete']
class PasswordReset(StrictRequestModel): password:str=Field(min_length=14,max_length=256)
class PasswordResetRequest(StrictRequestModel): email:EmailStr
class PasswordResetRedeem(StrictRequestModel): token:str=Field(min_length=40,max_length=128); password:str=Field(min_length=14,max_length=256)
class AuditSelection(StrictRequestModel): ids:Optional[list[int]]=Field(default=None,max_length=500)
class EmptyRecycleBinInput(StrictRequestModel): confirmation:str=Field(min_length=1,max_length=32)
class MemberDraftInput(StrictRequestModel): title:str=Field(min_length=1,max_length=160); data:dict=Field(default_factory=dict)
class ContactReplyInput(StrictRequestModel): body:str=Field(min_length=1,max_length=5000)
class MemberProfileInput(StrictRequestModel):
    full_name:str=Field(min_length=2,max_length=160)
    email:EmailStr
    phone:str=Field(default='',max_length=30)
    category:str=Field(default='student',min_length=1,max_length=64)
    department:str=Field(default='',max_length=120)
    class_name:str=Field(default='',max_length=80)
    section:str=Field(default='',max_length=80)
    stream:str=Field(default='',max_length=80)
    joining_date:Optional[date]=None
    status:Literal['active','inactive','suspended']='active'
    notes:str=Field(default='',max_length=2000)
class MemberProfileUpdate(StrictRequestModel):
    full_name:Optional[str]=Field(default=None,min_length=2,max_length=160)
    email:Optional[EmailStr]=None
    phone:Optional[str]=Field(default=None,max_length=30)
    category:Optional[str]=Field(default=None,min_length=1,max_length=64)
    department:Optional[str]=Field(default=None,max_length=120)
    class_name:Optional[str]=Field(default=None,max_length=80)
    section:Optional[str]=Field(default=None,max_length=80)
    stream:Optional[str]=Field(default=None,max_length=80)
    joining_date:Optional[date]=None
    status:Optional[Literal['active','inactive','suspended']]=None
    notes:Optional[str]=Field(default=None,max_length=2000)
class Submission(StrictRequestModel):
    name:str=Field(min_length=2,max_length=160); email:EmailStr; consent:StrictBool; data:dict=Field(default_factory=dict); website:Optional[str]=Field(default='',max_length=200)
class SelectionCheck(StrictRequestModel):
    reference:str=Field(pattern=r'^(?:[A-Fa-f0-9]{12}|[A-Fa-f0-9]{32})$')
class UpdateRecord(StrictRequestModel): status:Optional[str]=Field(default=None,max_length=32); name:Optional[str]=Field(default=None,min_length=1,max_length=160); data:Optional[dict]=None
class ContentInput(StrictRequestModel): title:str=Field(min_length=1,max_length=160); data:dict=Field(default_factory=dict); status:Optional[str]=Field(default=None,max_length=32)
class SiteSettingsUpdate(StrictRequestModel):
    facebook_url:Optional[str]=Field(default=None,max_length=2048)
    instagram_url:Optional[str]=Field(default=None,max_length=2048)
    discord_url:Optional[str]=Field(default=None,max_length=2048)
    newsletter_url:Optional[str]=Field(default=None,max_length=2048)
class SiteContentInput(StrictRequestModel): content:dict
class GalleryAlbumCreate(StrictRequestModel):
    title:str=Field(min_length=1,max_length=160)
    category:Literal['event','workshop','club-moments']='event'
    description:str=Field(default='',max_length=2000)
    album_date:Optional[date]=None
    sort_order:int=Field(default=0,ge=-10000,le=10000)
class GalleryAlbumUpdate(StrictRequestModel):
    title:Optional[str]=Field(default=None,min_length=1,max_length=160)
    category:Optional[Literal['event','workshop','club-moments']]=None
    description:Optional[str]=Field(default=None,max_length=2000)
    album_date:Optional[date]=None
    sort_order:Optional[int]=Field(default=None,ge=-10000,le=10000)
    cover_photo_id:Optional[int]=None
    published:Optional[bool]=None
class GalleryPhotoUpdate(StrictRequestModel):
    caption:Optional[str]=Field(default=None,max_length=500)
    photo_date:Optional[date]=None
    sort_order:Optional[int]=Field(default=None,ge=-10000,le=10000)
    published:Optional[bool]=None

@app.get('/api/health/live')
def liveness():
    return {'status':'ok','service':'it-club-api'}

@app.get('/api/health')
@app.get('/api/health/ready')
def health(s:Session=Depends(db)):
    try: s.execute(select(1))
    except SQLAlchemyError: raise HTTPException(503,'Service temporarily unavailable')
    if redis_client is not None:
        try: redis_client.ping()
        except RedisError: raise HTTPException(503,'Service temporarily unavailable')
    if PII_FIELD_ENCRYPTION_ENABLED:
        try:
            if kms_client is None or not kms_client.health(): raise HTTPException(503,'Service temporarily unavailable')
        except KmsUnavailable: raise HTTPException(503,'Service temporarily unavailable') from None
    if UPLOAD_SCANNING_ENABLED:
        try:
            if not CLAMAV_SCANNER.health(): raise HTTPException(503,'Service temporarily unavailable')
        except ScannerUnavailable: raise HTTPException(503,'Service temporarily unavailable') from None
    return {'status':'ok','service':'it-club-api'}

@app.get('/')
def api_root():
    homepage=public_site_file('index.html')
    if homepage: return FileResponse(homepage)
    return {
        'service':app.title,
        'message':'The public website is served separately from this API.',
        'health':'/api/health',
        'documentation':app.docs_url,
    }

@app.post('/api/auth/login',dependencies=[login_rate_limit])
def login(body:Login,request:Request,response:Response,s:Session=Depends(db)):
    verify_request_origin(request)
    submitted_username=body.username.strip()
    identity=login_identity_digest(submitted_username)
    try: backoff=rate_limiter.login_backoff_retry_after(identity)
    except RedisError: raise HTTPException(503,'Rate limiting is temporarily unavailable.')
    if backoff is not None:
        raise HTTPException(429,'Too many sign-in attempts. Please try again later.',headers={'Retry-After':str(backoff)})
    account=None
    mfa_verified=False
    if hmac.compare_digest(submitted_username.encode('utf-8'),ADMIN_USER.encode('utf-8')):
        if not valid_admin_password(body.password):
            record_failed_login(submitted_username,s)
            raise HTTPException(401,'Invalid username or password')
        if APP_ENV=='production' and not verify_totp_code(ADMIN_TOTP_SECRET,body.totp_code,f'super-admin:{ADMIN_USER.casefold()}'):
            record_failed_login(submitted_username,s)
            raise HTTPException(401,'Invalid username or password')
        mfa_verified=APP_ENV=='production'
        username=ADMIN_USER
        role='super_admin'
        permissions=SUPER_ADMIN_PERMISSION_OPTIONS
        account_id=None
    else:
        account=s.scalar(select(RbacAccount).where(RbacAccount.username==submitted_username.casefold()))
        if not account or not account.active or account.deleted_at is not None:
            _verify_argon2(_dummy_password_digest,body.password)
            record_failed_login(submitted_username,s)
            raise HTTPException(401,'Invalid username or password')
        if not valid_account_password(body.password,account):
            if not account.password_digest.startswith('$argon2id$'):
                _verify_argon2(_dummy_password_digest,body.password)
            record_failed_login(submitted_username,s)
            raise HTTPException(401,'Invalid username or password')
        if not account.password_digest.startswith('$argon2id$'):
            account.password_salt=''
            account.password_digest=password_hash(body.password)
            s.commit()
        if account.role=='admin' and APP_ENV=='production':
            account_secret=account_totp_secret(account)
            if not account_secret:
                record_failed_login(submitted_username,s)
                raise HTTPException(401,'Invalid username or password')
            if not verify_totp_code(account_secret,body.totp_code,f'admin:{account.id}'):
                record_failed_login(submitted_username,s)
                raise HTTPException(401,'Invalid username or password')
            mfa_verified=True
        username=account.username
        role=account.role
        permissions=frozenset(value for value in (account.permissions or []) if isinstance(value,str) and value in allowed_permissions(role))
        account_id=account.id
    try: rate_limiter.clear_login_backoff(identity)
    except RedisError: raise HTTPException(503,'Rate limiting is temporarily unavailable.')
    now=datetime.now(timezone.utc)
    s.execute(delete(AdminSession).where(or_(AdminSession.revoked.is_(True),AdminSession.expires_at<=now)))
    family_id=uuid4().hex
    claims={'user':username,'account_id':account_id,'nonce':secrets.token_urlsafe(16),'mfa_verified':mfa_verified,
            'session_family':family_id,'session_generation':0}
    if account and account.role=='admin' and account.mfa_nonce:
        claims['mfa_nonce_hash']=hashlib.sha256(account.mfa_nonce.encode('utf-8')).hexdigest()
    token=signer.dumps(claims)
    s.add(AdminSession(token_hash=hashlib.sha256(token.encode()).hexdigest(),family_id=family_id,generation=0,
                       expires_at=now+timedelta(hours=8),account_id=account_id,
                       device_label=admin_session_device_label(request.headers.get('user-agent','')),created_at=now,last_active_at=now)); s.commit()
    response.set_cookie('itclub_admin',token,httponly=True,secure=COOKIE_SECURE,samesite='strict',max_age=28800,path='/')
    response.set_cookie('itclub_csrf',secrets.token_urlsafe(24),httponly=False,secure=COOKIE_SECURE,samesite='strict',max_age=28800,path='/')
    audit(s,audit_actor(account_id),'login','session'); return {'authenticated':True,'username':username,'role':role,'permissions':sorted(permissions),'is_super_admin':role=='super_admin','acting_as':None}

def rotate_session_credential(row,claims,response,now):
    family_id=row.family_id or claims.get('session_family') or uuid4().hex
    generation=max(0,int(row.generation or 0))
    claims['session_family']=family_id
    claims['session_generation']=generation+1
    new_token=signer.dumps(claims)
    row.family_id=family_id
    row.generation=generation+1
    row.previous_token_hash=row.token_hash
    row.rotated_at=now
    row.token_hash=hashlib.sha256(new_token.encode()).hexdigest()
    row.expires_at=now+timedelta(hours=8)
    row.last_active_at=now
    response.set_cookie('itclub_admin',new_token,httponly=True,secure=COOKIE_SECURE,samesite='strict',max_age=28800,path='/')
    return new_token

@app.post('/api/auth/refresh')
def refresh_session(request:Request,response:Response,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    if not SESSION_ROTATION_ENABLED: raise HTTPException(503,'Session rotation is not enabled.')
    token=request.cookies.get('itclub_admin','')
    digest=hashlib.sha256(token.encode()).hexdigest()
    row=s.scalar(select(AdminSession).where(or_(AdminSession.token_hash==digest,AdminSession.previous_token_hash==digest)).with_for_update())
    if not row or row.revoked: raise HTTPException(401,'Session expired')
    if hmac.compare_digest(row.previous_token_hash or '',digest):
        return {'rotated':False,'expires_in':max(0,int((row.expires_at.replace(tzinfo=timezone.utc) if row.expires_at.tzinfo is None else row.expires_at).timestamp()-time.time()))}
    try: claims=signer.loads(token,max_age=60*60*8)
    except (BadSignature,SignatureExpired): raise HTTPException(401,'Session expired')
    rotate_session_credential(row,claims,response,datetime.now(timezone.utc))
    csrf_token=request.cookies.get('itclub_csrf')
    if csrf_token:
        response.set_cookie('itclub_csrf',csrf_token,httponly=False,secure=COOKIE_SECURE,samesite='strict',max_age=28800,path='/')
    s.commit()
    return {'rotated':True,'expires_in':28800}

def password_reset_origin():
    configured=os.getenv('PUBLIC_SITE_URL','').strip()
    if not configured:
        configured=next((origin for origin in cors_origins if origin.startswith('https://' if APP_ENV=='production' else ('https://','http://'))), '')
    try:
        parsed=urlsplit(configured)
        parsed.port
    except ValueError:
        raise RuntimeError('Password-reset site origin is invalid.')
    if (parsed.scheme not in ({'https'} if APP_ENV=='production' else {'http','https'}) or not parsed.netloc
            or not parsed.hostname or parsed.username or parsed.password or parsed.path not in {'','/'}
            or parsed.query or parsed.fragment):
        raise RuntimeError('Password-reset site origin must be a public origin.')
    origin=f'{parsed.scheme}://{parsed.netloc}'
    if APP_ENV=='production' and origin not in cors_origins:
        raise RuntimeError('PUBLIC_SITE_URL must exactly match a configured CORS origin.')
    return origin

def invalidate_pending_password_reset_tokens(s,account_id,now=None):
    now=now or datetime.now(timezone.utc)
    s.execute(update(PasswordResetToken).where(PasswordResetToken.account_id==account_id,
                                               PasswordResetToken.consumed_at.is_(None),
                                               PasswordResetToken.invalidated_at.is_(None)).values(invalidated_at=now))

def deliver_password_reset_email(recipient,token):
    try:
        link=f'{password_reset_origin()}/password-reset.html#token={quote(token,safe="")}'
        send_password_reset_email(recipient,link,SMTP_HOST,SMTP_PORT,SMTP_USERNAME,SMTP_PASSWORD,SMTP_FROM,SMTP_TIMEOUT_SECONDS)
    except Exception as error:
        logging.getLogger(__name__).warning('Password reset email delivery failed (%s).',type(error).__name__)

@app.post('/api/public/password-reset/request',dependencies=[password_reset_request_rate_limit])
def request_password_reset(body:PasswordResetRequest,request:Request,response:Response,background_tasks:BackgroundTasks,s:Session=Depends(db)):
    verify_request_origin(request)
    response.headers['Cache-Control']='private, no-store'
    email=str(body.email).strip().casefold()
    email_digest=login_identity_digest(email)
    try:
        retry=rate_limiter.retry_after((f'password-reset-email:{email_digest}','password-reset-email'),PASSWORD_RESET_EMAIL_LIMIT,900)
    except RedisError:
        raise HTTPException(503,'Password reset is temporarily unavailable.')
    if retry is not None:
        raise HTTPException(429,'Too many password-reset requests. Please try again later.',headers={'Retry-After':str(retry)})
    if PASSWORD_RESET_ENABLED:
        account=s.scalar(select(RbacAccount).where(RbacAccount.username==email,RbacAccount.active.is_(True),
                                                  RbacAccount.deleted_at.is_(None)).with_for_update())
        if account:
            now=datetime.now(timezone.utc)
            s.execute(delete(PasswordResetToken).where(PasswordResetToken.expires_at<=now))
            invalidate_pending_password_reset_tokens(s,account.id,now)
            token=secrets.token_urlsafe(32)
            s.add(PasswordResetToken(account_id=account.id,token_hash=hashlib.sha256(token.encode()).hexdigest(),
                                     issued_at=now,expires_at=now+timedelta(seconds=PASSWORD_RESET_TOKEN_TTL_SECONDS)))
            s.commit()
            background_tasks.add_task(deliver_password_reset_email,account.username,token)
    return {'message':'If an eligible account exists, password-reset instructions will be sent.'}

@app.post('/api/public/password-reset/redeem',dependencies=[password_reset_redeem_rate_limit])
def redeem_password_reset(body:PasswordResetRedeem,request:Request,response:Response,s:Session=Depends(db)):
    verify_request_origin(request)
    response.headers['Cache-Control']='private, no-store'
    now=datetime.now(timezone.utc)
    digest=hashlib.sha256(body.token.encode()).hexdigest()
    reset=s.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash==digest))
    if not reset or reset.consumed_at or reset.invalidated_at:
        raise HTTPException(400,'Reset link is invalid or expired.')
    expires_at=reset.expires_at
    if expires_at.tzinfo is None: expires_at=expires_at.replace(tzinfo=timezone.utc)
    if expires_at<=now:
        raise HTTPException(400,'Reset link is invalid or expired.')
    account=s.scalar(select(RbacAccount).where(RbacAccount.id==reset.account_id).with_for_update())
    if not account or not account.active or account.deleted_at is not None:
        raise HTTPException(400,'Reset link is invalid or expired.')
    reset=s.scalar(select(PasswordResetToken).where(PasswordResetToken.id==reset.id).with_for_update().execution_options(populate_existing=True))
    if not reset or reset.consumed_at or reset.invalidated_at:
        raise HTTPException(400,'Reset link is invalid or expired.')
    expires_at=reset.expires_at
    if expires_at.tzinfo is None: expires_at=expires_at.replace(tzinfo=timezone.utc)
    if expires_at<=now:
        raise HTTPException(400,'Reset link is invalid or expired.')
    reset.consumed_at=now
    account.password_salt=''
    account.password_digest=password_hash(body.password)
    s.execute(update(AdminSession).where(AdminSession.account_id==account.id,AdminSession.revoked.is_(False)).values(revoked=True))
    invalidate_pending_password_reset_tokens(s,account.id,now)
    s.commit()
    audit(s,audit_actor(account.id),'password_reset','account',account.id,role=account.role,page='/password-reset.html')
    return {'message':'Password updated. You can now sign in.'}

@app.post('/api/auth/logout')
def logout(request:Request,response:Response,reason:Literal['logout','lock']=Query(default='logout'),user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    token=request.cookies.get('itclub_admin'); digest=hashlib.sha256(token.encode()).hexdigest()
    row=s.scalar(select(AdminSession).where(or_(AdminSession.token_hash==digest,AdminSession.previous_token_hash==digest)))
    if row: row.revoked=True; s.commit()
    response.delete_cookie('itclub_admin',path='/'); response.delete_cookie('itclub_csrf',path='/')
    actor=audit_actor(user.account_id)
    if reason=='lock':
        audit(s,actor,'lock','session',role=user.role,commit=False)
    audit(s,actor,'logout','session',role=user.role,commit=False)
    s.commit()
    return {'ok':True}
@app.get('/api/auth/me')
def me(user:Principal=Depends(current_admin)):
    return {'username':user.username,'authenticated':True,'role':user.role,'permissions':sorted(user.permissions),'is_super_admin':user.is_super_admin,'acting_as':user.acting_as}

def admin_session_device_label(user_agent):
    raw=(user_agent or '').casefold()
    browser='Browser'
    if 'edg/' in raw: browser='Edge'
    elif 'firefox/' in raw: browser='Firefox'
    elif 'chrome/' in raw and 'chromium/' not in raw: browser='Chrome'
    elif 'safari/' in raw and 'chrome/' not in raw: browser='Safari'
    device='Device'
    if 'android' in raw: device='Android'
    elif 'iphone' in raw or 'ipad' in raw or 'ios' in raw: device='iOS'
    elif 'windows' in raw: device='Windows'
    elif 'macintosh' in raw or 'mac os' in raw: device='Mac'
    elif 'linux' in raw: device='Linux'
    return f'{browser} on {device}'

def serialize_admin_session(row,current_digest):
    return {'id':row.id,'device':row.device_label or 'Unknown device','created_at':audit_timestamp_text(row.created_at),
            'last_active_at':audit_timestamp_text(row.last_active_at),'expires_at':audit_timestamp_text(row.expires_at),
            'current':hmac.compare_digest(row.token_hash,current_digest) or hmac.compare_digest(row.previous_token_hash or '',current_digest)}

@app.get('/api/auth/sessions')
def list_my_sessions(request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    now=datetime.now(timezone.utc)
    token=request.cookies.get('itclub_admin','')
    digest=hashlib.sha256(token.encode()).hexdigest()
    rows=s.scalars(select(AdminSession).where(AdminSession.account_id==user.account_id,AdminSession.revoked.is_(False),AdminSession.expires_at>now).order_by(AdminSession.last_active_at.desc())).all()
    audit(s,audit_actor(user.account_id),'read','session_inventory','self',role=user.role,page='/admin/sessions')
    return [serialize_admin_session(row,digest) for row in rows]

@app.post('/api/auth/sessions/others/revoke')
def revoke_other_sessions(request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    token=request.cookies.get('itclub_admin','')
    digest=hashlib.sha256(token.encode()).hexdigest()
    rows=s.scalars(select(AdminSession).where(AdminSession.account_id==user.account_id,AdminSession.revoked.is_(False))).all()
    revoked=0
    for row in rows:
        if not (hmac.compare_digest(row.token_hash,digest) or hmac.compare_digest(row.previous_token_hash or '',digest)):
            row.revoked=True
            revoked+=1
    audit(s,audit_actor(user.account_id),'revoke','other_sessions',str(revoked),role=user.role,page='/admin/sessions',commit=False)
    s.commit()
    return {'revoked':revoked}

@app.post('/api/auth/sessions/{session_id}/revoke')
def revoke_session(session_id:int,request:Request,response:Response,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    row=s.get(AdminSession,session_id)
    if not row or row.account_id!=user.account_id or row.revoked: raise HTTPException(404,'Session not found')
    current_token=request.cookies.get('itclub_admin','')
    current_digest=hashlib.sha256(current_token.encode()).hexdigest()
    is_current=hmac.compare_digest(row.token_hash,current_digest) or hmac.compare_digest(row.previous_token_hash or '',current_digest)
    row.revoked=True
    audit(s,audit_actor(user.account_id),'revoke','session',row.id,role=user.role,page='/admin/sessions',commit=False)
    s.commit()
    if is_current:
        response.delete_cookie('itclub_admin',path='/')
        response.delete_cookie('itclub_csrf',path='/')
    return {'revoked':True,'current':is_current}

def serialize_account(account):
    permissions=account.permissions if isinstance(account.permissions,list) else []
    permissions=sorted(value for value in permissions if isinstance(value,str) and value in allowed_permissions(account.role))
    return {'id':account.id,'username':account.username,'role':account.role,'active':account.active,
            'permissions':permissions,'mfa_enabled':bool(account.mfa_nonce),'created_by':account.created_by,'created_at':account.created_at.isoformat(),
            'updated_at':account.updated_at.isoformat()}

def ensure_super_admin(principal):
    if not principal.is_super_admin: raise HTTPException(403,'Super Admin access required')

def provided_fields(model):
    fields=getattr(model,'model_fields_set',None)
    return fields if fields is not None else getattr(model,'__fields_set__',set())

def reserve_username(username,s,exclude_id=None):
    normalized=username.strip().casefold()
    if not normalized or hmac.compare_digest(normalized.encode('utf-8'),ADMIN_USER.casefold().encode('utf-8')):
        raise HTTPException(409,'This username is reserved for the Super Admin.')
    query=select(RbacAccount).where(RbacAccount.username==normalized)
    existing=s.scalar(query)
    if existing and existing.id!=exclude_id: raise HTTPException(409,'Username is already in use.')
    return normalized

def rotate_super_admin_session(request,response,s,view_as_account_id=None):
    old_token=request.cookies.get('itclub_admin')
    row=s.scalar(select(AdminSession).where(AdminSession.token_hash==hashlib.sha256(old_token.encode()).hexdigest()).with_for_update())
    if not row or row.account_id is not None: raise HTTPException(401,'Session expired')
    claims={'user':ADMIN_USER,'account_id':None,'nonce':secrets.token_urlsafe(16),'mfa_verified':APP_ENV=='production'}
    if view_as_account_id is not None: claims['view_as_account_id']=view_as_account_id
    rotate_session_credential(row,claims,response,datetime.now(timezone.utc))
    s.commit()

@app.get('/api/super-admin/permissions')
def permission_options(user:Principal=Depends(current_admin)):
    ensure_super_admin(user)
    return {
        'admin':{'assignable':sorted(ADMIN_PERMISSION_OPTIONS),'default':sorted(ADMIN_DEFAULT_PERMISSIONS)},
        'member':{'assignable':sorted(MEMBER_PERMISSION_OPTIONS),'default':sorted(MEMBER_DEFAULT_PERMISSIONS)},
    }

@app.get('/api/super-admin/accounts')
def list_accounts(search:Optional[str]=Query(default=None,max_length=120),role:Optional[Literal['admin','member']]=None,
                  active:Optional[bool]=None,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    filters=[RbacAccount.deleted_at.is_(None)]
    if role: filters.append(RbacAccount.role==role)
    if active is not None: filters.append(RbacAccount.active.is_(active))
    normalized_search=(search or '').strip().casefold()
    if normalized_search:
        escaped_search=normalized_search.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
        filters.append(func.lower(RbacAccount.username).like(f'%{escaped_search}%',escape='\\'))
    return [serialize_account(account) for account in s.scalars(select(RbacAccount).where(*filters).order_by(RbacAccount.created_at.desc(),RbacAccount.id.desc())).all()]

@app.post('/api/super-admin/accounts',status_code=201)
def create_account(body:AccountCreate,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    username=reserve_username(body.username,s)
    permissions=normalized_permissions(body.role,body.permissions if body.permissions is not None else sorted(default_permissions(body.role)))
    account=RbacAccount(username=username,role=body.role,password_salt='',password_digest=password_hash(body.password),
                        active=True,permissions=permissions,created_by=user.username,
                        mfa_nonce=None)
    mfa_setup=issue_account_totp_setup(account) if account.role=='admin' else None
    s.add(account); s.commit(); s.refresh(account)
    audit(s,audit_actor(user.account_id),'create','account',account.id,json.dumps({'role':account.role,'permissions':permissions},separators=(',',':')))
    result=serialize_account(account)
    if mfa_setup: result['mfa_setup']=mfa_setup
    return result

@app.post('/api/super-admin/accounts/bulk')
def bulk_update_accounts(body:AccountBulkAction,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    if len(set(body.account_ids))!=len(body.account_ids): raise HTTPException(422,'Account selections cannot contain duplicates.')
    accounts=s.scalars(select(RbacAccount).where(RbacAccount.id.in_(body.account_ids),RbacAccount.deleted_at.is_(None))).all()
    if len(accounts)!=len(body.account_ids): raise HTTPException(404,'One or more accounts were not found.')
    actor=audit_actor(user.account_id)
    for account in accounts:
        if body.action=='delete':
            soft_delete_account(s,account,user)
            continue
        active=body.action=='unblock'
        if account.active==active: continue
        account.active=active
        if not active:
            invalidate_pending_password_reset_tokens(s,account.id)
            for session in s.scalars(select(AdminSession).where(AdminSession.account_id==account.id)).all(): session.revoked=True
        audit(s,actor,'unblock' if active else 'block','account',account.id,role=user.role,commit=False)
    s.commit()
    return {'updated':len(accounts),'action':body.action}

@app.patch('/api/super-admin/accounts/{account_id}')
def update_account(account_id:int,body:AccountUpdate,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    account=s.get(RbacAccount,account_id)
    if not account or account.deleted_at is not None: raise HTTPException(404,'Account not found')
    fields=provided_fields(body)
    if not fields: raise HTTPException(422,'At least one account field must be provided.')
    changes={}
    next_role=account.role
    role_changed=False
    mfa_setup=None
    if 'username' in fields:
        if body.username is None: raise HTTPException(422,'Username cannot be empty.')
        next_username=reserve_username(body.username,s,account.id)
        if next_username!=account.username: account.username=next_username; changes['username']=next_username
    if 'role' in fields:
        if body.role not in {'admin','member'}: raise HTTPException(422,'Role cannot be empty.')
        next_role=body.role
        if next_role!=account.role:
            account.role=next_role; role_changed=True; changes['role']=next_role
            if next_role=='admin': mfa_setup=issue_account_totp_setup(account)
            else: account.mfa_nonce=None
            for session in s.scalars(select(AdminSession).where(AdminSession.account_id==account.id)).all(): session.revoked=True
    if 'permissions' in fields:
        if body.permissions is None: raise HTTPException(422,'Permissions cannot be null.')
        account.permissions=normalized_permissions(next_role,body.permissions)
        changes['permissions']=account.permissions
    elif role_changed:
        account.permissions=sorted(default_permissions(next_role))
        changes['permissions']=account.permissions
    if 'active' in fields:
        if body.active is None: raise HTTPException(422,'Active state cannot be null.')
        if account.active!=body.active:
            account.active=body.active; changes['active']=body.active
            if not body.active:
                invalidate_pending_password_reset_tokens(s,account.id)
                for session in s.scalars(select(AdminSession).where(AdminSession.account_id==account.id)).all(): session.revoked=True
    if any(key in changes for key in ('username','role')):
        invalidate_pending_password_reset_tokens(s,account.id)
    if not changes: raise HTTPException(422,'The update does not change this account.')
    s.commit()
    audit_changes={key:value for key,value in changes.items() if key!='username'}
    if 'username' in changes: audit_changes['username_changed']=True
    audit_action='block' if changes.get('active') is False else 'unblock' if changes.get('active') is True else 'update'
    audit(s,audit_actor(user.account_id),audit_action,'account',account.id,json.dumps(audit_changes,separators=(',',':')),role=user.role)
    result=serialize_account(account)
    if mfa_setup: result['mfa_setup']=mfa_setup
    return result

@app.post('/api/super-admin/accounts/{account_id}/reset-password')
def reset_account_password(account_id:int,body:PasswordReset,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    account=s.get(RbacAccount,account_id)
    if not account or account.deleted_at is not None: raise HTTPException(404,'Account not found')
    account.password_salt=''; account.password_digest=password_hash(body.password)
    invalidate_pending_password_reset_tokens(s,account.id)
    for session in s.scalars(select(AdminSession).where(AdminSession.account_id==account.id)).all(): session.revoked=True
    s.commit(); audit(s,audit_actor(user.account_id),'reset_password','account',account.id)
    return {'reset':True,'account_id':account.id}

@app.post('/api/super-admin/accounts/{account_id}/reset-mfa')
def reset_account_mfa(account_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    account=s.get(RbacAccount,account_id)
    if not account or account.deleted_at is not None or account.role!='admin': raise HTTPException(404,'Admin account not found')
    setup=issue_account_totp_setup(account)
    invalidate_pending_password_reset_tokens(s,account.id)
    for session in s.scalars(select(AdminSession).where(AdminSession.account_id==account.id)).all(): session.revoked=True
    s.commit(); audit(s,audit_actor(user.account_id),'reset_mfa','account',account.id)
    return {'reset':True,'account_id':account.id,'mfa_setup':setup}

@app.delete('/api/super-admin/accounts/{account_id}')
def delete_account(account_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    account=s.get(RbacAccount,account_id)
    if not account or account.deleted_at is not None: raise HTTPException(404,'Account not found')
    soft_delete_account(s,account,user)
    return {'deleted':True,'account_id':account_id}

def soft_delete_account(s,account,user):
    now=datetime.now(timezone.utc)
    actor=audit_actor(user.account_id)
    previous_active=account.active
    account.active=False
    account.deleted_at=now
    account.deleted_by=actor
    invalidate_pending_password_reset_tokens(s,account.id,now)
    for session in s.scalars(select(AdminSession).where(AdminSession.account_id==account.id)).all():
        session.revoked=True
        session.account_id=None
    drafts=s.scalars(select(MemberDraft).where(MemberDraft.owner_id==account.id,MemberDraft.deleted_at.is_(None))).all()
    for draft in drafts:
        draft.deleted_at=now
        draft.deleted_by=actor
        recycle_item(s,'draft',draft.id,draft.title,actor,{'owner_id':account.id},now)
        audit(s,actor,'delete','member_draft',draft.id,role=user.role,commit=False)
    recycle_item(s,'account',account.id,account.username,actor,{'active':previous_active},now)
    audit(s,actor,'delete','account',account.id,role=user.role,commit=False)
    s.commit()

@app.post('/api/super-admin/impersonate/{account_id}')
def start_admin_view(account_id:int,request:Request,response:Response,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    account=s.get(RbacAccount,account_id)
    if not account or account.role!='admin' or not account.active: raise HTTPException(404,'Active Admin account not found')
    rotate_super_admin_session(request,response,s,account.id)
    audit(s,audit_actor(user.account_id),'start_admin_view','account',account.id)
    return {'username':user.username,'role':'super_admin','is_super_admin':True,'acting_as':{'id':account.id,'username':account.username,'role':'admin'}}

@app.delete('/api/super-admin/impersonate')
def stop_admin_view(request:Request,response:Response,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    account_id=user.acting_as['id'] if user.acting_as else ''
    rotate_super_admin_session(request,response,s)
    if account_id: audit(s,audit_actor(user.account_id),'stop_admin_view','account',account_id)
    return {'username':user.username,'role':'super_admin','is_super_admin':True,'acting_as':None}

@app.get('/api/super-admin/audit')
def super_admin_audit(search:Optional[str]=Query(default=None,max_length=120),action:Optional[str]=Query(default=None,max_length=40),
                      role:Optional[str]=Query(default=None,max_length=16),page_filter:Optional[str]=Query(default=None,max_length=256),
                      user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    filters=[]
    if action: filters.append(Audit.action==action.strip().lower())
    if role: filters.append(Audit.role==role.strip().lower())
    if page_filter: filters.append(Audit.page==page_filter.strip())
    term=(search or '').strip().casefold()
    if term:
        escaped=term.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
        pattern=f'%{escaped}%'
        filters.append(or_(func.lower(Audit.actor).like(pattern,escape='\\'),func.lower(Audit.action).like(pattern,escape='\\'),
                           func.lower(Audit.resource).like(pattern,escape='\\'),func.lower(Audit.resource_id).like(pattern,escape='\\'),
                           func.lower(Audit.page).like(pattern,escape='\\')))
    rows=s.scalars(select(Audit).where(*filters).order_by(Audit.created_at.desc(),Audit.id.desc()).limit(1000)).all()
    return [serialize_audit(row) for row in rows]

def serialize_audit(row):
    return {'id':row.id,'actor':row.actor,'role':row.role,'action':row.action,'resource':row.resource,
            'reference':row.resource_id,'page':row.page,'detail':row.detail,'source':row.source,'result':row.result,
            'entry_hash':row.entry_hash,'created_at':row.created_at.isoformat()}

def build_audit_export(search,user,s):
    filters=[]
    term=(search or '').strip().casefold()
    if term:
        escaped=term.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
        pattern=f'%{escaped}%'
        filters.append(or_(func.lower(Audit.actor).like(pattern,escape='\\'),func.lower(Audit.action).like(pattern,escape='\\'),
                           func.lower(Audit.resource).like(pattern,escape='\\'),func.lower(Audit.resource_id).like(pattern,escape='\\'),
                           func.lower(Audit.page).like(pattern,escape='\\')))
    rows=s.scalars(select(Audit).where(*filters).order_by(Audit.created_at.desc(),Audit.id.desc())).all()
    output=io.StringIO(); writer=csv.writer(output)
    writer.writerow(['time','user','role','action','page','resource','reference','source','result','detail'])
    for row in rows: writer.writerow([csv_safe(value) for value in [row.created_at.isoformat(),row.actor,row.role,row.action,row.page,row.resource,row.resource_id,row.source,row.result,row.detail]])
    audit(s,audit_actor(user.account_id),'export','audit_log','filtered',role=user.role,page='/admin/activity-log')
    return StreamingResponse(iter([output.getvalue()]),media_type='text/csv',headers={'Content-Disposition':'attachment; filename=activity-log.csv','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})

@app.get('/api/super-admin/audit/integrity')
def audit_chain_integrity(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    rows=s.scalars(select(Audit).where(Audit.entry_hash.is_not(None)).order_by(Audit.id)).all()
    expected_previous=AUDIT_CHAIN_GENESIS
    valid=True
    verified_entries=0
    for row in rows:
        entry=canonical_audit_entry(row.actor,row.action,row.resource,row.resource_id,row.detail,row.role,row.page,
                                    row.source,row.result,audit_timestamp_text(row.created_at))
        expected_hash=audit_entry_hash(expected_previous,entry)
        if row.previous_hash!=expected_previous or not hmac.compare_digest(row.entry_hash,expected_hash):
            valid=False
            break
        expected_previous=row.entry_hash
        verified_entries+=1
    head=s.get(AuditChainHead,1)
    if not head or not hmac.compare_digest(head.entry_hash,expected_previous): valid=False
    audit(s,audit_actor(user.account_id),'verify','audit_chain','integrity',role=user.role,page='/admin/activity-log',result='success' if valid else 'failure')
    return {'valid':valid,'verified_entries':verified_entries,'head_hash':expected_previous}

@app.post('/api/super-admin/audit/export/signed-link')
def issue_audit_export_link(request:Request,search:Optional[str]=Query(default=None,max_length=120),user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    claims={'purpose':'audit_export','search':(search or '').strip()[:120],'account_id':user.account_id,'username':user.username,
            'session':hashlib.sha256(request.cookies.get('itclub_admin','').encode()).hexdigest()}
    token=export_signer.dumps(claims)
    audit(s,audit_actor(user.account_id),'issue','signed_export','audit_log',role=user.role,page='/admin/activity-log')
    return {'url':f'/api/super-admin/audit/export/download/{quote(token,safe="")}', 'expires_in':PRIVATE_DOWNLOAD_URL_TTL_SECONDS}

@app.get('/api/super-admin/audit/export/download/{token}')
def download_signed_audit_export(token:str,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    claims=verify_private_download_token(token,'audit_export',user,request)
    search=claims.get('search')
    if not isinstance(search,str) or len(search)>120: raise HTTPException(404,'Download link not found.')
    return build_audit_export(search,user,s)

@app.get('/api/super-admin/audit/export')
def export_activity_log(search:Optional[str]=Query(default=None,max_length=120),user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    return build_audit_export(search,user,s)

@app.post('/api/super-admin/audit/clear')
def clear_activity_log(request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db),body:Optional[AuditSelection]=Body(default=None)):
    ensure_super_admin(user); csrf(request)
    statement=delete(Audit).where(Audit.action=='page_view')
    if body and body.ids is not None: statement=statement.where(Audit.id.in_(body.ids))
    result=s.execute(statement)
    actor=audit_actor(user.account_id)
    audit(s,actor,'clear','audit','',f'{result.rowcount or 0} page-view entries cleared',role=user.role,page='/admin/activity-log',commit=False)
    s.commit()
    remaining=s.scalar(select(func.count()).select_from(Audit)) or 0
    return {'cleared':result.rowcount or 0,'remaining':remaining}

def serialize_recycle_item(item):
    return {'id':item.id,'type':item.item_type,'reference':item.item_id,'label':item.label,
            'deleted_by':item.deleted_by,'deleted_at':item.deleted_at.isoformat()}

def recycle_media_path(filename):
    if not re.fullmatch(r'[0-9a-f]{32}\.(png|jpg|webp)',filename): raise HTTPException(404,'Media not found')
    root=Path(media_root())
    trash=(root/'.recycle').resolve()
    target=(trash/filename).resolve()
    if not trash.is_relative_to(root.resolve()) or target.parent!=trash: raise HTTPException(404,'Media not found')
    return root,trash,target

@app.get('/api/super-admin/recycle-bin')
def list_recycle_bin(search:Optional[str]=Query(default=None,max_length=120),user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    query=select(RecycleBinItem).order_by(RecycleBinItem.deleted_at.desc(),RecycleBinItem.id.desc())
    term=(search or '').strip().casefold()
    if term:
        escaped=term.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
        query=query.where(or_(func.lower(RecycleBinItem.label).like(f'%{escaped}%',escape='\\'),
                              func.lower(RecycleBinItem.item_type).like(f'%{escaped}%',escape='\\')))
    return [serialize_recycle_item(item) for item in s.scalars(query.limit(1000)).all()]

@app.post('/api/super-admin/recycle-bin/empty')
def empty_recycle_bin(body:EmptyRecycleBinInput,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    if body.confirmation!='EMPTY RECYCLE BIN': raise HTTPException(422,'Type EMPTY RECYCLE BIN to confirm permanent deletion.')
    items=s.scalars(select(RecycleBinItem).order_by(RecycleBinItem.id)).all()
    item_order={'draft':0,'record':1,'gallery_photo':2,'media':3,'gallery_album':4,'site-content':5,'site-content-field':5,'account':6}
    items.sort(key=lambda item:(item_order.get(item.item_type,4),item.id))
    media_paths=[]
    for item in items:
        path=purge_recycle_item(s,item)
        if isinstance(path,list): media_paths.extend(path)
        elif path: media_paths.append(path)
    actor=audit_actor(user.account_id)
    audit(s,actor,'clear','recycle_bin','',f'{len(items)} recycle-bin items permanently deleted',role=user.role,page='/admin/recycle-bin',commit=False)
    s.commit()
    for path in media_paths:
        try: os.remove(path)
        except FileNotFoundError: pass
    return {'emptied':len(items)}

@app.post('/api/super-admin/recycle-bin/{item_id}/restore')
def restore_recycle_item(item_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    item=s.get(RecycleBinItem,item_id)
    if not item: raise HTTPException(404,'Recycle-bin item not found')
    actor=audit_actor(user.account_id)
    item_type,item_reference=item.item_type,item.item_id
    media_move=None
    try:
        if item_type=='record':
            record=s.get(Record,int(item.item_id))
            if not record: raise HTTPException(404,'Record no longer exists')
            record.deleted_at=None; record.deleted_by=None
            if record.kind=='registration' and isinstance(record.payload,dict):
                event_id=record.payload.get('event_id')
                email=(record.email or '').strip().casefold()
                email_key=email_lookup_value(email)
                if isinstance(event_id,str) and event_id and email and not s.get(RegistrationEmailGuard,{'email_normalized':email_key,'event_public_id':event_id}):
                    s.add(RegistrationEmailGuard(email_normalized=email_key,event_public_id=event_id))
            invalidate_public_record_cache(record.kind,record.payload.get('slug') if record.kind=='content' and isinstance(record.payload,dict) else None)
        elif item_type=='draft':
            draft=s.get(MemberDraft,int(item.item_id))
            if not draft: raise HTTPException(404,'Draft no longer exists')
            owner=s.get(RbacAccount,draft.owner_id)
            if not owner or owner.deleted_at is not None: raise HTTPException(409,'Restore the owning account first.')
            draft.deleted_at=None; draft.deleted_by=None
        elif item_type=='account':
            account=s.get(RbacAccount,int(item.item_id))
            if not account: raise HTTPException(404,'Account no longer exists')
            snapshot=item.snapshot if isinstance(item.snapshot,dict) else {}
            account.deleted_at=None; account.deleted_by=None
            account.active=snapshot.get('active') if isinstance(snapshot.get('active'),bool) else True
            for draft_item in s.scalars(select(RecycleBinItem).where(RecycleBinItem.item_type=='draft')).all():
                draft_snapshot=draft_item.snapshot if isinstance(draft_item.snapshot,dict) else {}
                if draft_snapshot.get('owner_id')!=account.id: continue
                draft=s.get(MemberDraft,int(draft_item.item_id))
                if draft and draft.deleted_at is not None:
                    draft.deleted_at=None; draft.deleted_by=None
                    s.delete(draft_item)
                    audit(s,actor,'restore','member_draft',draft.id,role=user.role,page='/admin/recycle-bin',commit=False)
        elif item_type in {'site-content','site-content-field'}:
            settings=s.get(SiteSettings,1)
            if not settings: settings=SiteSettings(id=1);s.add(settings)
            content=site_content_values(settings)
            snapshot=item.snapshot if isinstance(item.snapshot,dict) else {}
            assign_site_content_path(content,snapshot.get('path',''),snapshot.get('value'),snapshot.get('index'))
            content=validate_site_content(content)
            settings.site_content=content
            record_content_version(s,'site-settings','1',content_version_snapshot('site-settings',settings),actor)
            invalidate_public_cache_keys(PUBLIC_SITE_CONTENT_CACHE_KEY)
        elif item_type=='media':
            root,trash,trash_path=recycle_media_path(item.item_id)
            active_path=(root/item.item_id).resolve()
            if active_path.parent!=root.resolve() or not trash_path.is_file(): raise HTTPException(404,'Media file no longer exists')
            if active_path.exists(): raise HTTPException(409,'A media file with this name already exists')
            os.replace(str(trash_path),str(active_path))
            media_move=(active_path,trash_path)
        elif item_type=='gallery_photo':
            photo=s.get(GalleryPhoto,int(item.item_id))
            if not photo: raise HTTPException(404,'Gallery photo no longer exists')
            album=s.get(GalleryAlbum,photo.album_id)
            if not album or album.deleted_at is not None: raise HTTPException(409,'Restore the owning Gallery album first.')
            paths=[gallery_file_path(photo.filename),gallery_file_path(photo.thumbnail_filename)]
            if any(not path or not path.is_file() for path in paths): raise HTTPException(404,'Gallery image files are missing.')
            photo.deleted_at=None; photo.deleted_by=None
        elif item_type=='gallery_album':
            album=s.get(GalleryAlbum,int(item.item_id))
            if not album: raise HTTPException(404,'Gallery album no longer exists')
            snapshot=item.snapshot if isinstance(item.snapshot,dict) else {}
            photo_ids=snapshot.get('active_photo_ids',[])
            if not isinstance(photo_ids,list) or any(type(photo_id) is not int for photo_id in photo_ids):
                raise HTTPException(409,'This Gallery album cannot be restored safely.')
            photos=s.scalars(select(GalleryPhoto).where(GalleryPhoto.id.in_(photo_ids),GalleryPhoto.album_id==album.id)).all() if photo_ids else []
            if len(photos)!=len(set(photo_ids)):
                raise HTTPException(409,'One or more Gallery photos are no longer available.')
            files=[gallery_file_path(name) for photo in photos for name in (photo.filename,photo.thumbnail_filename)]
            if any(not path or not path.is_file() for path in files): raise HTTPException(404,'Gallery image files are missing.')
            album.deleted_at=None; album.deleted_by=None
            for photo in photos:
                photo.deleted_at=None; photo.deleted_by=None
        else: raise HTTPException(409,'This recycle-bin item type cannot be restored')
        s.delete(item)
        audit(s,actor,'restore',item_type,item_reference,role=user.role,page='/admin/recycle-bin',commit=False)
        s.commit()
    except IntegrityError:
        s.rollback()
        if media_move and media_move[0].exists(): os.replace(str(media_move[0]),str(media_move[1]))
        raise HTTPException(409,'This item conflicts with existing data and cannot be restored.')
    except Exception:
        s.rollback()
        if media_move and media_move[0].exists(): os.replace(str(media_move[0]),str(media_move[1]))
        raise
    return {'restored':True,'type':item_type,'reference':item_reference}

def purge_recycle_item(s,item):
    item_type,item_id=item.item_type,item.item_id
    media_path=None
    if item_type=='record':
        record=s.get(Record,int(item_id))
        if record:
            data=record.payload if isinstance(record.payload,dict) else {}
            email=(record.email or '').strip().casefold()
            if record.kind=='membership' and email:
                guard=s.get(MembershipEmailGuard,email_lookup_value(email))
                if guard: s.delete(guard)
            if record.kind=='registration':
                event_id=data.get('event_id')
                if isinstance(event_id,str) and event_id and email:
                    guard=s.get(RegistrationEmailGuard,{'email_normalized':email_lookup_value(email),'event_public_id':event_id})
                    if guard: s.delete(guard)
            if record.kind=='member' and email:
                guard=s.get(MemberEmailGuard,email_lookup_value(email))
                if guard: s.delete(guard)
            s.execute(delete(MessageReply).where(MessageReply.record_id==record.id))
            s.execute(delete(ContentVersion).where(ContentVersion.item_type=='record',ContentVersion.item_id.in_([str(record.id),record.public_id])))
            s.delete(record)
    elif item_type=='draft':
        draft=s.get(MemberDraft,int(item_id))
        if draft: s.delete(draft)
    elif item_type=='account':
        account=s.get(RbacAccount,int(item_id))
        if account:
            remaining=s.scalar(select(MemberDraft.id).where(MemberDraft.owner_id==account.id).limit(1))
            if remaining is not None: raise HTTPException(409,'Permanently delete or restore this account\'s drafts first.')
            for session in s.scalars(select(AdminSession).where(AdminSession.account_id==account.id)).all():
                session.revoked=True; session.account_id=None
            s.delete(account)
    elif item_type=='media':
        root,trash,trash_path=recycle_media_path(item_id)
        if trash_path.is_file(): media_path=str(trash_path)
    elif item_type=='gallery_photo':
        photo=s.get(GalleryPhoto,int(item_id))
        if photo:
            media_path=[str(path) for name in (photo.filename,photo.thumbnail_filename)
                        if (path:=gallery_file_path(name)) is not None and path.is_file()]
            album=s.get(GalleryAlbum,photo.album_id)
            if album and album.cover_photo_id==photo.id: album.cover_photo_id=None
            s.delete(photo)
    elif item_type=='gallery_album':
        album=s.get(GalleryAlbum,int(item_id))
        if album:
            photos=s.scalars(select(GalleryPhoto).where(GalleryPhoto.album_id==album.id)).all()
            photo_ids=[photo.id for photo in photos]
            media_path=[str(path) for photo in photos for name in (photo.filename,photo.thumbnail_filename)
                        if (path:=gallery_file_path(name)) is not None and path.is_file()]
            if photo_ids:
                s.execute(delete(RecycleBinItem).where(RecycleBinItem.item_type=='gallery_photo',RecycleBinItem.item_id.in_(map(str,photo_ids))))
            for photo in photos: s.delete(photo)
            s.delete(album)
    elif item_type in {'site-content','site-content-field'}:
        pass
    else: raise HTTPException(409,'This recycle-bin item type cannot be permanently deleted')
    s.delete(item)
    return media_path

@app.delete('/api/super-admin/recycle-bin/{item_id}')
def permanently_delete_recycle_item(item_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    item=s.get(RecycleBinItem,item_id)
    if not item: raise HTTPException(404,'Recycle-bin item not found')
    item_type,item_reference=item.item_type,item.item_id
    media_path=purge_recycle_item(s,item)
    audit(s,audit_actor(user.account_id),'delete_forever',item_type,item_reference,role=user.role,page='/admin/recycle-bin',commit=False)
    s.commit()
    media_paths=media_path if isinstance(media_path,list) else [media_path] if media_path else []
    for path in media_paths:
        try: os.remove(path)
        except FileNotFoundError: pass
    return {'deleted_forever':True,'type':item_type,'reference':item_reference}

@app.get('/api/member/workspace')
def member_workspace(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'workspace:read')
    rows=s.scalars(select(Record).where(Record.kind.in_(['event','content']),Record.status=='published',Record.deleted_at.is_(None)).order_by(Record.updated_at.desc()).limit(200)).all()
    return [{'kind':row.kind,'title':row.name,'status':row.status,'updated_at':row.updated_at.isoformat()} for row in rows]

def serialize_draft(draft):
    return {'id':draft.id,'title':draft.title,'data':draft.payload,'created_at':draft.created_at.isoformat(),'updated_at':draft.updated_at.isoformat()}

@app.get('/api/member/drafts')
def list_member_drafts(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'drafts:read')
    query=select(MemberDraft).where(MemberDraft.deleted_at.is_(None)).order_by(MemberDraft.updated_at.desc())
    if not user.is_super_admin: query=query.where(MemberDraft.owner_id==user.account_id)
    return [serialize_draft(draft) for draft in s.scalars(query.limit(200)).all()]

@app.post('/api/member/drafts',status_code=201)
def create_member_draft(body:MemberDraftInput,request:Request,response:Response,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'drafts:create'); csrf(request)
    if user.account_id is None: raise HTTPException(403,'A member account is required to create an assigned draft.')
    if not body.title.strip(): raise HTTPException(422,'Draft title is required.')
    title=body.title.strip()
    payload=validate_member_draft_data(body.data)
    entry,replay=begin_create_idempotency(request,s,'member:draft:create',{'title':title,'data':payload},user)
    if replay:
        reference=replay_idempotency_result(entry,response,'member_draft')
        try: draft=s.get(MemberDraft,int(reference))
        except (TypeError,ValueError): draft=None
        if not draft or draft.deleted_at is not None or draft.owner_id!=user.account_id:
            raise HTTPException(410,'The original draft result is no longer available.')
        return serialize_draft(draft)
    draft=MemberDraft(owner_id=user.account_id,title=title,payload=payload)
    s.add(draft); s.flush()
    mark_idempotency_result(entry,'member_draft',draft.id,201)
    audit(s,audit_actor(user.account_id),'create','member_draft',draft.id,commit=False)
    s.commit(); s.refresh(draft)
    return serialize_draft(draft)

@app.patch('/api/member/drafts/{draft_id}')
def update_member_draft(draft_id:int,body:MemberDraftInput,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'drafts:update'); csrf(request)
    if not body.title.strip(): raise HTTPException(422,'Draft title is required.')
    query=select(MemberDraft).where(MemberDraft.id==draft_id,MemberDraft.deleted_at.is_(None))
    if not user.is_super_admin: query=query.where(MemberDraft.owner_id==user.account_id)
    draft=s.scalar(query)
    if not draft: raise HTTPException(404,'Draft not found')
    draft.title=body.title.strip(); draft.payload=validate_member_draft_data(body.data); draft.updated_at=datetime.now(timezone.utc)
    s.commit(); audit(s,audit_actor(user.account_id),'update','member_draft',draft.id)
    return serialize_draft(draft)

@app.delete('/api/member/drafts/{draft_id}')
def delete_member_draft(draft_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'drafts:delete'); csrf(request)
    query=select(MemberDraft).where(MemberDraft.id==draft_id,MemberDraft.deleted_at.is_(None))
    if not user.is_super_admin: query=query.where(MemberDraft.owner_id==user.account_id)
    draft=s.scalar(query)
    if not draft: raise HTTPException(404,'Draft not found')
    actor=audit_actor(user.account_id)
    draft.deleted_at=datetime.now(timezone.utc)
    draft.deleted_by=actor
    recycle_item(s,'draft',draft.id,draft.title,actor,{'owner_id':draft.owner_id},draft.deleted_at)
    audit(s,actor,'delete','member_draft',draft.id,role=user.role,commit=False)
    s.commit()
    return {'deleted':True,'recoverable':True}

def verify_request_origin(request:Request):
    origin=request.headers.get('origin')
    if origin and origin in cors_origins: return
    if APP_ENV=='development' and origin and is_local_development_same_origin(request,origin): return
    raise HTTPException(403,'Request origin validation failed.')

def is_local_development_same_origin(request:Request,origin:str):
    try:
        origin_url=urlsplit(origin)
        request_url=urlsplit(str(request.base_url))
        origin_port=origin_url.port
        request_port=request_url.port
        origin_host=(origin_url.hostname or '').lower().rstrip('.')
        request_host=(request_url.hostname or '').lower().rstrip('.')
    except ValueError:
        return False
    if (origin_url.scheme.lower()!='http' or request_url.scheme.lower()!='http'
            or not origin_url.netloc or origin_url.path or origin_url.query or origin_url.fragment
            or origin_url.username or origin_url.password or not origin_host or origin_host!=request_host
            or (origin_port is not None and not 1<=origin_port<=65535)
            or (request_port is not None and not 1<=request_port<=65535)
            or (origin_port or 80)!=(request_port or 80)):
        return False
    try:
        return origin_host=='localhost' or ipaddress.ip_address(origin_host).is_loopback
    except ValueError:
        return False

def csrf(request:Request,cookie_name='itclub_csrf'):
    verify_cookie_csrf(request,cookie_name)

def verify_cookie_csrf(request:Request,cookie_name='itclub_csrf'):
    cookie=request.cookies.get(cookie_name); header=request.headers.get('X-CSRF-Token')
    if not cookie or not header or not hmac.compare_digest(cookie,header): raise HTTPException(403,'CSRF validation failed')
    verify_request_origin(request)
def clean_payload(data):
    try: serialized=json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':'))
    except (TypeError,ValueError,RecursionError): raise HTTPException(422,'Submission must contain valid JSON data')
    if len(serialized)>12000: raise HTTPException(413,'Submission too large')
    return data

PUBLIC_SUBMISSION_FIELDS={
    'membership':{'class','section','stream','phone','interest','portfolio','motivation'},
    'registration':{'class','section','stream','event_id','event'},
    'contact':{'subject','message'},
}
RECORD_DATA_FIELDS={
    'event':{'date','description','summary','location','registration_open','image','order','email','url','link'},
    'team':{'role','bio','group','image','order','email','url','link'},
    'content':{'slug','title','summary','description','announcement','message','image','email','url','link'},
    'member':{'phone','category','department','class','section','stream','joining_date','notes','image'},
}

def validate_allowed_payload(data,allowed,message):
    data=clean_payload(data)
    if not isinstance(data,dict) or set(data)-allowed:
        raise HTTPException(422,message)
    return data

def validate_submission_data(kind,data,allow_internal=False):
    allowed=PUBLIC_SUBMISSION_FIELDS.get(kind)
    if allowed is None: raise HTTPException(422,'This submission type is not supported.')
    if allow_internal: allowed=allowed|{'_privacy_consent'}
    data=validate_allowed_payload(data,allowed,'Submission contains unsupported fields.')
    if '_privacy_consent' in data:
        consent=data['_privacy_consent']
        if (not allow_internal or not isinstance(consent,dict) or set(consent)-{'notice_version','accepted_at'}
                or not isinstance(consent.get('notice_version'),str) or not isinstance(consent.get('accepted_at'),str)):
            raise HTTPException(422,'Submission contains an invalid privacy-consent record.')
    if kind=='registration':
        for field in ('event_id','event'):
            if field in data and not isinstance(data[field],str):
                raise HTTPException(422,'Event ID is invalid.')
    if kind=='registration': data.pop('event',None)
    return data

def validate_member_profile_data(data):
    allowed={'phone','category','department','class','section','stream','joining_date','notes','image'}
    data=validate_allowed_payload(data,allowed,'Member profile contains unsupported fields.')
    limits={'phone':30,'category':64,'department':120,'class':80,'section':80,'stream':80,'joining_date':10,'notes':2000}
    for key,value in data.items():
        if not isinstance(value,str) or len(value)>limits[key] or '\x00' in value:
            raise HTTPException(422,f'Member {key.replace("_"," ")} is invalid or too long.')
        data[key]=value.strip()
    phone=data.get('phone','')
    if phone and (re.search(r'[^0-9+().\-\s]',phone) or not 7<=len(re.sub(r'\D','',phone))<=15):
        raise HTTPException(422,'Member phone number is invalid.')
    if 'joining_date' in data and data['joining_date']:
        try: date.fromisoformat(data['joining_date'])
        except ValueError: raise HTTPException(422,'Member joining date must use YYYY-MM-DD.') from None
    if 'image' in data: data['image']=validate_public_media_reference(data['image'])
    return data

def validate_member_draft_data(data):
    data=validate_allowed_payload(data,{'summary'},'Draft contains unsupported fields.')
    if 'summary' in data and (not isinstance(data['summary'],str) or len(data['summary'])>2000):
        raise HTTPException(422,'Draft summary is invalid or too long.')
    return data

CMS_TEXT_LIMITS={
    'description':2000,'summary':2000,'date':80,'location':120,'role':120,'bio':2000,
    'group':80,'slug':80,'title':160,'announcement':2000,'message':2000,
}
def validate_public_media_reference(value,field='image'):
    if not isinstance(value,str): raise HTTPException(422,'Images must use a public assets path or published media reference.' if field=='image' else f'{field.title()} must be a safe HTTPS URL.')
    value=value.strip()
    if not value: return ''
    if len(value)>2048 or any(ord(character)<32 or character=='\\' for character in value) or value.startswith('//'):
        raise HTTPException(422,f'{field.title()} URL is invalid.')
    if field=='image' and value.startswith('/api/public/media/'):
        filename=value.removeprefix('/api/public/media/')
        if re.fullmatch(r'[0-9a-f]{32}\.(png|jpg|webp)',filename): return value
        raise HTTPException(422,'Published image reference is invalid.')
    try: parsed=urlsplit(value); hostname=(parsed.hostname or '').lower().rstrip('.'); port=parsed.port
    except ValueError: raise HTTPException(422,f'{field.title()} URL is invalid.')
    if parsed.scheme:
        if parsed.scheme.lower()!='https' or not hostname or parsed.username or parsed.password or (port is not None and port!=443):
            raise HTTPException(422,f'{field.title()} must use a safe HTTPS URL.')
        if field=='image': raise HTTPException(422,'Images must use a same-origin public assets path.')
        try: address=ipaddress.ip_address(hostname)
        except ValueError:
            if hostname in {'localhost','localhost.localdomain'} or hostname.endswith(('.localhost','.local')) or not re.fullmatch(r'[a-z0-9.-]+',hostname):
                raise HTTPException(422,f'{field.title()} host is invalid.')
        else:
            if not address.is_global: raise HTTPException(422,f'{field.title()} host must be publicly reachable.')
        return value
    path=value.lstrip('/')
    if value.startswith('/') and not value.startswith('/assets/') or not path.startswith('assets/') or any(part in {'.','..'} for part in path.split('/')) or not re.fullmatch(r'[A-Za-z0-9._/-]+',path):
        raise HTTPException(422,f'{field.title()} must use a public assets path or HTTPS URL.')
    return value

def validate_public_content_data(kind,data):
    allowed=RECORD_DATA_FIELDS.get(kind)
    if allowed is None: raise HTTPException(422,'This website content type is not supported.')
    data=validate_allowed_payload(data,allowed,'Website content contains unsupported fields.')
    for key,value in data.items():
        if isinstance(value,str) and (len(value)>5000 or '\x00' in value): raise HTTPException(422,'A website content field is invalid or too long.')
        if key=='email' and (not isinstance(value,str) or len(value)>254 or '\x00' in value):
            raise HTTPException(422,'Email field is invalid or too long.')
        if key in CMS_TEXT_LIMITS:
            if not isinstance(value,str) or len(value)>CMS_TEXT_LIMITS[key]: raise HTTPException(422,f'{key.replace("_"," ").title()} is invalid or too long.')
            data[key]=value.strip()
    if 'order' in data and (type(data['order']) is not int or not -10000<=data['order']<=10000):
        raise HTTPException(422,'Order must be an integer between -10000 and 10000.')
    if 'registration_open' in data and type(data['registration_open']) is not bool:
        raise HTTPException(422,'Registration open must be true or false.')
    for key in ('image','url','link'):
        if key in data:
            data[key]=validate_public_media_reference(data[key],key)
            if key in {'url','link'} and data[key] and data[key].startswith('assets/'):
                raise HTTPException(422,f'{key.title()} must be an HTTPS URL or a root-relative path.')
    if kind=='content' and 'slug' in data and not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,79}',data['slug']):
        raise HTTPException(422,'Content slug must use lowercase letters, numbers, and hyphens.')
    return data

def safe_public_media_reference(value):
    try: return validate_public_media_reference(value)
    except HTTPException: return ''

SITE_FOOTER_SETTING_KEYS=('facebook_url','instagram_url','discord_url','newsletter_url')
SITE_CONTENT_DEFAULTS={
    'brand':{'name':'IT club','logo':'/assets/logo.png'},
    'navigation':[
        {'label':'Home','href':'index.html','visible':True},
        {'label':'Events','href':'events.html','visible':True},
        {'label':'Code Lab','href':'programs.html','visible':True},
        {'label':'Team','href':'team.html','visible':True},
        {'label':'Results','href':'results.html','visible':True},
        {'label':'Gallery','href':'gallery.html','visible':True},
    ],
    'join_cta':{'label':'Become a Member','href':'join.html'},
    'theme':{'accent':'#38bdf8','accent_secondary':'#8b5cf6','background':'#07090f'},
    'seo':{
        'home':{'title':'IT Club — Building the Next Generation of Builders','description':'Explore CCRC IT Club events, community programs, and membership opportunities in Lalitpur, Nepal.'},
        'events':{'title':'Events — IT club','description':'Find CCRC IT Club workshops, hackathons, CTF competitions, and developer meetups.'},
        'team':{'title':'IT Club Team','description':'Meet the dedicated students leading technology, events, sponsorships, and innovation at IT club.'},
        'join':{'title':'Become a Member — IT club','description':'Apply to join CCRC IT Club and connect with students building software, security, design, and AI projects.'},
        'results':{'title':'Results — IT Club','description':'Verified IT Club competition results, event highlights, and club achievements.'},
        'programs':{'title':'Code Lab — IT Club','description':'Practice Python, JavaScript, and TypeScript in the CCRC IT Club browser-isolated Code Lab.'},
        'community':{'title':'Developer Community — IT club','description':'Join the IT Club developer community to connect, learn, and build together.'},
        'gallery':{'title':'Gallery — IT Club','description':'Browse published photos from CCRC IT Club events, workshops, and club moments.'},
    },
    'pages':{
        'home':{
            'hero_title':'BUILDING THE NEXT GENERATION OF BUILDERS.',
            'hero_summary':'The Premier IT & Software Development Club • Building Real-World Tech & Community',
            'team_title':'Meet Our Core Team','team_link':'View the full team →',
            'team_featured':['Deepshan Bhatta','Christina Poudel','Sarbesh Mishra','Aayush Adhikari','Sonu Mishra'],
            'cta_title':'Ready to Build With Us?',
            'cta_copy':'Check out our upcoming hackathons, developer community, full leadership team, or apply to become a member today.',
            'contact_title':'Contact the IT Club','contact_copy':'Send a message to the club team. Your message will be stored for administrator follow-up.',
        },
        'events':{'hero_title':'Upcoming & Past Events','hero_summary':'Join our hands-on bootcamps, national hackathons, CTF competitions, and developer meetups.','schedule_title':'Event Schedule'},
        'team':{
            'hero_title':'Full IT club Team','hero_summary':'Meet the dedicated students leading technology, events, sponsorships, and innovation at IT club.','section_title':'All Members',
            'members':[
                {'name':'Deepshan Bhatta','role':'President • IT club','group':'BOD','bio':'Official IT club leadership & committee member.','image':'/assets/team/deepshan-bhatta.jpeg','visible':True},
                {'name':'Christina Poudel','role':'Vice President • IT club','group':'BOD','bio':'Official IT club leadership & committee member.','image':'/assets/team/christina-poudel.jpeg','visible':True},
                {'name':'Sarbesh Mishra','role':'Vice President • IT club','group':'BOD','bio':'Official IT club leadership & committee member.','image':'/assets/team/sarbesh-mishra.jpeg','visible':True},
                {'name':'Nirbhick Bhandari','role':'Executive Head • IT club','group':'Executive','bio':'Official IT club leadership & committee member.','image':'/assets/team/nirbhick-bhandari.jpeg','visible':True},
                {'name':'Sakun Senchury','role':'Executive Head • IT club','group':'Executive','bio':'Official IT club leadership & committee member.','image':'/assets/team/sakun-senchury.jpeg','visible':True},
                {'name':'Sonu Mishra','role':'Secretary • IT club','group':'BOD','bio':'Official IT club leadership & committee member.','image':'/assets/team/sonu-mishra.jpeg','visible':True},
                {'name':'Aayush Adhikari','role':'Sponsor Director • IT club','group':'Executive','bio':'Official IT club leadership & committee member.','image':'/assets/team/aayush-adhikari.jpeg','visible':True},
                {'name':'Yogesh Magar','role':'Program Incharge • IT club','group':'Executive','bio':'Official IT club leadership & committee member.','image':'/assets/team/yogesh-magar.jpeg','visible':True},
                {'name':'Rihanna Upreti','role':'Program Incharge • IT club','group':'Executive','bio':'Official IT club leadership & committee member.','image':'/assets/team/rihanna-upreti.jpeg','visible':True},
                {'name':'Kailash Sharma','role':'Program Incharge • IT club','group':'Executive','bio':'Official IT club leadership & committee member.','image':'/assets/team/kailash-sharma.jpeg','visible':True},
                {'name':'Pragyan Adhikari','role':'IT Head • IT club','group':'Tech','bio':'Official IT club leadership & committee member.','image':'/assets/team/pragyan-adhikari.jpeg','visible':True},
                {'name':'Rojan Basnet','role':'IT Head • IT club','group':'Tech','bio':'Official IT club leadership & committee member.','image':'/assets/team/rojan-basnet.jpeg','visible':True},
                {'name':'Durga Paudel','role':'Treasurer • IT club','group':'BOD','bio':'Official IT club leadership & committee member.','image':'/assets/team/durga-paudel.jpeg','visible':True},
                {'name':'Ridip Karki','role':'Advisor • IT club','group':'Advisor','bio':'Official IT club leadership & committee member.','image':'/assets/team/ridip-karki.jpeg','visible':True},
                {'name':'Rishikesh Paudel','role':'Advisor • IT club','group':'Advisor','bio':'Official IT club leadership & committee member.','image':'/assets/team/rishikesh-paudel.jpeg','visible':True},
                {'name':'Pranav Yadav','role':'Advisor • IT club','group':'Advisor','bio':'Official IT club leadership & committee member.','image':'/assets/team/pranav-yadav.jpeg','visible':True},
                {'name':'Smriti Acharya','role':'Content Creator • IT club','group':'Creative','bio':'Official IT club leadership & committee member.','image':'/assets/team/smriti-acharya.jpeg','visible':True},
            ],
        },
        'join':{'hero_title':'Become a Member of IT club','hero_summary':'Join a vibrant community of developers, ethical hackers, designers, and AI builders.','form_title':'Application Form','form_copy':'Please fill in accurate details so our Executive Committee can review your application.','submit_label':'Submit Membership Application'},
        'results':{
            'hero_title':'IT Club Selection Results','hero_summary':'Check your result with the private reference supplied after your membership application.',
            'check_title':'Check your selection','check_copy':'Enter the reference ID from your membership application confirmation.',
            'section_title':'Verified results','section_copy':'Results are shared here once the details have been confirmed by the club team.',
            'empty_title':'No verified results yet','empty_copy':'There are no official results to display right now. Check back for confirmed updates from club events and competitions.',
        },
        'programs':{'hero_title':'IT Club Code Lab','hero_summary':'Practice programming in a browser-local workspace. Python, JavaScript, SQL, HTML, and Java run in the browser; selected additional languages use isolated local Docker containers, never a remote compiler.'},
        'community':{'hero_title':'Developer Community','hero_summary':'Connect, learn, and build with the student developer community at CCRC IT Club.'},
        'gallery':{'hero_title':'Club Gallery','hero_summary':'Moments from our events, workshops, and community.'},
    },
    'footer':{
        'description':'Fostering a culture of innovation and excellence in computer science at CCRC. Join us to transform ideas into reality.',
        'email':'itclub@ccrc.edu.np','location':'CCRC, Balkumari, Kathmandu, Nepal',
        'updates':'Get notified about upcoming events, workshops, and tech news from CCRC IT Club.',
        'copyright':'IT Club. All rights reserved.','builder':'Aditya Kumar Pandey','builder_url':'https://www.instagram.com/aadi_32121/',
        'links':[
            {'label':'Home','href':'index.html','visible':True},
            {'label':'About Us','href':'index.html#about','visible':True},
            {'label':'Events','href':'events.html','visible':True},
            {'label':'Our Team','href':'team.html','visible':True},
            {'label':'Join Club','href':'join.html','visible':True},
            {'label':'Gallery','href':'gallery.html','visible':True},
            {'label':'Privacy','href':'privacy.html','visible':True},
        ],
    },
    'announcements':[],
}

def validate_site_href(value):
    if not isinstance(value,str) or len(value)>2048 or any(ord(char)<32 for char in value): raise HTTPException(422,'Website links must be short, safe URLs.')
    value=value.strip()
    if re.fullmatch(r'/?(?:index|events|programs|team|results|join|community|gallery|privacy)\.html(?:#[A-Za-z0-9_-]+)?',value) or re.fullmatch(r'#[A-Za-z0-9_-]+',value): return value
    try: parsed=urlsplit(value); parsed.port
    except ValueError: raise HTTPException(422,'Website links must be safe HTTPS or internal page URLs.')
    if parsed.scheme=='https' and parsed.hostname and not parsed.username and not parsed.password and not parsed.fragment.startswith('javascript:'): return value
    raise HTTPException(422,'Website links must be safe HTTPS or internal page URLs.')

def validate_site_image(value):
    if not isinstance(value,str) or len(value)>2048: raise HTTPException(422,'Public images must use a supported asset path.')
    if value.startswith('/assets/') or value.startswith('assets/'): return validate_public_media_reference(value,'url')
    if value.startswith('/api/public/media/'): return validate_public_media_reference(value,'url')
    raise HTTPException(422,'Public images must use a supported asset path.')

def ensure_gallery_site_links(content):
    navigation=content.get('navigation')
    if not isinstance(navigation,list):
        navigation=[]
        content['navigation']=navigation
    navigation[:]=[item for item in navigation if not (isinstance(item,dict) and isinstance(item.get('label'),str) and item['label'].strip().casefold()=='projects')]
    nav_link=next((item for item in navigation if isinstance(item,dict) and item.get('href') in {'gallery.html','/gallery.html'}),None)
    if nav_link is None:
        if len(navigation)>=80: navigation.pop()
        navigation.append({'label':'Gallery','href':'gallery.html','visible':True})
    else:
        nav_link.update(label='Gallery',href='gallery.html',visible=True)
    footer=content.get('footer')
    if not isinstance(footer,dict):
        footer={}
        content['footer']=footer
    links=footer.get('links')
    if not isinstance(links,list):
        links=[]
        footer['links']=links
    footer_link=next((item for item in links if isinstance(item,dict) and item.get('href') in {'gallery.html','/gallery.html'}),None)
    if footer_link is None:
        if len(links)>=80: links.pop()
        links.append({'label':'Gallery','href':'gallery.html','visible':True})
    else:
        footer_link.update(label='Gallery',href='gallery.html',visible=True)
    privacy_link=next((item for item in links if isinstance(item,dict) and item.get('href') in {'privacy.html','/privacy.html'}),None)
    if privacy_link is None:
        if len(links)>=80: links.pop()
        links.append({'label':'Privacy','href':'privacy.html','visible':True})
    else:
        privacy_link.update(label='Privacy',href='privacy.html',visible=True)
    return content

def validate_site_content(payload):
    if not isinstance(payload,dict) or len(json.dumps(payload,ensure_ascii=False))>80000: raise HTTPException(422,'Site content must be a JSON object smaller than 80 KB.')
    allowed_top=set(SITE_CONTENT_DEFAULTS)
    if set(payload)-allowed_top: raise HTTPException(422,'Site content contains an unsupported section.')
    def clean(value,template,path):
        if isinstance(template,dict):
            if not isinstance(value,dict) or set(value)-set(template): raise HTTPException(422,'A site-content section has an unsupported shape.')
            return {key:clean(value[key],child,f'{path}.{key}') if key in value else copy.deepcopy(child) for key,child in template.items()}
        if isinstance(template,list):
            if not isinstance(value,list) or len(value)>80: raise HTTPException(422,'Site-content lists may contain at most 80 items.')
            item_template=template[0] if template else None
            if item_template is None and path=='announcements': item_template={'title':'','message':'','href':'','visible':True}
            if item_template is None and value: raise HTTPException(422,'This site-content list cannot contain items.')
            return [clean(item,item_template,f'{path}[]') for item in value]
        if isinstance(template,bool):
            if not isinstance(value,bool): raise HTTPException(422,'Site-content visibility values must be boolean.')
            return value
        if isinstance(template,int):
            if not isinstance(value,int) or isinstance(value,bool): raise HTTPException(422,'Site-content values must use the current field type.')
            return max(-10000,min(10000,value))
        if isinstance(template,str):
            if not isinstance(value,str) or len(value)>5000 or any(ord(char)<32 and char not in '\n\t' for char in value): raise HTTPException(422,'Site text must be plain text with fewer than 5000 characters.')
            value=value.strip()
            if path.endswith('.href') or path=='footer.builder_url':
                if not value and path.startswith('announcements[]'): return ''
                return validate_site_href(value)
            if path.endswith('.logo') or path.endswith('.image'): return validate_site_image(value)
            if path.startswith('theme.') and not re.fullmatch(r'#[0-9a-fA-F]{6}',value): raise HTTPException(422,'Theme colors must be six-digit hexadecimal colors.')
            if path=='footer.email' and value and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',value): raise HTTPException(422,'The footer email address is invalid.')
            return value
        raise HTTPException(422,'Site content contains an unsupported value type.')
    validated={key:clean(payload[key],template,key) if key in payload else copy.deepcopy(template) for key,template in SITE_CONTENT_DEFAULTS.items()}
    for item in validated['announcements']:
        if item['visible'] and not item['title'].strip(): raise HTTPException(422,'Visible announcements need a title.')
    return ensure_gallery_site_links(validated)

def site_content_values(settings):
    if not settings or not isinstance(settings.site_content,dict): content=copy.deepcopy(SITE_CONTENT_DEFAULTS)
    else:
        try: content=validate_site_content(settings.site_content)
        except HTTPException: content=copy.deepcopy(SITE_CONTENT_DEFAULTS)
    results=content.get('pages',{}).get('results',{})
    if results.get('hero_summary')=='Search your full name to see your official IT Club selection result.':
        results['hero_summary']=SITE_CONTENT_DEFAULTS['pages']['results']['hero_summary']
    if results.get('check_copy')=='Enter the full name you used on your membership application.':
        results['check_copy']=SITE_CONTENT_DEFAULTS['pages']['results']['check_copy']
    return content

def content_version_snapshot(item_type,item):
    if item_type=='site-settings': return {'site_content':item.site_content if isinstance(item.site_content,dict) else copy.deepcopy(SITE_CONTENT_DEFAULTS)}
    return {'name':item.name,'status':item.status,'data':item.payload if isinstance(item.payload,dict) else {}}

def record_content_version(s,item_type,item_id,snapshot,edited_by):
    previous=s.scalar(select(func.max(ContentVersion.version)).where(ContentVersion.item_type==item_type,ContentVersion.item_id==str(item_id))) or 0
    s.add(ContentVersion(item_type=item_type,item_id=str(item_id),version=previous+1,snapshot=copy.deepcopy(snapshot),edited_by=edited_by,created_at=datetime.now(timezone.utc)))

def site_content_identity(value):
    if isinstance(value,dict):
        for key in ('slug','href','name','title','label'):
            candidate=value.get(key)
            if isinstance(candidate,str) and candidate.strip(): return key,candidate.strip().casefold()
    return ('value',json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':')))

def removed_site_content(old,new,path=''):
    removed=[]
    if isinstance(old,dict) and isinstance(new,dict):
        for key,value in old.items():
            if key in new: removed.extend(removed_site_content(value,new[key],f'{path}.{key}' if path else key))
    elif isinstance(old,list) and isinstance(new,list):
        retained={site_content_identity(value) for value in new}
        removed.extend({'type':'site-content','path':path,'index':index,'value':copy.deepcopy(value)}
                       for index,value in enumerate(old) if site_content_identity(value) not in retained)
    elif isinstance(old,str) and isinstance(new,str) and old.strip() and not new.strip():
        removed.append({'type':'site-content-field','path':path,'value':old})
    return removed

def record_removed_site_content(s,old,new,actor,role):
    for removed in removed_site_content(old,new):
        item_id=uuid4().hex
        value=removed['value']
        if isinstance(value,dict): label=next((str(value[key]) for key in ('name','title','label','slug') if value.get(key)),removed['path'].split('.')[-1])
        else: label=str(value) if removed['type']=='site-content' else removed['path'].split('.')[-1]
        snapshot={key:value for key,value in removed.items() if key!='type'}
        recycle_item(s,removed['type'],item_id,label,actor,snapshot)
        audit(s,actor,'delete','site_content',item_id,removed['path'],role=role,page='/admin/settings',commit=False)

def assign_site_content_path(content,path,value,index=None):
    parts=path.split('.')
    if not parts or any(not part or part not in SITE_CONTENT_DEFAULTS and not isinstance(content,dict) for part in parts):
        raise HTTPException(409,'This content path cannot be restored safely.')
    target=content
    for part in parts[:-1]:
        if not isinstance(target,dict) or part not in target: raise HTTPException(409,'This content section no longer exists.')
        target=target[part]
    key=parts[-1]
    if not isinstance(target,dict) or key not in target: raise HTTPException(409,'This content field no longer exists.')
    if isinstance(target[key],list):
        if any(site_content_identity(current)==site_content_identity(value) for current in target[key]):
            raise HTTPException(409,'This item is already present in the current website content.')
        insert_at=max(0,min(index if isinstance(index,int) else len(target[key]),len(target[key])))
        target[key].insert(insert_at,value)
    else:
        if target[key] not in ('',None): raise HTTPException(409,'This field has changed since it was deleted.')
        target[key]=value

SITE_FOOTER_ALLOWED_HOSTS={
    'facebook_url':('facebook.com','fb.com'),
    'instagram_url':('instagram.com',),
    'discord_url':('discord.com','discord.gg'),
}
def validate_footer_destination(key,value):
    if not isinstance(value,str): raise HTTPException(422,'Footer destinations must be HTTPS URLs or empty.')
    value=value.strip()
    if not value: return ''
    if len(value)>2048 or any(ord(character)<32 or character=='\\' for character in value):
        raise HTTPException(422,'Footer destination URL is invalid.')
    try:
        parsed=urlsplit(value)
        hostname=(parsed.hostname or '').lower().rstrip('.')
        port=parsed.port
    except ValueError:
        raise HTTPException(422,'Footer destination URL is invalid.')
    if parsed.scheme.lower()!='https' or not hostname or parsed.username or parsed.password or (port is not None and port!=443):
        raise HTTPException(422,'Footer destinations must use a safe HTTPS URL.')
    try:
        address=ipaddress.ip_address(hostname)
    except ValueError:
        if hostname in {'localhost','localhost.localdomain'} or hostname.endswith(('.localhost','.local')) or not re.fullmatch(r'[a-z0-9.-]+',hostname):
            raise HTTPException(422,'Footer destination host is invalid.')
    else:
        if not address.is_global: raise HTTPException(422,'Footer destination host must be publicly reachable.')
    allowed_hosts=SITE_FOOTER_ALLOWED_HOSTS.get(key)
    if allowed_hosts and not any(hostname==host or hostname.endswith('.'+host) for host in allowed_hosts):
        raise HTTPException(422,f'{key.replace("_url", "").title()} destination must use its official domain.')
    return value

def site_settings_values(settings):
    return {key:(getattr(settings,key,'') if settings else '') for key in SITE_FOOTER_SETTING_KEYS}

def public_site_settings_values(settings):
    result={}
    for key,value in site_settings_values(settings).items():
        try:
            safe_value=validate_footer_destination(key,value)
        except HTTPException:
            continue
        if safe_value: result[key]=safe_value
    return result

def require_submission_consent(body):
    if body.consent is not True: raise HTTPException(422,'Consent to the privacy notice is required.')

def submitted_payload(body):
    require_submission_consent(body)
    data=clean_payload(body.data)
    data['_privacy_consent']={'notice_version':PRIVACY_NOTICE_VERSION,'accepted_at':datetime.now(timezone.utc).isoformat()}
    return data

def idempotency_scope(user=None):
    if user is None:
        return 'anonymous'
    if user.account_id is not None:
        return f'account:{user.account_id}'
    username_digest=hmac.new(SECRET.encode('utf-8'),user.username.casefold().encode('utf-8'),hashlib.sha256).hexdigest()
    return f'privileged:{username_digest}'

def begin_create_idempotency(request,s,operation,payload,user=None):
    return begin_idempotency(s,request,operation,idempotency_scope(user),payload,SECRET)

def resolve_idempotent_record(s,entry,response,result_type,kind=None):
    reference=replay_idempotency_result(entry,response,result_type)
    try:
        record=s.get(Record,int(reference))
    except (TypeError,ValueError):
        record=None
    if not record or record.deleted_at is not None or (kind is not None and record.kind!=kind):
        raise HTTPException(410,'The original create result is no longer available.')
    return record

def resolve_idempotent_public_submission(s,entry,response):
    reference=replay_idempotency_result(entry,response,'public_submission')
    try:
        record=s.get(Record,int(reference))
    except (TypeError,ValueError):
        record=None
    if not record: raise HTTPException(410,'The original submission result is no longer available.')
    return public_submission_result(record.public_id)

def public_submission_result(public_id):
    return {'id':public_id,'status':'new','message':'Received successfully. Keep your reference ID.'}

def create_public(kind,body,s,registration_guard=None,idempotency_entry=None):
    data=submitted_payload(body)
    # Apply conservative text bounds before persistence.
    for k,v in data.items():
        if isinstance(v,str) and len(v)>5000: raise HTTPException(422,'A submitted field is too long.')
    name=body.name.strip()
    if len(name)<2: raise HTTPException(422,'Name must contain at least two characters.')
    rec=Record(kind=kind,name=name,email=str(body.email).strip().casefold(),payload=data,status='new')
    s.add(rec)
    if registration_guard:
        s.add(RegistrationEmailGuard(email_normalized=registration_guard[0],event_public_id=registration_guard[1]))
    try:
        s.flush()
        mark_idempotency_result(idempotency_entry,'public_submission',rec.id,200)
        s.commit()
    except IntegrityError:
        s.rollback()
        if registration_guard: raise HTTPException(409,'This email is already registered for this event.')
        raise
    s.refresh(rec)
    return public_submission_result(rec.public_id)
def create_membership_public(body,s,idempotency_entry=None):
    data=submitted_payload(body)
    for value in data.values():
        if isinstance(value,str) and len(value)>5000: raise HTTPException(422,'A submitted field is too long.')
    email=str(body.email).strip().casefold()
    name=body.name.strip()
    if len(name)<2: raise HTTPException(422,'Name must contain at least two characters.')
    record=Record(kind='membership',name=name,email=email,payload=data,status='new')
    try:
        s.add(MembershipEmailGuard(email_normalized=email_lookup_value(email)))
        s.add(record)
        s.flush()
        mark_idempotency_result(idempotency_entry,'public_submission',record.id,200)
        s.commit()
    except IntegrityError:
        s.rollback()
        raise HTTPException(409,'An application has already been submitted for this email address.')
    s.refresh(record)
    return public_submission_result(record.public_id)
def validate_academic_details(data):
    for key in ('class','section','stream'):
        value=data.get(key)
        if not isinstance(value,str) or not value.strip():
            raise HTTPException(422,f'{key.title()} is required')
        if len(value.strip())>80:
            raise HTTPException(422,f'{key.title()} is too long')
    if data['stream'] not in {'Science','Management','Law','Humanities'}:
        raise HTTPException(422,'Stream must be Science, Management, Law, or Humanities')

def reject_honeypot(body):
    if body.website and body.website.strip(): raise HTTPException(400,'Unable to process submission.')

def validate_membership_details(data):
    phone=data.get('phone')
    if not isinstance(phone,str) or not phone.strip() or len(phone.strip())>30 or re.search(r'[^0-9+().\-\s]',phone):
        raise HTTPException(422,'Phone number is invalid.')
    if not 7<=len(re.sub(r'\D','',phone))<=15: raise HTTPException(422,'Phone number is invalid.')
    if data.get('interest') not in {'Web Development','Cybersecurity & CTF','AI / Machine Learning','UI/UX & Graphic Design','Content Creation & Media'}:
        raise HTTPException(422,'Select a valid interest track.')
    motivation=data.get('motivation')
    if not isinstance(motivation,str) or not motivation.strip() or len(motivation)>5000:
        raise HTTPException(422,'Tell us why you want to join the IT Club.')
    portfolio=data.get('portfolio','')
    if portfolio is not None and not isinstance(portfolio,str): raise HTTPException(422,'Portfolio URL is invalid.')
    if isinstance(portfolio,str) and portfolio.strip():
        if len(portfolio)>2048: raise HTTPException(422,'Portfolio URL is invalid.')
        try:
            parsed=urlsplit(portfolio.strip())
            parsed.port
        except ValueError:
            raise HTTPException(422,'Portfolio URL is invalid.')
        if parsed.scheme not in {'http','https'} or not parsed.hostname or parsed.username or parsed.password:
            raise HTTPException(422,'Portfolio URL is invalid.')

def validate_contact_details(data):
    subject=data.get('subject')
    message=data.get('message')
    if not isinstance(subject,str) or not subject.strip() or len(subject.strip())>160:
        raise HTTPException(422,'Subject is required and must be 160 characters or fewer.')
    if not isinstance(message,str) or not message.strip() or len(message)>5000:
        raise HTTPException(422,'Message is required and must be 5000 characters or fewer.')

@app.post('/api/public/memberships',dependencies=[public_form_rate_limit])
def membership(body:Submission,request:Request,response:Response,s:Session=Depends(db)):
    verify_request_origin(request)
    require_submission_consent(body)
    reject_honeypot(body)
    body.data=validate_submission_data('membership',body.data)
    validate_academic_details(body.data)
    validate_membership_details(body.data)
    payload={'name':body.name.strip(),'email':str(body.email).strip().casefold(),'consent':body.consent,'data':body.data}
    entry,replay=begin_create_idempotency(request,s,'public:membership',payload)
    if replay: return resolve_idempotent_public_submission(s,entry,response)
    return create_membership_public(body,s,entry)

@app.post('/api/public/selection-check',dependencies=[selection_check_rate_limit])
def selection_check(body:SelectionCheck,s:Session=Depends(db)):
    record=s.scalar(select(Record).where(Record.kind=='membership',Record.public_id==body.reference.upper(),Record.deleted_at.is_(None)))
    if not record:
        audit(s,'anonymous','selection_check','membership','not_found',role='anonymous',page='/results',result='failure')
        return {'result':'not_found','message':'No matching application was found. Check your reference or contact the IT Club team.'}
    audit(s,'anonymous','selection_check','membership',record.public_id,role='anonymous',page='/results')
    if record.status in {'approved','selected'}:
        return {'result':'selected','message':'You are selected for the IT Club. Congratulations!'}
    if record.status in {'rejected','not_selected'}:
        return {'result':'not_selected','message':'You are not selected for the IT Club at this time.'}
    return {'result':'pending','message':'Your selection result has not been published yet. Please check back later.'}

@app.post('/api/public/registrations',dependencies=[public_form_rate_limit])
def registration(body:Submission,request:Request,response:Response,s:Session=Depends(db)):
    verify_request_origin(request)
    require_submission_consent(body)
    reject_honeypot(body)
    body.data=validate_submission_data('registration',body.data)
    validate_academic_details(body.data)
    event_id=body.data.get('event_id')
    if not isinstance(event_id,str) or not event_id.strip(): raise HTTPException(422,'Event ID is required')
    event_id=event_id.strip().upper()
    body.data={**body.data,'event_id':event_id}
    body.data.pop('event',None)
    payload={'name':body.name.strip(),'email':str(body.email).strip().casefold(),'consent':body.consent,'data':body.data}
    entry,replay=begin_create_idempotency(request,s,'public:registration',payload)
    if replay: return resolve_idempotent_public_submission(s,entry,response)
    event=s.scalar(select(Record).where(Record.kind=='event',Record.public_id==event_id,Record.deleted_at.is_(None)))
    if not event: raise HTTPException(404,'Event not found')
    event_data=event.payload if isinstance(event.payload,dict) else {}
    if event.status!='published' or event_data.get('registration_open') is not True:
        raise HTTPException(409,'This event is not open for registration')
    normalized_email=str(body.email).strip().casefold()
    guard_email=email_lookup_value(normalized_email)
    if s.get(RegistrationEmailGuard,{'email_normalized':guard_email,'event_public_id':event.public_id}):
        raise HTTPException(409,'This email is already registered for this event')
    if not PII_FIELD_ENCRYPTION_ENABLED:
        existing=s.scalars(select(Record).where(Record.kind=='registration',Record.deleted_at.is_(None),func.lower(Record.email)==normalized_email)).all()
        for record in existing:
            previous_data=record.payload if isinstance(record.payload,dict) else {}
            previous_event_id=previous_data.get('event_id')
            if previous_event_id==event.public_id or (not previous_event_id and previous_data.get('event')==event.name):
                raise HTTPException(409,'This email is already registered for this event')
    body.data={**body.data,'event_id':event.public_id}
    return create_public('registration',body,s,registration_guard=(guard_email,event.public_id),idempotency_entry=entry)
@app.post('/api/public/contacts',dependencies=[public_form_rate_limit])
def contact(body:Submission,request:Request,response:Response,s:Session=Depends(db)):
    verify_request_origin(request)
    require_submission_consent(body)
    reject_honeypot(body)
    body.data=validate_submission_data('contact',body.data)
    validate_contact_details(body.data)
    payload={'name':body.name.strip(),'email':str(body.email).strip().casefold(),'consent':body.consent,'data':body.data}
    entry,replay=begin_create_idempotency(request,s,'public:contact',payload)
    if replay: return resolve_idempotent_public_submission(s,entry,response)
    return create_public('contact',body,s,idempotency_entry=entry)
@app.get('/api/public/site-settings')
def public_site_settings(response:Response,s:Session=Depends(db)):
    response.headers['Cache-Control']='no-store'
    cached=public_cache_get(PUBLIC_SITE_SETTINGS_CACHE_KEY)
    if cached is not None: return cached
    values=public_site_settings_values(s.get(SiteSettings,1))
    public_cache_set(PUBLIC_SITE_SETTINGS_CACHE_KEY,values,PUBLIC_SITE_SETTINGS_CACHE_TTL_SECONDS)
    return values

@app.get('/api/public/site-content')
def public_site_content(response:Response,s:Session=Depends(db)):
    response.headers['Cache-Control']='no-store'
    cached=public_cache_get(PUBLIC_SITE_CONTENT_CACHE_KEY)
    if cached is not None: return cached
    content=site_content_values(s.get(SiteSettings,1))
    public_cache_set(PUBLIC_SITE_CONTENT_CACHE_KEY,content,PUBLIC_SITE_SETTINGS_CACHE_TTL_SECONDS)
    return content
@app.get('/api/public/content/{slug}')
def public_content(slug:str,response:Response,s:Session=Depends(db)):
    response.headers['Cache-Control']='public, max-age=30, stale-while-revalidate=60'
    cache_key=public_content_cache_key(slug)
    cached=public_cache_get(cache_key)
    if cached is not None: return cached
    r=s.scalar(select(Record).where(Record.kind=='content',Record.payload['slug'].as_string()==slug,Record.status=='published',Record.deleted_at.is_(None)).order_by(Record.updated_at.desc(),Record.id.desc()).limit(1))
    if not r: raise HTTPException(404,'Content not found')
    payload=r.payload if isinstance(r.payload,dict) else {}
    limits={'title':160,'summary':2000,'description':2000,'announcement':2000,'message':2000}
    values={key:value[:limit] for key,limit in limits.items() if isinstance((value:=payload.get(key)),str)}
    if isinstance(payload.get('image'),str):
        image=safe_public_media_reference(payload['image'])
        if image: values['image']=image
    public_cache_set(cache_key,values,PUBLIC_CONTENT_CACHE_TTL_SECONDS)
    return values

@app.get('/api/public/events')
def public_events(response:Response,limit:int=Query(default=12,ge=1,le=50),s:Session=Depends(db)):
    response.headers['Cache-Control']='public, max-age=30, stale-while-revalidate=60'
    cache_key=f'{PUBLIC_CACHE_PREFIX}:events:{limit}'
    cached=public_cache_get(cache_key)
    if cached is not None: return cached
    rows=s.scalars(select(Record).where(Record.kind=='event',Record.status.in_(['published','completed']),Record.deleted_at.is_(None)).order_by(Record.created_at.desc(),Record.id.desc()).limit(limit)).all()
    events=[]
    for r in rows:
        data=r.payload if isinstance(r.payload,dict) else {}
        description=data.get('description') or data.get('summary')
        events.append({'id':r.public_id,'title':r.name[:160],'description':description[:1000] if isinstance(description,str) else '',
                       'date':data.get('date','')[:80] if isinstance(data.get('date'),str) else '',
                       'location':data.get('location','')[:120] if isinstance(data.get('location'),str) else '',
                       'status':r.status,'registration_open':data.get('registration_open') is True,
                       'image':safe_public_media_reference(data.get('image','')) if isinstance(data.get('image',''),str) else '',
                       'order':data.get('order') if type(data.get('order')) is int else 0})
    events.sort(key=lambda event:(event['order'],event['id']))
    public_cache_set(cache_key,events,PUBLIC_EVENTS_CACHE_TTL_SECONDS)
    return events

def public_collection(kind,limit,s):
    cache_key=public_collection_cache_key(kind)
    cached=public_cache_get(cache_key)
    if cached is not None: return cached[:limit]
    records=s.scalars(select(Record).where(Record.kind==kind,Record.status=='published',Record.deleted_at.is_(None)).order_by(Record.created_at.desc(),Record.id.desc()).limit(100)).all()
    items=[]
    for record in records:
        data=record.payload if isinstance(record.payload,dict) else {}
        item={'id':record.public_id,'title':record.name[:160],
              'image':safe_public_media_reference(data.get('image','')) if isinstance(data.get('image',''),str) else '',
              'order':data.get('order') if type(data.get('order')) is int else 0}
        for key,limit_value in (('role',120),('bio',2000),('group',80)):
            value=data.get(key)
            if isinstance(value,str): item[key]=value[:limit_value]
        items.append(item)
    items.sort(key=lambda item:(item['order'],item['title'].casefold(),item['id']))
    public_cache_set(cache_key,items,PUBLIC_CONTENT_CACHE_TTL_SECONDS)
    return items[:limit]

@app.get('/api/public/team')
def public_team(response:Response,limit:int=Query(default=50,ge=1,le=100),s:Session=Depends(db)):
    response.headers['Cache-Control']='public, max-age=30, stale-while-revalidate=60'
    return public_collection('team',limit,s)

@app.get('/api/super-admin/site-settings')
def get_site_settings(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    return site_settings_values(s.get(SiteSettings,1))

@app.put('/api/super-admin/site-settings')
def update_site_settings(body:SiteSettingsUpdate,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    csrf(request)
    fields=provided_fields(body)
    if not fields: raise HTTPException(422,'At least one footer destination must be provided.')
    validated={key:validate_footer_destination(key,getattr(body,key)) for key in fields}
    settings=s.get(SiteSettings,1)
    if not settings:
        settings=SiteSettings(id=1)
        s.add(settings)
    for key,value in validated.items(): setattr(settings,key,value)
    try:
        s.commit()
    except IntegrityError:
        s.rollback()
        settings=s.get(SiteSettings,1)
        if not settings: raise HTTPException(409,'Site settings changed concurrently; retry the update.')
        for key,value in validated.items(): setattr(settings,key,value)
        s.commit()
    invalidate_public_cache_keys(PUBLIC_SITE_SETTINGS_CACHE_KEY)
    audit(s,audit_actor(user.account_id),'update','site_settings',1,json.dumps({'updated_fields':sorted(validated)},separators=(',',':')),role=user.role,page='/admin/settings')
    return site_settings_values(settings)

@app.get('/api/super-admin/site-content')
def get_site_content(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    return site_content_values(s.get(SiteSettings,1))

@app.put('/api/super-admin/site-content')
def update_site_content(body:SiteContentInput,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    content=validate_site_content(body.content)
    settings=s.get(SiteSettings,1)
    old_content=site_content_values(settings)
    actor=audit_actor(user.account_id)
    record_removed_site_content(s,old_content,content,actor,user.role)
    if not settings:
        settings=SiteSettings(id=1)
        s.add(settings)
    settings.site_content=content
    record_content_version(s,'site-settings','1',content_version_snapshot('site-settings',settings),actor)
    s.commit()
    invalidate_public_cache_keys(PUBLIC_SITE_CONTENT_CACHE_KEY)
    audit(s,audit_actor(user.account_id),'publish','site_content',1,role=user.role,page='/admin/settings')
    return {'content':content,'version':s.scalar(select(func.max(ContentVersion.version)).where(ContentVersion.item_type=='site-settings',ContentVersion.item_id=='1'))}

def serialize_content_version(version):
    return {'id':version.id,'version':version.version,'item_type':version.item_type,'item_id':version.item_id,
            'snapshot':version.snapshot,'edited_by':version.edited_by,'created_at':version.created_at.isoformat()}

@app.get('/api/super-admin/content/{item_type}/{item_id}/versions')
def list_content_versions(item_type:str,item_id:str,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    if item_type=='record':
        record=s.scalar(select(Record).where(Record.public_id==item_id))
        version_item_id=item_id
        if not record:
            try: record=s.get(Record,int(item_id))
            except ValueError: record=None
            if record: version_item_id=str(record.id)
        if not record or record.kind not in {'event','team','content'}: raise HTTPException(404,'Versioned content not found')
    elif item_type=='site-settings' and item_id=='1':
        if not s.get(SiteSettings,1): return []
        version_item_id=item_id
    else: raise HTTPException(404,'Versioned content not found')
    versions=s.scalars(select(ContentVersion).where(ContentVersion.item_type==item_type,ContentVersion.item_id==version_item_id).order_by(ContentVersion.version.desc()).limit(100)).all()
    return [serialize_content_version(version) for version in versions]

@app.post('/api/super-admin/content/{item_type}/{item_id}/versions/{version}/restore')
def restore_content_version(item_type:str,item_id:str,version:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user); csrf(request)
    source=s.scalar(select(ContentVersion).where(ContentVersion.item_type==item_type,ContentVersion.item_id==item_id,ContentVersion.version==version))
    if not source: raise HTTPException(404,'Content version not found')
    if item_type=='record':
        record=s.scalar(select(Record).where(Record.public_id==item_id))
        if not record:
            try: record=s.get(Record,int(item_id))
            except ValueError: record=None
        if not record or record.deleted_at is not None or record.kind not in {'event','team','content'}: raise HTTPException(404,'Versioned content not found')
        snapshot=source.snapshot if isinstance(source.snapshot,dict) else {}
        name=snapshot.get('name'); status=snapshot.get('status'); data=snapshot.get('data')
        if not isinstance(name,str) or not isinstance(status,str) or status not in RECORD_STATUS_ALLOWLISTS[record.kind]: raise HTTPException(409,'This content version cannot be restored.')
        if record.kind=='content' and status=='published': require_permission(user,'content:publish')
        payload=validate_public_content_data(record.kind,data if isinstance(data,dict) else {})
        record.name=name[:160]; record.status=status; record.payload=payload
        record_content_version(s,'record',record.public_id,content_version_snapshot('record',record),audit_actor(user.account_id))
        invalidate_public_record_cache(record.kind,payload.get('slug') if record.kind=='content' else None)
        resource=record.kind
    elif item_type=='site-settings' and item_id=='1':
        settings=s.get(SiteSettings,1)
        if not settings: settings=SiteSettings(id=1);s.add(settings)
        snapshot=source.snapshot if isinstance(source.snapshot,dict) else {}
        content=validate_site_content(snapshot.get('site_content'))
        settings.site_content=content
        record_content_version(s,'site-settings','1',content_version_snapshot('site-settings',settings),audit_actor(user.account_id))
        invalidate_public_cache_keys(PUBLIC_SITE_CONTENT_CACHE_KEY)
        resource='site_content'
    else: raise HTTPException(404,'Versioned content not found')
    s.commit()
    audit(s,audit_actor(user.account_id),'restore',resource,item_id,role=user.role,page='/admin/settings')
    return {'restored':True,'version':version}

MANAGED_RECORD_KINDS=('membership','registration','contact','event','team','content','member')
RECORD_READ_PERMISSION={
    'membership':'submissions:read','registration':'submissions:read','contact':'submissions:read',
    'event':'events:read','content':'content:read','team':'team:manage',
    'member':'members:view',
}
RECORD_CREATE_PERMISSION={'event':'events:create','content':'content:create','team':'team:manage','member':'members:create'}
RECORD_UPDATE_PERMISSION={
    'membership':'submissions:moderate','registration':'submissions:moderate','contact':'submissions:moderate',
    'event':'events:update','content':'content:update','team':'team:manage',
    'member':'members:update',
}
RECORD_DELETE_PERMISSION={
    'membership':'submissions:delete','registration':'submissions:delete','contact':'submissions:delete',
    'event':'events:delete','content':'content:delete','team':'team:manage',
    'member':'members:delete',
}
RECORD_STATUS_ALLOWLISTS={
    'membership':frozenset({'new','reviewing','selected','not_selected','approved','rejected'}),
    'registration':frozenset({'new','approved','rejected'}),
    'contact':frozenset({'new','read','replied'}),
    'event':frozenset({'draft','published','completed','cancelled'}),
    'team':frozenset({'draft','published','archived'}),
    'content':frozenset({'draft','published','archived'}),
    'member':frozenset({'active','inactive','suspended'}),
}
MEMBER_CSV_HEADERS={'full_name','email','phone','category','department','class','section','stream','joining_date','status','notes'}

def member_profile_payload(profile):
    data={
        'phone':profile.phone,'category':profile.category,'department':profile.department,
        'class':profile.class_name,'section':profile.section,'stream':profile.stream,'notes':profile.notes,
    }
    if profile.joining_date: data['joining_date']=profile.joining_date.isoformat()
    return validate_member_profile_data(data)

def find_member_by_email(s,email,email_key=None):
    email_key=email_key or email_lookup_value(email)
    if PII_FIELD_ENCRYPTION_ENABLED:
        return s.scalar(select(Record).where(Record.kind=='member',Record.email_lookup_hmac==email_key).limit(1))
    return s.scalar(select(Record).where(Record.kind=='member',func.lower(Record.email)==email.casefold()).limit(1))

def create_member_record(s,profile,user,email_key=None):
    email=str(profile.email).strip().casefold()
    email_key=email_key or email_lookup_value(email)
    existing=find_member_by_email(s,email,email_key)
    if existing:
        if existing.deleted_at is not None: raise HTTPException(409,'A deleted member with this email must be restored before reuse.')
        raise HTTPException(409,'A member with this email already exists.')
    record=Record(kind='member',status=profile.status,name=profile.full_name.strip(),email=email,
                  payload=member_profile_payload(profile))
    s.add(MemberEmailGuard(email_key=email_key))
    s.add(record)
    return record

@app.post('/api/admin/members',status_code=201)
def create_member(body:MemberProfileInput,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request);require_permission(user,'members:create')
    email=str(body.email).strip().casefold()
    try:
        record=create_member_record(s,body,user)
        s.flush()
        audit(s,audit_actor(user.account_id),'create','member',record.public_id,role=user.role,page='/admin/members',commit=False)
        s.commit();s.refresh(record)
    except IntegrityError:
        s.rollback()
        raise HTTPException(409,'A member with this email already exists.') from None
    return serialize(record)

@app.post('/api/admin/members/import')
async def import_members(request:Request,file:UploadFile=File(...),user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request);require_permission(user,'members:create')
    if not file.filename or Path(file.filename).suffix.casefold()!='.csv':
        raise HTTPException(415,'Upload a CSV file.')
    if file.content_type not in {'text/csv','application/vnd.ms-excel','application/octet-stream'}:
        raise HTTPException(415,'Upload a CSV file.')
    raw=await file.read(MAX_MEMBER_IMPORT_BYTES+1)
    if len(raw)>MAX_MEMBER_IMPORT_BYTES: raise HTTPException(413,'Member CSV upload exceeds 2 MB.')
    try: content=raw.decode('utf-8-sig')
    except UnicodeDecodeError: raise HTTPException(422,'CSV must use UTF-8 encoding.') from None
    try:
        reader=csv.DictReader(io.StringIO(content,newline=''))
        headers=reader.fieldnames or []
        if len(headers)!=len(set(headers)) or not {'full_name','email'}.issubset(headers) or set(headers)-MEMBER_CSV_HEADERS:
            raise HTTPException(422,'CSV headers must include full_name and email and use only supported member fields.')
        profiles=[]
        email_keys=set()
        for row_number,row in enumerate(reader,start=2):
            if row_number>1001: raise HTTPException(422,'CSV may contain at most 1000 members.')
            if row is None or None in row: raise HTTPException(422,f'CSV row {row_number} has an invalid number of columns.')
            values={key:(value or '').strip() for key,value in row.items()}
            if not any(values.values()): continue
            if values.get('joining_date')=='': values['joining_date']=None
            values['class_name']=values.pop('class','')
            if values.get('status')=='': values.pop('status')
            try: profile=MemberProfileInput(**values)
            except ValidationError: raise HTTPException(422,f'CSV row {row_number} contains invalid member data.') from None
            email=str(profile.email).strip().casefold()
            email_key=email_lookup_value(email)
            if email_key in email_keys: raise HTTPException(422,f'CSV row {row_number} duplicates an email in this file.')
            email_keys.add(email_key)
            profiles.append((profile,email,email_key))
    except csv.Error:
        raise HTTPException(422,'CSV file is malformed.') from None
    if not profiles: raise HTTPException(422,'CSV contains no member records.')
    existing_keys=set(s.scalars(select(MemberEmailGuard.email_key).where(MemberEmailGuard.email_key.in_(email_keys))).all())
    if existing_keys: raise HTTPException(409,'One or more CSV emails already belong to a member.')
    records=[]
    try:
        for profile,email,email_key in profiles:
            records.append(create_member_record(s,profile,user,email_key))
        s.flush()
        audit(s,audit_actor(user.account_id),'import','member',str(len(records)),
              json.dumps({'count':len(records)},separators=(',',':')),role=user.role,page='/admin/members',commit=False)
        s.commit()
        for record in records: s.refresh(record)
    except IntegrityError:
        s.rollback()
        raise HTTPException(409,'A member email was added by another request. No CSV rows were imported.') from None
    return {'imported':len(records),'members':[serialize(record) for record in records]}

@app.patch('/api/admin/members/{member_id}')
def update_member(member_id:int,body:MemberProfileUpdate,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request);require_permission(user,'members:update')
    record=s.get(Record,member_id)
    if not record or record.kind!='member' or record.deleted_at is not None: raise HTTPException(404,'Member not found')
    fields=provided_fields(body)
    if not fields: raise HTTPException(422,'At least one member field must be provided.')
    old_email=record.email.strip().casefold()
    next_email=str(body.email).strip().casefold() if 'email' in fields and body.email is not None else old_email
    old_key=email_lookup_value(old_email)
    next_key=email_lookup_value(next_email)
    if next_key!=old_key:
        if s.get(MemberEmailGuard,next_key) or find_member_by_email(s,next_email,next_key):
            raise HTTPException(409,'A member with this email already exists.')
        s.add(MemberEmailGuard(email_key=next_key))
        old_guard=s.get(MemberEmailGuard,old_key)
        if old_guard: s.delete(old_guard)
        record.email=next_email
    if 'full_name' in fields:
        if body.full_name is None: raise HTTPException(422,'Member name cannot be empty.')
        record.name=body.full_name.strip()
    if 'status' in fields:
        if body.status is None: raise HTTPException(422,'Member status cannot be empty.')
        record.status=body.status
    data=dict(record.payload) if isinstance(record.payload,dict) else {}
    data_fields={'phone':'phone','category':'category','department':'department','class_name':'class',
                 'section':'section','stream':'stream','joining_date':'joining_date','notes':'notes'}
    for field,key in data_fields.items():
        if field in fields:
            value=getattr(body,field)
            if field=='joining_date': data[key]=value.isoformat() if value else ''
            elif value is None: raise HTTPException(422,f'Member {field.replace("_"," ")} cannot be null.')
            else: data[key]=value
    record.payload=validate_member_profile_data(data)
    record.updated_at=datetime.now(timezone.utc)
    try:
        s.commit()
    except IntegrityError:
        s.rollback()
        raise HTTPException(409,'A member with this email already exists.') from None
    audit(s,audit_actor(user.account_id),'update','member',record.public_id,
          json.dumps({'fields':sorted(fields)},separators=(',',':')),role=user.role,page='/admin/members')
    return serialize(record)

@app.post('/api/admin/applications/{application_id}/approve')
def approve_membership_application(application_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request);require_permission(user,'submissions:moderate');require_permission(user,'members:create')
    application=s.get(Record,application_id)
    if not application or application.kind!='membership' or application.deleted_at is not None:
        raise HTTPException(404,'Membership application not found')
    if application.status=='rejected': raise HTTPException(409,'A rejected application cannot be approved without review.')
    if application.linked_member_id:
        member=s.get(Record,application.linked_member_id)
        if member and member.kind=='member':
            return {'application':serialize(application),'member':serialize(member),'already_linked':True}
        raise HTTPException(409,'The linked member record is unavailable.')
    email=application.email.strip().casefold()
    email_key=email_lookup_value(email)
    member=find_member_by_email(s,email,email_key)
    if member and member.deleted_at is not None:
        raise HTTPException(409,'A deleted member with this email must be restored before linking.')
    member_created=member is None
    if member_created:
        application_data=application.payload if isinstance(application.payload,dict) else {}
        profile=MemberProfileInput(
            full_name=application.name,email=email,phone=application_data.get('phone',''),
            category=application_data.get('interest','student'),department='',
            class_name=application_data.get('class',''),section=application_data.get('section',''),
            stream=application_data.get('stream',''),joining_date=application.created_at.date(),
            status='active',notes='',
        )
        try:
            member=create_member_record(s,profile,user,email_key)
            s.flush()
        except IntegrityError:
            s.rollback()
            raise HTTPException(409,'A member with this email was created concurrently. Review the member record before retrying.') from None
    linked=s.scalar(select(Record.id).where(Record.kind=='membership',Record.linked_member_id==member.id,Record.id!=application.id))
    if linked is not None: raise HTTPException(409,'This member is already linked to another application.')
    application.linked_member_id=member.id
    application.status='approved'
    application.updated_at=datetime.now(timezone.utc)
    audit(s,audit_actor(user.account_id),'approve','membership',application.public_id,role=user.role,page='/admin/memberships',commit=False)
    audit(s,audit_actor(user.account_id),'create' if member_created else 'link','member',member.public_id,role=user.role,page='/admin/members',commit=False)
    try: s.commit()
    except IntegrityError:
        s.rollback()
        raise HTTPException(409,'The application or member was updated concurrently. Refresh and retry.') from None
    return {'application':serialize(application),'member':serialize(member),'already_linked':False}

@app.get('/api/admin/overview')
def overview(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'overview:read')
    visible_kinds=[kind for kind in MANAGED_RECORD_KINDS if has_permission(user,RECORD_READ_PERMISSION[kind])]
    summary_kinds=[kind for kind in visible_kinds if kind!='member']
    counts={kind:0 for kind in ('membership','registration','contact','event','team','content') if kind in summary_kinds}
    metrics={'total_users':None,'total_members':None,'upcoming_events':None,'pending_submissions':None,'media_storage_bytes':None}
    traffic=[]
    activity=[]
    metric_kinds=MANAGED_RECORD_KINDS if user.is_super_admin else visible_kinds
    account_count=(select(func.count()).select_from(RbacAccount).where(RbacAccount.deleted_at.is_(None)).scalar_subquery()
                   if user.is_super_admin else None)
    count_columns=[Record.kind,Record.status,func.count()]
    if account_count is not None: count_columns.append(account_count.label('account_count'))
    grouped_counts=s.execute(select(*count_columns).where(Record.kind.in_(metric_kinds),Record.deleted_at.is_(None))
                             .group_by(Record.kind,Record.status)).all() if metric_kinds else []
    member_total=0
    pending_submissions=0
    for row in grouped_counts:
        kind,status,total=row[0],row[1],row[2]
        if kind in counts: counts[kind]+=total
        if kind=='member': member_total+=total
        if (kind=='membership' and status in {'new','reviewing'}) or (kind in {'registration','contact'} and status=='new'):
            pending_submissions+=total
    if user.is_super_admin:
        today=datetime.now(timezone.utc).date()
        event_payloads=s.scalars(select(Record.payload).where(Record.kind=='event',Record.status=='published',Record.deleted_at.is_(None))).all()
        upcoming_events=sum(1 for payload in event_payloads if isinstance(payload,dict) and isinstance(payload.get('date'),str) and payload['date'][:10]>=today.isoformat())
        media_storage_bytes=0
        try:
            for path in Path(media_root()).iterdir():
                if path.is_file() and re.fullmatch(r'[0-9a-f]{32}\.(png|jpg|webp)',path.name): media_storage_bytes+=path.stat().st_size
        except OSError:
            pass
        metrics={'total_users':1+(grouped_counts[0][3] if grouped_counts else s.scalar(select(account_count))),
                 'total_members':member_total,'upcoming_events':upcoming_events,'pending_submissions':pending_submissions,
                 'media_storage_bytes':media_storage_bytes}
        first_day=today-timedelta(days=6)
        traffic_by_day={}
        start=datetime.combine(first_day,datetime.min.time(),tzinfo=timezone.utc)
        day_expression=func.date(Audit.created_at)
        rows=s.execute(select(day_expression,func.count()).where(Audit.action=='page_view',Audit.created_at>=start)
                       .group_by(day_expression)).all()
        traffic_by_day={str(day):total for day,total in rows}
        traffic=[{'date':(first_day+timedelta(days=index)).isoformat(),'views':traffic_by_day.get((first_day+timedelta(days=index)).isoformat(),0)} for index in range(7)]
        recent_audit=s.scalars(select(Audit).order_by(Audit.created_at.desc(),Audit.id.desc()).limit(6)).all()
        activity=[serialize_audit(row) for row in recent_audit]
    latest=s.scalars(select(Record).where(Record.kind.in_(visible_kinds),Record.deleted_at.is_(None)).order_by(Record.created_at.desc()).limit(8)).all() if visible_kinds else []
    audit(s,audit_actor(user.account_id),'read','admin_overview',','.join(visible_kinds),role=user.role,page='/admin')
    return {'counts':counts,'recent':[serialize(r) for r in latest],'metrics':metrics,'traffic':traffic,'activity':activity}
def serialize(r): return {'id':r.id,'reference':r.public_id,'kind':r.kind,'status':r.status,'name':r.name,'email':r.email,'data':r.payload,'linked_member_id':r.linked_member_id,'created_at':r.created_at.isoformat()}

def serialize_contact_reply(reply):
    return {
        'id':reply.id,'reference':reply.public_id,'author':reply.author,'body':reply.body,
        'delivery_status':reply.delivery_status,'delivery_attempts':reply.delivery_attempts,
        'delivery_error':reply.delivery_error,'delivered_at':reply.delivered_at.isoformat() if reply.delivered_at else None,
        'created_at':reply.created_at.isoformat(),
    }

def enqueue_contact_reply(reply,s):
    if not os.getenv('CELERY_BROKER_URL','').strip():
        reply.delivery_status='failed'
        reply.delivery_error='QueueNotConfigured'
        s.commit()
        return False
    try:
        from .contact_mail_tasks import deliver_contact_reply
        deliver_contact_reply.delay(reply.id)
    except Exception as error:
        reply.delivery_status='failed'
        reply.delivery_error=type(error).__name__[:64]
        s.commit()
        log_event('contact_reply_queue_failed',level=40,reply_id=reply.public_id,error_type=type(error).__name__)
        return False
    return True

@app.get('/api/admin/records/{record_id}/replies')
def list_contact_replies(record_id:int,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'submissions:read')
    record=s.get(Record,record_id)
    if not record or record.kind!='contact' or record.deleted_at is not None: raise HTTPException(404,'Contact message not found')
    replies=s.scalars(select(MessageReply).where(MessageReply.record_id==record.id).order_by(MessageReply.created_at,MessageReply.id)).all()
    audit(s,audit_actor(user.account_id),'read','contact_replies',record.public_id,role=user.role,page='/admin/inbox')
    return {
        'message':{'reference':record.public_id,'name':record.name,'email':record.email,
                   'subject':(record.payload or {}).get('subject',''),'body':(record.payload or {}).get('message',''),
                   'status':record.status,'created_at':record.created_at.isoformat()},
        'replies':[serialize_contact_reply(reply) for reply in replies],
    }

@app.post('/api/admin/records/{record_id}/replies',status_code=202)
def create_contact_reply(record_id:int,body:ContactReplyInput,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    require_permission(user,'submissions:moderate')
    record=s.get(Record,record_id)
    if not record or record.kind!='contact' or record.deleted_at is not None: raise HTTPException(404,'Contact message not found')
    text=body.body.strip()
    if not text: raise HTTPException(422,'Reply cannot be blank.')
    reply=MessageReply(record_id=record.id,author=user.username,body=text,delivery_status='pending')
    s.add(reply)
    s.flush()
    audit(s,audit_actor(user.account_id),'reply','contact',record.public_id,role=user.role,page='/admin/inbox',commit=False)
    s.commit()
    s.refresh(reply)
    queued=enqueue_contact_reply(reply,s)
    if not queued:
        raise HTTPException(503,'Reply saved, but email delivery could not be queued. Retry it from the conversation.')
    return serialize_contact_reply(reply)

@app.post('/api/admin/contact-replies/{reply_id}/retry',status_code=202)
def retry_contact_reply(reply_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    require_permission(user,'submissions:moderate')
    reply=s.get(MessageReply,reply_id)
    if not reply: raise HTTPException(404,'Contact reply not found')
    record=s.get(Record,reply.record_id)
    if not record or record.kind!='contact' or record.deleted_at is not None: raise HTTPException(404,'Contact message not found')
    if reply.delivery_status!='failed': raise HTTPException(409,'Only failed replies can be retried.')
    reply.delivery_status='pending'
    reply.delivery_error=None
    s.commit()
    queued=enqueue_contact_reply(reply,s)
    if not queued:
        raise HTTPException(503,'Reply remains saved, but email delivery could not be queued.')
    audit(s,audit_actor(user.account_id),'retry_delivery','contact_reply',reply.public_id,role=user.role,page='/admin/inbox')
    return serialize_contact_reply(reply)

@app.get('/api/admin/records/{kind}')
def list_records(kind:str,page:int=Query(default=1,ge=1,le=100000),page_size:int=Query(default=50,ge=1,le=100),search:Optional[str]=Query(default=None,max_length=120),status:Optional[str]=Query(default=None,max_length=32),user:Principal=Depends(current_admin),s:Session=Depends(db)):
    if kind not in MANAGED_RECORD_KINDS: raise HTTPException(404,'Unknown resource')
    require_permission(user,RECORD_READ_PERMISSION[kind])
    filters=[Record.kind==kind,Record.deleted_at.is_(None)]
    if status:
        status=status.strip().lower()
        if status not in RECORD_STATUS_ALLOWLISTS[kind]: raise HTTPException(422,'Invalid status filter for this resource')
        filters.append(Record.status==status)
    normalized_search=(search or '').strip().casefold()
    if normalized_search and PII_FIELD_ENCRYPTION_ENABLED and kind in PRIVATE_RECORD_KINDS:
        candidates=s.scalars(select(Record).where(*filters).order_by(Record.created_at.desc(),Record.id.desc()).limit(5001)).all()
        if len(candidates)>5000: raise HTTPException(503,'Encrypted record search is temporarily limited; use a narrower status filter.')
        matches=[record for record in candidates if normalized_search in record.name.casefold()
                 or normalized_search in record.email.casefold() or normalized_search in record.public_id.casefold()]
        total=len(matches)
        rows=matches[(page-1)*page_size:page*page_size]
        audit(s,audit_actor(user.account_id),'read',kind,'search',role=user.role,page='/admin/records')
        return {'items':[serialize(record) for record in rows],'total':total,'page':page,'page_size':page_size}
    if normalized_search:
        escaped_search=normalized_search.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
        pattern=f'%{escaped_search}%'
        filters.append(or_(
            func.lower(Record.name).like(pattern,escape='\\'),
            func.lower(Record.email).like(pattern,escape='\\'),
            func.lower(Record.public_id).like(pattern,escape='\\'),
        ))
    total=s.scalar(select(func.count()).select_from(Record).where(*filters)) or 0
    rows=s.scalars(select(Record).where(*filters).order_by(Record.created_at.desc(),Record.id.desc()).offset((page-1)*page_size).limit(page_size)).all()
    audit(s,audit_actor(user.account_id),'read',kind,'records',role=user.role,page='/admin/records')
    return {'items':[serialize(r) for r in rows],'total':total,'page':page,'page_size':page_size}
@app.post('/api/admin/records/{kind}')
def add_record(kind:str,body:ContentInput,request:Request,response:Response,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    if kind not in {'event','team','content'}: raise HTTPException(403,'This resource cannot be created here')
    require_permission(user,RECORD_CREATE_PERMISSION[kind])
    allowed_statuses=RECORD_STATUS_ALLOWLISTS[kind]
    status=body.status or ('published' if kind!='content' else 'draft')
    if status not in allowed_statuses: raise HTTPException(422,'Invalid status for this resource')
    if kind=='content' and status=='published': require_permission(user,'content:publish')
    payload=validate_public_content_data(kind,body.data)
    title=body.title.strip()
    entry,replay=begin_create_idempotency(request,s,f'admin:record:{kind}:create',{'title':title,'status':status,'data':payload},user)
    if replay:
        record=resolve_idempotent_record(s,entry,response,'record',kind)
        return serialize(record)
    r=Record(kind=kind,name=title,payload=payload,status=status); s.add(r); s.flush()
    record_content_version(s,'record',r.public_id,content_version_snapshot('record',r),audit_actor(user.account_id))
    mark_idempotency_result(entry,'record',r.id,200)
    audit(s,audit_actor(user.account_id),'create',kind,r.public_id,commit=False)
    s.commit(); s.refresh(r)
    invalidate_public_record_cache(kind,r.payload.get('slug') if isinstance(r.payload,dict) else None)
    return serialize(r)
@app.patch('/api/admin/records/{record_id}')
def update_record(record_id:int,body:UpdateRecord,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request); r=s.get(Record,record_id)
    if not r or r.deleted_at is not None: raise HTTPException(404,'Record not found')
    permission=RECORD_UPDATE_PERMISSION.get(r.kind)
    if not permission: raise HTTPException(403,'Permission denied')
    require_permission(user,permission)
    old_content_slug=(r.payload.get('slug') if r.kind=='content' and isinstance(r.payload,dict) else None)
    old_status=r.status
    if body.status is not None:
        if body.status not in RECORD_STATUS_ALLOWLISTS.get(r.kind,frozenset()): raise HTTPException(422,'Invalid status for this resource')
        if r.kind=='membership' and body.status=='approved':
            raise HTTPException(409,'Use the application approval workflow to create or link its member profile.')
        if r.kind=='content' and body.status=='published': require_permission(user,'content:publish')
        r.status=body.status
    if body.name is not None:
        r.name=body.name.strip()
    if body.data is not None:
        updated_payload=validate_public_content_data(r.kind,body.data) if r.kind in RECORD_DATA_FIELDS and r.kind!='member' else validate_member_profile_data(body.data) if r.kind=='member' else validate_submission_data(r.kind,body.data,allow_internal=True)
        if r.kind=='registration':
            previous_payload=r.payload if isinstance(r.payload,dict) else {}
            if updated_payload.get('event_id')!=previous_payload.get('event_id'):
                raise HTTPException(422,'The event for an existing registration cannot be changed.')
        r.payload=updated_payload
    r.updated_at=datetime.now(timezone.utc)
    if r.kind in {'event','team','content'}:
        record_content_version(s,'record',r.public_id,content_version_snapshot('record',r),audit_actor(user.account_id))
    s.commit()
    invalidate_public_record_cache(r.kind,old_content_slug,r.payload.get('slug') if isinstance(r.payload,dict) else None)
    action='publish' if old_status!='published' and r.status=='published' else 'update'
    audit(s,audit_actor(user.account_id),action,r.kind,r.public_id,role=user.role); return serialize(r)
@app.delete('/api/admin/records/{record_id}')
def delete_record(record_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request); r=s.get(Record,record_id)
    if not r or r.deleted_at is not None: raise HTTPException(404,'Record not found')
    kind,rid=r.kind,r.public_id
    content_slug=r.payload.get('slug') if kind=='content' and isinstance(r.payload,dict) else None
    permission=RECORD_DELETE_PERMISSION.get(kind)
    if not permission: raise HTTPException(403,'Permission denied')
    require_permission(user,permission)
    if kind=='registration' and isinstance(r.payload,dict):
        event_public_id=r.payload.get('event_id')
        email_normalized=(r.email or '').strip().casefold()
        if isinstance(event_public_id,str) and event_public_id:
            email_key=email_lookup_value(email_normalized)
            email_filter=Record.email_lookup_hmac==email_key if PII_FIELD_ENCRYPTION_ENABLED else func.lower(Record.email)==email_normalized
            remaining=s.scalar(select(func.count()).select_from(Record).where(
                Record.kind=='registration',Record.id!=r.id,Record.deleted_at.is_(None),email_filter,
                Record.payload['event_id'].as_string()==event_public_id,
            )) or 0
            if not remaining:
                guard=s.get(RegistrationEmailGuard,{'email_normalized':email_key,'event_public_id':event_public_id})
                if guard: s.delete(guard)
    actor=audit_actor(user.account_id)
    now=datetime.now(timezone.utc)
    r.deleted_at=now
    r.deleted_by=actor
    recycle_item(s,'record',r.id,r.name,actor,{'kind':kind,'reference':rid},now)
    audit(s,actor,'delete',kind,rid,role=user.role,commit=False)
    s.commit()
    invalidate_public_record_cache(kind,content_slug)
    return {'deleted':True,'recoverable':True}
@app.get('/api/admin/audit')
def audit_logs(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    ensure_super_admin(user)
    audit(s,audit_actor(user.account_id),'read','audit_log','recent',role=user.role,page='/admin/audit')
    return [serialize_audit(a) for a in s.scalars(select(Audit).order_by(Audit.created_at.desc()).limit(300)).all()]
def export_response(kind,user,s):
    rows=s.scalars(select(Record).where(Record.kind==kind,Record.deleted_at.is_(None)).order_by(Record.created_at.desc())).all()
    out=io.StringIO(); writer=csv.writer(out); writer.writerow(['reference','kind','status','name','email','created_at','data'])
    for record in rows:
        writer.writerow([csv_safe(value) for value in [record.public_id,record.kind,record.status,record.name,record.email,record.created_at.isoformat(),str(record.payload)]])
    audit(s,audit_actor(user.account_id),'export',kind,'records',role=user.role,page='/admin/records')
    return StreamingResponse(iter([out.getvalue()]),media_type='text/csv',headers={'Content-Disposition':f'attachment; filename={kind}.csv','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})
def issue_private_download_token(kind,user,request):
    token=export_signer.dumps({'purpose':'export','kind':kind,'account_id':user.account_id,'username':user.username,
                               'session':hashlib.sha256(request.cookies.get('itclub_admin','').encode()).hexdigest()})
    return token
def verify_private_download_token(token,purpose,user,request):
    try: claims=export_signer.loads(token,max_age=PRIVATE_DOWNLOAD_URL_TTL_SECONDS)
    except SignatureExpired: raise HTTPException(410,'Download link expired.')
    except BadSignature: raise HTTPException(404,'Download link not found.')
    current_session=hashlib.sha256(request.cookies.get('itclub_admin','').encode()).hexdigest()
    valid=(claims.get('purpose')==purpose and claims.get('account_id')==user.account_id
           and claims.get('username')==user.username and hmac.compare_digest(str(claims.get('session','')),current_session))
    if not valid: raise HTTPException(404,'Download link not found.')
    return claims
@app.post('/api/admin/export/{kind}/signed-link')
def issue_export_link(kind:str,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    if kind not in MANAGED_RECORD_KINDS: raise HTTPException(404,'Unknown resource')
    require_permission(user,RECORD_READ_PERMISSION[kind])
    token=issue_private_download_token(kind,user,request)
    audit(s,audit_actor(user.account_id),'issue','signed_export',kind,role=user.role,page='/admin/records')
    return {'url':f'/api/admin/export/download/{quote(token,safe="")}', 'expires_in':PRIVATE_DOWNLOAD_URL_TTL_SECONDS}
@app.get('/api/admin/export/download/{token}')
def download_signed_export(token:str,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    claims=verify_private_download_token(token,'export',user,request)
    kind=claims.get('kind')
    if kind not in MANAGED_RECORD_KINDS: raise HTTPException(404,'Download link not found.')
    require_permission(user,RECORD_READ_PERMISSION[kind])
    return export_response(kind,user,s)
@app.get('/api/admin/export/{kind}')
def export(kind:str,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    if kind not in MANAGED_RECORD_KINDS: raise HTTPException(404,'Unknown resource')
    require_permission(user,RECORD_READ_PERMISSION[kind])
    return export_response(kind,user,s)

def csv_safe(value):
    text=str(value)
    if text.lstrip(' ').startswith(('=','+','-','@','\t','\r','\n')): return "'"+text
    return text

MAX_IMAGE_DIMENSION=8192
MAX_IMAGE_PIXELS=16_000_000

def valid_image_dimensions(width,height):
    return 0<width<=MAX_IMAGE_DIMENSION and 0<height<=MAX_IMAGE_DIMENSION and width*height<=MAX_IMAGE_PIXELS

def valid_png(data):
    signature=b'\x89PNG\r\n\x1a\n'
    if not data.startswith(signature): return False
    offset=len(signature); width=height=bit_depth=color_type=interlace=None; idat_chunks=[]; seen_idat=False; ended_idat=False; seen_palette=False
    while offset<len(data):
        if offset+12>len(data): return False
        length=int.from_bytes(data[offset:offset+4],'big'); chunk_type=data[offset+4:offset+8]
        chunk_end=offset+12+length
        if chunk_end>len(data) or not re.fullmatch(rb'[A-Za-z]{4}',chunk_type): return False
        chunk_data=data[offset+8:offset+8+length]
        checksum=int.from_bytes(data[offset+8+length:chunk_end],'big')
        if zlib.crc32(chunk_type+chunk_data)&0xffffffff!=checksum: return False
        if offset==len(signature):
            if chunk_type!=b'IHDR' or length!=13: return False
            width=int.from_bytes(chunk_data[:4],'big'); height=int.from_bytes(chunk_data[4:8],'big')
            bit_depth=chunk_data[8]; color_type=chunk_data[9]; compression=chunk_data[10]; filtering=chunk_data[11]; interlace=chunk_data[12]
            valid_depths={0:{1,2,4,8,16},2:{8,16},3:{1,2,4,8},4:{8,16},6:{8,16}}
            if not valid_image_dimensions(width,height) or bit_depth not in valid_depths.get(color_type,set()) or compression!=0 or filtering!=0 or interlace not in {0,1}: return False
        elif chunk_type==b'IHDR':
            return False
        elif chunk_type==b'PLTE':
            if seen_idat or seen_palette or length<3 or length>768 or length%3 or color_type in {0,4}:
                return False
            if color_type==3 and length//3>2**bit_depth:
                return False
            seen_palette=True
        elif chunk_type==b'IDAT':
            if ended_idat: return False
            seen_idat=True; idat_chunks.append(chunk_data)
        elif seen_idat and chunk_type!=b'IEND':
            ended_idat=True
        if chunk_type not in {b'IHDR',b'PLTE',b'IDAT',b'IEND'} and not chunk_type[0]&0x20: return False
        if chunk_type==b'IEND':
            if length or not seen_idat or chunk_end!=len(data) or (color_type==3 and not seen_palette): return False
            channels={0:1,2:3,3:1,4:2,6:4}[color_type]
            passes=((0,0,1,1),) if not interlace else ((0,0,8,8),(4,0,8,8),(0,4,4,8),(2,0,4,4),(0,2,2,4),(1,0,2,2),(0,1,1,2))
            expected=0
            for start_x,start_y,step_x,step_y in passes:
                pass_width=max(0,(width-start_x+step_x-1)//step_x); pass_height=max(0,(height-start_y+step_y-1)//step_y)
                if pass_width and pass_height: expected+=((pass_width*channels*bit_depth+7)//8+1)*pass_height
            try:
                decompressor=zlib.decompressobj(); decompressed=0
                for compressed in idat_chunks:
                    pending=compressed
                    while pending:
                        expanded=decompressor.decompress(pending,65536)
                        remainder=decompressor.unconsumed_tail
                        if remainder and len(remainder)==len(pending) and not expanded: return False
                        decompressed+=len(expanded)
                        if decompressed>expected: return False
                        pending=remainder
                if decompressor.unused_data or not decompressor.eof: return False
                expanded=decompressor.flush(65536); decompressed+=len(expanded)
                return decompressed==expected
            except zlib.error:
                return False
        offset=chunk_end
    return False

def valid_jpeg(data):
    if len(data)<12 or not data.startswith(b'\xff\xd8\xff') or not data.endswith(b'\xff\xd9'): return False
    offset=2; dimensions=None
    sof_markers={0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf}
    while offset<len(data):
        if data[offset]!=0xff: return False
        while offset<len(data) and data[offset]==0xff: offset+=1
        if offset>=len(data): return False
        marker=data[offset]; offset+=1
        if marker==0xd9: return False
        if marker in {0xd8,0x01} or 0xd0<=marker<=0xd7: continue
        if offset+2>len(data): return False
        length=int.from_bytes(data[offset:offset+2],'big')
        if length<2 or offset+length>len(data): return False
        if marker in sof_markers:
            if length<8: return False
            height=int.from_bytes(data[offset+3:offset+5],'big'); width=int.from_bytes(data[offset+5:offset+7],'big')
            if not valid_image_dimensions(width,height): return False
            dimensions=(width,height)
        if marker==0xda:
            scan=data[offset+length:]
            return dimensions is not None and len(scan)>2 and scan.endswith(b'\xff\xd9')
        offset+=length
    return False

def valid_webp(data):
    if len(data)<20 or data[:4]!=b'RIFF' or data[8:12]!=b'WEBP' or int.from_bytes(data[4:8],'little')+8!=len(data): return False
    offset=12; dimensions=None; has_image=False
    while offset<len(data):
        if offset+8>len(data): return False
        chunk_type=data[offset:offset+4]; length=int.from_bytes(data[offset+4:offset+8],'little'); start=offset+8; end=start+length
        if end>len(data): return False
        chunk=data[start:end]
        if chunk_type==b'VP8X' and length>=10:
            width=1+int.from_bytes(chunk[4:7],'little'); height=1+int.from_bytes(chunk[7:10],'little')
            dimensions=(width,height)
        elif chunk_type==b'VP8 ' and length>=10 and chunk[3:6]==b'\x9d\x01\x2a':
            dimensions=(int.from_bytes(chunk[6:8],'little')&0x3fff,int.from_bytes(chunk[8:10],'little')&0x3fff); has_image=True
        elif chunk_type==b'VP8L' and length>=5 and chunk[0]==0x2f:
            if dimensions is None:
                dimensions=(1+(((chunk[2]&0x3f)<<8)|chunk[1]),1+(((chunk[4]&0x0f)<<10)|(chunk[3]<<2)|((chunk[2]&0xc0)>>6)))
            has_image=True
        offset=end+(length&1)
    return offset==len(data) and has_image and dimensions is not None and valid_image_dimensions(*dimensions)

def valid_image_content(content_type,data):
    if content_type=='image/png': return valid_png(data)
    if content_type=='image/jpeg': return valid_jpeg(data)
    if content_type=='image/webp': return valid_webp(data)
    return False

def media_root():
    root=Path(os.path.realpath(os.getenv('MEDIA_DIR','./media')))
    public_directories=[(SITE_ROOT/name).resolve() for name in PUBLIC_SITE_DIRECTORIES]
    if any(root==public or root.is_relative_to(public) for public in public_directories):
        raise HTTPException(500,'Media storage must be outside public site directories.')
    return str(root)

def site_content_references_media(value,reference):
    if isinstance(value,str): return value==reference
    if isinstance(value,dict): return any(site_content_references_media(item,reference) for item in value.values())
    if isinstance(value,list): return any(site_content_references_media(item,reference) for item in value)
    return False

@app.get('/api/admin/media')
def list_media(user:Principal=Depends(current_admin)):
    require_permission(user,'media:read')
    root=media_root()
    if not os.path.isdir(root): return []
    return [{'filename':name,'url':f'/api/admin/media/{name}'} for name in sorted(os.listdir(root))
            if re.fullmatch(r'[0-9a-f]{32}\.(png|jpg|webp)',name) and os.path.isfile(os.path.join(root,name))]

@app.get('/api/admin/media/{filename}')
def download_media(filename:str,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'media:read')
    match,path=private_media_path(filename)
    audit(s,audit_actor(user.account_id),'download','media',filename)
    return FileResponse(path,media_type={'png':'image/png','jpg':'image/jpeg','webp':'image/webp'}[match.group(2)],filename=filename,
                        headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})

def private_media_path(filename):
    media_types={'png':'image/png','jpg':'image/jpeg','webp':'image/webp'}
    match=re.fullmatch(r'([0-9a-f]{32})\.(png|jpg|webp)',filename)
    if not match: raise HTTPException(404,'Media not found')
    root=media_root(); path=os.path.realpath(os.path.join(root,filename))
    if os.path.dirname(path)!=root or not os.path.isfile(path): raise HTTPException(404,'Media not found')
    return match,path

@app.post('/api/admin/media/{filename}/signed-link')
def issue_media_download_link(filename:str,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'media:read')
    csrf(request)
    private_media_path(filename)
    claims={'purpose':'media','filename':filename,'account_id':user.account_id,'username':user.username,
            'session':hashlib.sha256(request.cookies.get('itclub_admin','').encode()).hexdigest()}
    token=export_signer.dumps(claims)
    audit(s,audit_actor(user.account_id),'issue','signed_media',filename,role=user.role,page='/admin/media')
    return {'url':f'/api/admin/media/download/{quote(token,safe="")}', 'expires_in':PRIVATE_DOWNLOAD_URL_TTL_SECONDS}

@app.get('/api/admin/media/download/{token}')
def download_signed_media(token:str,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'media:read')
    claims=verify_private_download_token(token,'media',user,request)
    filename=claims.get('filename')
    match,path=private_media_path(filename if isinstance(filename,str) else '')
    audit(s,audit_actor(user.account_id),'download','media',filename,role=user.role,page='/admin/media')
    return FileResponse(path,media_type={'png':'image/png','jpg':'image/jpeg','webp':'image/webp'}[match.group(2)],
                        filename=filename,headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})

@app.post('/api/admin/media')
def upload_media(request:Request,response:Response,file:UploadFile=File(...),user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'media:upload')
    csrf(request); allowed={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}
    if file.content_type not in allowed: raise HTTPException(415,'Only PNG, JPEG and WebP images are allowed')
    filename=file.filename or ''
    if not filename or '/' in filename or '\\' in filename or '.' not in filename or filename.startswith('.'):
        raise HTTPException(415,'Upload a file with a supported image extension')
    extension=filename.rsplit('.',1)[1].lower()
    expected_extensions={'image/png':{'png'},'image/jpeg':{'jpg','jpeg'},'image/webp':{'webp'}}
    if extension not in expected_extensions[file.content_type]: raise HTTPException(415,'File extension does not match the declared image type')
    data=file.file.read(MAX_MEDIA_UPLOAD_BYTES+1)
    if len(data)>MAX_MEDIA_UPLOAD_BYTES: raise HTTPException(413,'Maximum upload size is 5 MB')
    idempotency_payload={'sha256':hashlib.sha256(data).hexdigest(),'media_type':file.content_type,'extension':extension}
    entry,replay=begin_create_idempotency(request,s,'admin:media:create',idempotency_payload,user)
    if replay:
        filename=replay_idempotency_result(entry,response,'media_file')
        match,path=private_media_path(filename)
        if not match or not os.path.isfile(path): raise HTTPException(410,'The original media upload is no longer available.')
        return {'filename':filename,'stored':True,'note':'Image metadata is removed during normalization; do not execute uploaded files.'}
    scan_uploaded_content(data,MAX_MEDIA_UPLOAD_BYTES)
    if not valid_image_content(file.content_type,data): raise HTTPException(415,'Uploaded file is not a complete, valid image of the declared type')
    try:
        with GALLERY_IMAGE_PROCESS_SLOTS:
            normalized,_,_,_=process_gallery_image(data)
    except GalleryImageError as error:
        raise HTTPException(415,str(error))
    # Store normalized WebP files outside the executable source tree.
    root=media_root(); os.makedirs(root,mode=0o750,exist_ok=True); name=uuid4().hex+'.webp'
    path=os.path.join(root,name)
    try:
        with open(path,'xb') as f: f.write(normalized)
        mark_idempotency_result(entry,'media_file',name,200)
        audit(s,audit_actor(user.account_id),'upload','media',name,role=user.role,page='/admin/media',commit=False)
        s.commit()
    except Exception:
        s.rollback()
        try: os.remove(path)
        except FileNotFoundError: pass
        raise HTTPException(500,'Media storage is temporarily unavailable.') from None
    return {'filename':name,'stored':True,'note':'Image metadata is removed during normalization; do not execute uploaded files.'}

@app.delete('/api/admin/media/{filename}')
def delete_media(filename:str,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'media:delete'); csrf(request)
    root=media_root(); path=os.path.realpath(os.path.join(root,filename))
    if not re.fullmatch(r'[0-9a-f]{32}\.(png|jpg|webp)',filename) or os.path.dirname(path)!=root or not os.path.isfile(path):
        raise HTTPException(404,'Media not found')
    trash=os.path.join(root,'.recycle')
    os.makedirs(trash,mode=0o750,exist_ok=True)
    trash_path=os.path.join(trash,filename)
    if os.path.exists(trash_path): raise HTTPException(409,'This media item is already in the recycle bin')
    actor=audit_actor(user.account_id)
    os.replace(path,trash_path)
    try:
        recycle_item(s,'media',filename,filename,actor,{'filename':filename})
        audit(s,actor,'delete','media',filename,role=user.role,page='/admin/media',commit=False)
        s.commit()
    except Exception:
        s.rollback()
        if os.path.isfile(trash_path): os.replace(trash_path,path)
        raise
    return {'deleted':True,'recoverable':True,'filename':filename}

@app.get('/api/public/media/{filename}')
def public_content_media(filename:str,s:Session=Depends(db)):
    media_types={'png':'image/png','jpg':'image/jpeg','webp':'image/webp'}
    match=re.fullmatch(r'([0-9a-f]{32})\.(png|jpg|webp)',filename)
    if not match: raise HTTPException(404,'Media not found')
    reference=f'/api/public/media/{filename}'
    referenced=s.scalar(select(Record.id).where(Record.kind.in_(['event','team','content']),Record.status.in_(['published','completed']),Record.deleted_at.is_(None),Record.payload['image'].as_string()==reference).limit(1))
    settings=s.get(SiteSettings,1)
    site_reference=site_content_references_media(site_content_values(settings),reference)
    if referenced is None and not site_reference:
        raise HTTPException(404,'Media not found')
    root=media_root(); path=os.path.realpath(os.path.join(root,filename))
    if os.path.dirname(path)!=root or not os.path.isfile(path): raise HTTPException(404,'Media not found')
    return FileResponse(path,media_type=media_types[match.group(2)],headers={'Cache-Control':'public, max-age=60','X-Content-Type-Options':'nosniff'})

GALLERY_CATEGORIES={'event':'Events','workshop':'Workshops','club-moments':'Club moments'}
GALLERY_FILENAME_PATTERN=re.compile(r'[0-9a-f]{32}\.webp\Z')

def gallery_file_path(filename):
    if not isinstance(filename,str) or not GALLERY_FILENAME_PATTERN.fullmatch(filename): return None
    root=Path(media_root()).resolve()
    path=(root/filename).resolve()
    return path if path.parent==root else None

def gallery_photo_payload(photo,album,public=True):
    prefix='/api/public/gallery/photos' if public else '/api/admin/gallery/photos'
    result={
        'id':photo.id,'album_id':album.id,'album_title':album.title,'album_slug':album.slug,
        'category':album.category,'caption':photo.caption,'date':(photo.photo_date or album.album_date).isoformat() if photo.photo_date or album.album_date else None,
        'width':photo.width,'height':photo.height,'src':f'{prefix}/{photo.id}/image',
        'thumbnail':f'{prefix}/{photo.id}/thumbnail','published':photo.published,
    }
    if not public:
        result['photo_date']=photo.photo_date.isoformat() if photo.photo_date else ''
        result['sort_order']=photo.sort_order
    return result

def gallery_album_payload(s,album,public=False):
    filters=[GalleryPhoto.album_id==album.id,GalleryPhoto.deleted_at.is_(None)]
    if public: filters.append(GalleryPhoto.published.is_(True))
    photo_count=s.scalar(select(func.count()).select_from(GalleryPhoto).where(*filters)) or 0
    cover=s.get(GalleryPhoto,album.cover_photo_id) if album.cover_photo_id else None
    if not cover or cover.album_id!=album.id or cover.deleted_at is not None or (public and not cover.published):
        cover=s.scalar(select(GalleryPhoto).where(*filters).order_by(GalleryPhoto.sort_order,GalleryPhoto.id).limit(1))
    cover_url=f'/api/public/gallery/photos/{cover.id}/thumbnail' if public and cover else f'/api/admin/gallery/photos/{cover.id}/thumbnail' if cover else ''
    result={
        'id':album.id,'title':album.title,'slug':album.slug,'category':album.category,
        'description':album.description,'album_date':album.album_date.isoformat() if album.album_date else None,
        'sort_order':album.sort_order,'published':album.published,'cover_photo_id':cover.id if cover else None,
        'cover_url':cover_url,'photo_count':photo_count,
    }
    if not public:
        result['created_at']=album.created_at.isoformat()
        result['updated_at']=album.updated_at.isoformat()
    return result

def gallery_text(value,limit,field,allow_newlines=False):
    if not isinstance(value,str): raise HTTPException(422,f'{field} must be plain text.')
    value=value.strip()
    if len(value)>limit or any(ord(character)<32 and character not in ('\n\t' if allow_newlines else '') for character in value):
        raise HTTPException(422,f'{field} contains unsupported characters or is too long.')
    return value

def gallery_slug(title,s):
    base=re.sub(r'[^a-z0-9]+','-',title.casefold()).strip('-')[:160] or f'album-{uuid4().hex[:8]}'
    slug=base
    suffix=2
    while s.scalar(select(GalleryAlbum.id).where(GalleryAlbum.slug==slug)) is not None:
        suffix_text=f'-{suffix}'
        slug=f'{base[:180-len(suffix_text)]}{suffix_text}'
        suffix+=1
    return slug

@app.get('/api/public/gallery/albums')
def public_gallery_albums(response:Response,s:Session=Depends(db)):
    response.headers['Cache-Control']='public, max-age=30, stale-while-revalidate=60'
    albums=s.scalars(select(GalleryAlbum).where(GalleryAlbum.published.is_(True),GalleryAlbum.deleted_at.is_(None))
                     .order_by(GalleryAlbum.sort_order,GalleryAlbum.album_date.desc(),GalleryAlbum.id.desc()).limit(500)).all()
    return [gallery_album_payload(s,album,public=True) for album in albums]

@app.get('/api/public/gallery/photos')
def public_gallery_photos(response:Response,page:int=Query(default=1,ge=1,le=100000),page_size:int=Query(default=24,ge=1,le=60),
                         album_id:Optional[int]=Query(default=None,ge=1),search:Optional[str]=Query(default=None,max_length=120),
                         s:Session=Depends(db)):
    response.headers['Cache-Control']='public, max-age=30, stale-while-revalidate=60'
    filters=[GalleryPhoto.published.is_(True),GalleryPhoto.deleted_at.is_(None),GalleryAlbum.published.is_(True),GalleryAlbum.deleted_at.is_(None)]
    if album_id is not None: filters.append(GalleryPhoto.album_id==album_id)
    term=(search or '').strip().casefold()
    if term:
        escaped=term.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
        pattern=f'%{escaped}%'
        filters.append(or_(func.lower(GalleryPhoto.caption).like(pattern,escape='\\'),
                           func.lower(GalleryAlbum.title).like(pattern,escape='\\'),
                           func.lower(GalleryAlbum.description).like(pattern,escape='\\')))
    total=s.scalar(select(func.count()).select_from(GalleryPhoto).join(GalleryAlbum,GalleryAlbum.id==GalleryPhoto.album_id).where(*filters)) or 0
    rows=s.execute(select(GalleryPhoto,GalleryAlbum).join(GalleryAlbum,GalleryAlbum.id==GalleryPhoto.album_id).where(*filters)
                   .order_by(GalleryAlbum.sort_order,GalleryAlbum.album_date.desc(),GalleryPhoto.sort_order,GalleryPhoto.id)
                   .offset((page-1)*page_size).limit(page_size)).all()
    return {'items':[gallery_photo_payload(photo,album) for photo,album in rows],
            'total':total,'page':page,'page_size':page_size,'pages':math.ceil(total/page_size)}

@app.get('/api/public/gallery/photos/{photo_id}/{variant}')
def public_gallery_photo_file(photo_id:int,variant:Literal['image','thumbnail'],s:Session=Depends(db)):
    row=s.execute(select(GalleryPhoto,GalleryAlbum).join(GalleryAlbum,GalleryAlbum.id==GalleryPhoto.album_id)
                  .where(GalleryPhoto.id==photo_id,GalleryPhoto.deleted_at.is_(None),GalleryPhoto.published.is_(True),
                         GalleryAlbum.deleted_at.is_(None),GalleryAlbum.published.is_(True))).first()
    if not row: raise HTTPException(404,'Gallery photo not found')
    photo,album=row
    filename=photo.filename if variant=='image' else photo.thumbnail_filename
    path=gallery_file_path(filename)
    if not path or not path.is_file(): raise HTTPException(404,'Gallery photo not found')
    return FileResponse(path,media_type='image/webp',headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})

@app.get('/api/admin/gallery/albums')
def admin_gallery_albums(user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'gallery:read')
    albums=s.scalars(select(GalleryAlbum).where(GalleryAlbum.deleted_at.is_(None))
                     .order_by(GalleryAlbum.sort_order,GalleryAlbum.album_date.desc(),GalleryAlbum.id.desc()).limit(500)).all()
    return [gallery_album_payload(s,album) for album in albums]

@app.post('/api/admin/gallery/albums',status_code=201)
def create_gallery_album(body:GalleryAlbumCreate,request:Request,response:Response,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'gallery:edit'); csrf(request)
    title=gallery_text(body.title,160,'Album title')
    if not title: raise HTTPException(422,'Album title is required.')
    description=gallery_text(body.description,2000,'Description',allow_newlines=True)
    idempotency_payload={'title':title,'category':body.category,'description':description,
                         'album_date':body.album_date.isoformat() if body.album_date else None,'sort_order':body.sort_order}
    entry,replay=begin_create_idempotency(request,s,'admin:gallery:album:create',idempotency_payload,user)
    if replay:
        reference=replay_idempotency_result(entry,response,'gallery_album')
        try: album=s.get(GalleryAlbum,int(reference))
        except (TypeError,ValueError): album=None
        if not album or album.deleted_at is not None: raise HTTPException(410,'The original gallery album result is no longer available.')
        return gallery_album_payload(s,album)
    album=GalleryAlbum(title=title,slug=gallery_slug(title,s),category=body.category,
                       description=description,
                       album_date=body.album_date,sort_order=body.sort_order,published=False)
    s.add(album); s.flush()
    mark_idempotency_result(entry,'gallery_album',album.id,201)
    audit(s,audit_actor(user.account_id),'create','gallery_album',album.id,role=user.role,page='/admin/gallery',commit=False)
    s.commit(); s.refresh(album)
    return gallery_album_payload(s,album)

@app.patch('/api/admin/gallery/albums/{album_id}')
def update_gallery_album(album_id:int,body:GalleryAlbumUpdate,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    album=s.scalar(select(GalleryAlbum).where(GalleryAlbum.id==album_id,GalleryAlbum.deleted_at.is_(None)))
    if not album: raise HTTPException(404,'Gallery album not found')
    fields=provided_fields(body)
    if not fields: raise HTTPException(422,'Provide at least one album field to update.')
    if fields-{'published'}: require_permission(user,'gallery:edit')
    if 'published' in fields:
        require_permission(user,'gallery:publish')
        if body.published is None: raise HTTPException(422,'Published must be true or false.')
    for field in ('title','category','description','album_date','sort_order'):
        if field not in fields: continue
        value=getattr(body,field)
        if field=='title':
            value=gallery_text(value,160,'Album title')
            if not value: raise HTTPException(422,'Album title is required.')
        elif field=='description': value=gallery_text(value,2000,'Description',allow_newlines=True)
        elif field in {'category','sort_order'} and value is None: raise HTTPException(422,f'{field.replace("_"," ").title()} cannot be empty.')
        setattr(album,field,value)
    if 'cover_photo_id' in fields:
        cover_id=body.cover_photo_id
        if cover_id is not None:
            cover=s.scalar(select(GalleryPhoto).where(GalleryPhoto.id==cover_id,GalleryPhoto.album_id==album.id,GalleryPhoto.deleted_at.is_(None)))
            if not cover: raise HTTPException(422,'Choose an active photo from this album as its cover.')
        album.cover_photo_id=cover_id
    if 'published' in fields: album.published=body.published
    album.updated_at=datetime.now(timezone.utc)
    action='publish' if 'published' in fields and body.published else 'unpublish' if 'published' in fields else 'reorder' if fields=={'sort_order'} else 'update'
    s.commit()
    audit(s,audit_actor(user.account_id),action,'gallery_album',album.id,role=user.role,page='/admin/gallery')
    return gallery_album_payload(s,album)

@app.get('/api/admin/gallery/albums/{album_id}/photos')
def admin_gallery_album_photos(album_id:int,page:Optional[int]=Query(default=None,ge=1,le=100000),
                               page_size:Optional[int]=Query(default=None,ge=1,le=100),
                               user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'gallery:read')
    album=s.scalar(select(GalleryAlbum).where(GalleryAlbum.id==album_id,GalleryAlbum.deleted_at.is_(None)))
    if not album: raise HTTPException(404,'Gallery album not found')
    filters=(GalleryPhoto.album_id==album.id,GalleryPhoto.deleted_at.is_(None))
    query=select(GalleryPhoto).where(*filters).order_by(GalleryPhoto.sort_order,GalleryPhoto.id)
    if page is None and page_size is None:
        photos=s.scalars(query.limit(1000)).all()
        return [gallery_photo_payload(photo,album,public=False) for photo in photos]
    current_page=page or 1
    current_page_size=page_size or 60
    total=s.scalar(select(func.count()).select_from(GalleryPhoto).where(*filters)) or 0
    photos=s.scalars(query.offset((current_page-1)*current_page_size).limit(current_page_size)).all()
    return {'items':[gallery_photo_payload(photo,album,public=False) for photo in photos],
            'total':total,'page':current_page,'page_size':current_page_size,'pages':math.ceil(total/current_page_size)}

def resolve_idempotent_gallery_upload(s,entry,response,album):
    reference=replay_idempotency_result(entry,response,'gallery_upload')
    try:
        photo_ids=json.loads(reference)
    except (TypeError,ValueError):
        photo_ids=[]
    if not isinstance(photo_ids,list) or not photo_ids or any(not isinstance(photo_id,int) or isinstance(photo_id,bool) for photo_id in photo_ids):
        raise HTTPException(410,'The original gallery upload result is no longer available.')
    photos=s.scalars(select(GalleryPhoto).where(GalleryPhoto.id.in_(photo_ids),GalleryPhoto.album_id==album.id,
                                               GalleryPhoto.deleted_at.is_(None))).all()
    photos_by_id={photo.id:photo for photo in photos}
    if len(photos_by_id)!=len(photo_ids): raise HTTPException(410,'The original gallery upload result is no longer available.')
    return {'items':[gallery_photo_payload(photos_by_id[photo_id],album,public=False) for photo_id in photo_ids]}

@app.post('/api/admin/gallery/albums/{album_id}/photos',status_code=201,
          dependencies=[rate_limit_dependency('gallery-upload',10,60)])
def upload_gallery_photos(album_id:int,request:Request,response:Response,files:list[UploadFile]=File(...),
                          user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'gallery:upload'); csrf(request)
    album=s.scalar(select(GalleryAlbum).where(GalleryAlbum.id==album_id,GalleryAlbum.deleted_at.is_(None)))
    if not album: raise HTTPException(404,'Gallery album not found')
    if not files or len(files)>MAX_GALLERY_UPLOAD_FILES:
        raise HTTPException(413,'Upload between 1 and 10 images per batch.')
    root=Path(media_root())
    root.mkdir(mode=0o750,parents=True,exist_ok=True)
    written=[]
    try:
        processed=[]
        request_payload=[]
        for file in files:
            data=file.file.read(MAX_GALLERY_UPLOAD_BYTES+1)
            if len(data)>MAX_GALLERY_UPLOAD_BYTES: raise HTTPException(413,'Each image must be smaller than 5 MB.')
            scan_uploaded_content(data,MAX_GALLERY_UPLOAD_BYTES)
            request_payload.append({'sha256':hashlib.sha256(data).hexdigest()})
            try:
                with GALLERY_IMAGE_PROCESS_SLOTS:
                    original,thumbnail,width,height=process_gallery_image(data)
            except GalleryImageError as error: raise HTTPException(415,str(error))
            original_name=uuid4().hex+'.webp'; thumbnail_name=uuid4().hex+'.webp'
            for name,image_data in ((original_name,original),(thumbnail_name,thumbnail)):
                path=gallery_file_path(name)
                with path.open('xb') as image_file:
                    written.append(path)
                    image_file.write(image_data)
            processed.append((original_name,thumbnail_name,width,height))
        entry,replay=begin_create_idempotency(request,s,'admin:gallery:photos:create',request_payload,user)
        if replay:
            result=resolve_idempotent_gallery_upload(s,entry,response,album)
            for path in written:
                try: path.unlink(missing_ok=True)
                except OSError: pass
            written.clear()
            return result
        created=[]
        current_order=s.scalar(select(func.max(GalleryPhoto.sort_order)).where(GalleryPhoto.album_id==album.id,GalleryPhoto.deleted_at.is_(None)))
        for index,(original_name,thumbnail_name,width,height) in enumerate(processed):
            photo=GalleryPhoto(album_id=album.id,filename=original_name,thumbnail_filename=thumbnail_name,
                               width=width,height=height,caption='',sort_order=(current_order or -1)+index+1,published=False)
            s.add(photo); created.append(photo)
        s.flush()
        for photo in created:
            audit(s,audit_actor(user.account_id),'upload','gallery_photo',photo.id,role=user.role,page='/admin/gallery',commit=False)
        mark_idempotency_result(entry,'gallery_upload',json.dumps([photo.id for photo in created],separators=(',',':')),201)
        s.commit()
        return {'items':[gallery_photo_payload(photo,album,public=False) for photo in created]}
    except Exception:
        s.rollback()
        for path in written:
            try: path.unlink(missing_ok=True)
            except OSError: pass
        raise

@app.patch('/api/admin/gallery/photos/{photo_id}')
def update_gallery_photo(photo_id:int,body:GalleryPhotoUpdate,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    csrf(request)
    photo=s.scalar(select(GalleryPhoto).where(GalleryPhoto.id==photo_id,GalleryPhoto.deleted_at.is_(None)))
    if not photo: raise HTTPException(404,'Gallery photo not found')
    album=s.scalar(select(GalleryAlbum).where(GalleryAlbum.id==photo.album_id,GalleryAlbum.deleted_at.is_(None)))
    if not album: raise HTTPException(404,'Gallery photo not found')
    fields=provided_fields(body)
    if not fields: raise HTTPException(422,'Provide at least one photo field to update.')
    if fields-{'published'}: require_permission(user,'gallery:edit')
    if 'published' in fields:
        require_permission(user,'gallery:publish')
        if body.published is None: raise HTTPException(422,'Published must be true or false.')
    if 'caption' in fields: photo.caption=gallery_text(body.caption or '',500,'Caption')
    if 'photo_date' in fields: photo.photo_date=body.photo_date
    if 'sort_order' in fields:
        if body.sort_order is None: raise HTTPException(422,'Sort order must be a whole number.')
        photo.sort_order=body.sort_order
    if 'published' in fields: photo.published=body.published
    action='publish' if 'published' in fields and body.published else 'unpublish' if 'published' in fields else 'reorder' if fields=={'sort_order'} else 'update'
    s.commit()
    audit(s,audit_actor(user.account_id),action,'gallery_photo',photo.id,role=user.role,page='/admin/gallery')
    return gallery_photo_payload(photo,album,public=False)

@app.delete('/api/admin/gallery/photos/{photo_id}')
def delete_gallery_photo(photo_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'gallery:delete'); csrf(request)
    photo=s.scalar(select(GalleryPhoto).where(GalleryPhoto.id==photo_id,GalleryPhoto.deleted_at.is_(None)))
    if not photo: raise HTTPException(404,'Gallery photo not found')
    actor=audit_actor(user.account_id); now=datetime.now(timezone.utc)
    photo.deleted_at=now; photo.deleted_by=actor
    recycle_item(s,'gallery_photo',photo.id,photo.caption or f'Photo #{photo.id}',actor,{'album_id':photo.album_id},now)
    audit(s,actor,'delete','gallery_photo',photo.id,role=user.role,page='/admin/gallery',commit=False)
    s.commit()
    return {'deleted':True,'recoverable':True,'photo_id':photo.id}

@app.delete('/api/admin/gallery/albums/{album_id}')
def delete_gallery_album(album_id:int,request:Request,user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'gallery:delete'); csrf(request)
    album=s.scalar(select(GalleryAlbum).where(GalleryAlbum.id==album_id,GalleryAlbum.deleted_at.is_(None)))
    if not album: raise HTTPException(404,'Gallery album not found')
    now=datetime.now(timezone.utc); actor=audit_actor(user.account_id)
    active_photo_ids=[]
    photos=s.scalars(select(GalleryPhoto).where(GalleryPhoto.album_id==album.id,GalleryPhoto.deleted_at.is_(None))).all()
    for photo in photos:
        active_photo_ids.append(photo.id); photo.deleted_at=now; photo.deleted_by=actor
    album.deleted_at=now; album.deleted_by=actor
    recycle_item(s,'gallery_album',album.id,album.title,actor,{'active_photo_ids':active_photo_ids},now)
    audit(s,actor,'delete','gallery_album',album.id,role=user.role,page='/admin/gallery',commit=False)
    s.commit()
    return {'deleted':True,'recoverable':True,'album_id':album.id}

@app.get('/api/admin/gallery/photos/{photo_id}/{variant}')
def admin_gallery_photo_file(photo_id:int,variant:Literal['image','thumbnail'],user:Principal=Depends(current_admin),s:Session=Depends(db)):
    require_permission(user,'gallery:read')
    photo=s.scalar(select(GalleryPhoto).where(GalleryPhoto.id==photo_id,GalleryPhoto.deleted_at.is_(None)))
    if not photo: raise HTTPException(404,'Gallery photo not found')
    album=s.scalar(select(GalleryAlbum).where(GalleryAlbum.id==photo.album_id,GalleryAlbum.deleted_at.is_(None)))
    if not album: raise HTTPException(404,'Gallery photo not found')
    path=gallery_file_path(photo.filename if variant=='image' else photo.thumbnail_filename)
    if not path or not path.is_file(): raise HTTPException(404,'Gallery photo not found')
    return FileResponse(path,media_type='image/webp',headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})

ADMIN_PREVIEW_TEMPLATES={'index.html','events.html','team.html'}
@app.get('/admin/preview/{page}',include_in_schema=False)
def admin_preview_page(page:str,user:Principal=Depends(current_admin)):
    ensure_super_admin(user)
    if user.acting_as: raise HTTPException(403,'Preview is unavailable while viewing another admin account.')
    if page not in ADMIN_PREVIEW_TEMPLATES: raise HTTPException(404,'Preview page not found.')
    template=public_site_file(page)
    if not template: raise HTTPException(404,'Preview page not found.')
    content=template.read_bytes()
    head_marker=b'<head>'
    if head_marker not in content.lower(): raise HTTPException(500,'Preview template is unavailable.')
    insertion=content.lower().index(head_marker)+len(head_marker)
    content=content[:insertion]+b'<base href="/">'+content[insertion:]
    return Response(content=content,media_type='text/html',headers={'Cache-Control':'private, no-store'})

def page_view_identity(request,s):
    token=request.cookies.get('itclub_admin')
    if not token: return 'anonymous','anonymous'
    try: data=signer.loads(token,max_age=60*60*8)
    except (BadSignature,SignatureExpired): return 'anonymous','anonymous'
    digest=hashlib.sha256(token.encode()).hexdigest()
    row=s.scalar(select(AdminSession).where(AdminSession.token_hash==digest,AdminSession.revoked==False))
    if not row or row.expires_at.replace(tzinfo=timezone.utc)<datetime.now(timezone.utc): return 'anonymous','anonymous'
    username=data.get('user')
    if not isinstance(username,str): return 'anonymous','anonymous'
    if hmac.compare_digest(username.encode('utf-8'),ADMIN_USER.encode('utf-8')) and row.account_id is None:
        return 'super_admin','super_admin'
    account_id=data.get('account_id')
    if not isinstance(account_id,int) or row.account_id!=account_id: return 'anonymous','anonymous'
    account=s.get(RbacAccount,account_id)
    if not account or not account.active or account.deleted_at is not None or account.username!=username: return 'anonymous','anonymous'
    return f'account:{account.id}',account.role

def record_page_view_audit(request):
    with SessionLocal() as audit_session:
        try:
            actor,role=page_view_identity(request,audit_session)
            audit(audit_session,actor,'page_view','page',request.url.path,role=role,page=request.url.path)
        except Exception:
            audit_session.rollback()
            log_event('page_view_audit_error',logging.ERROR)

def attach_page_view_audit(response,request):
    previous_background=response.background
    async def finish_public_page_background():
        if previous_background is not None: await previous_background()
        await run_in_threadpool(record_page_view_audit,request)
    response.background=BackgroundTask(finish_public_page_background)

@app.middleware('http')
async def request_observability(request:Request,call_next):
    request_id=uuid4().hex
    request.state.request_id=request_id
    token=set_request_id(request_id)
    started=time.perf_counter()
    try:
        try:
            response=await asyncio.wait_for(call_next(request),timeout=API_REQUEST_TIMEOUT_SECONDS)
        except asyncio.TimeoutError:
            response=error_response(request,504,'Request timed out. Please retry.')
        except Exception as error:
            log_event('http_request_exception',logging.ERROR,exception_type=type(error).__name__)
            response=error_response(request,500,'Service temporarily unavailable')
        route=getattr(request.scope.get('route'),'path','/unmatched')
        if not isinstance(route,str) or len(route)>256: route='/unmatched'
        duration=time.perf_counter()-started
        record_http_request(request.method,route,response.status_code,duration)
        content_type=response.headers.get('content-type','').lower()
        page=request.url.path
        if (request.method=='GET' and response.status_code<400 and content_type.startswith('text/html')
                and not page.startswith('/api/') and len(page)<=256):
            attach_page_view_audit(response,request)
        response.headers['X-Request-ID']=request_id
        return response
    finally:
        reset_request_id(token)

COOKIE_AUTH_PATHS=('/api/admin','/api/super-admin','/api/member','/api/auth')
COOKIE_WRITE_METHODS={'POST','PUT','PATCH','DELETE'}
INTERNAL_HEALTH_PATHS={'/api/health','/api/health/live','/api/health/ready'}

@app.middleware('http')
async def request_boundary_policy(request:Request,call_next):
    if APP_ENV=='production' and request.url.scheme!='https' and request.url.path not in INTERNAL_HEALTH_PATHS:
        https_origin=next((origin for origin in cors_origins if origin.startswith('https://')),None)
        if not https_origin:
            return JSONResponse({'detail':'HTTPS origin is not configured.'},status_code=503)
        target=https_origin+request.url.path
        if request.url.query: target+='?'+request.url.query
        return RedirectResponse(target,status_code=308)
    path=request.url.path
    cookie_auth_path=path in COOKIE_AUTH_PATHS or any(path.startswith(prefix+'/') for prefix in COOKIE_AUTH_PATHS)
    if (cookie_auth_path and request.method in COOKIE_WRITE_METHODS and request.cookies.get('itclub_admin')
            and path!='/api/auth/login'):
        try: verify_cookie_csrf(request)
        except HTTPException as error: return JSONResponse({'detail':error.detail},status_code=error.status_code)
    return await call_next(request)

@app.middleware('http')
async def security_headers(request:Request,call_next):
    response=await call_next(request)
    response.headers['X-Content-Type-Options']='nosniff'
    reset_page=request.url.path=='/password-reset.html'
    response.headers['Referrer-Policy']='no-referrer' if reset_page else 'strict-origin-when-cross-origin'
    if reset_page: response.headers['Cache-Control']='no-store'
    sandbox_runner=request.url.path=='/code-runner.html'
    monaco_editor=request.url.path=='/programs.html'
    legacy_code_lab=request.url.path in {'/programs.html','/code-runner.html'}
    admin_preview=request.url.path in {f'/admin/preview/{page}' for page in ADMIN_PREVIEW_TEMPLATES}
    admin_gallery=request.url.path in {'/admin','/admin/','/admin/index.html'}
    response.headers['X-Frame-Options']='SAMEORIGIN' if sandbox_runner or admin_preview else 'DENY'
    response.headers['Permissions-Policy']='camera=(), microphone=(), geolocation=()'
    if legacy_code_lab:
        response.headers['Cross-Origin-Embedder-Policy']='require-corp'
    if monaco_editor:
        response.headers['Cross-Origin-Opener-Policy']='same-origin'
    if request.url.path=='/typescript/5.9.3/typescript.js':
        response.headers['Access-Control-Allow-Origin']='*'
        response.headers['Cross-Origin-Resource-Policy']='cross-origin'
    elif request.url.path=='/code-runner.js' or request.url.path.startswith(('/assets/vendor/pyodide/','/assets/vendor/sqljs/')):
        response.headers['Cross-Origin-Resource-Policy']='cross-origin'
    elif request.url.path.startswith(('/assets/vendor/typescript/',f'/{WEBR_ASSET_PREFIX}',f'/{RUBY_ASSET_PREFIX}',f'/{RUBY_WASI_ASSET_PREFIX}',f'/{WASI_SHIM_ASSET_PREFIX}',f'/{PHP_CLI_WASM_ASSET_PREFIX}',f'/{JAVA_WASM_ASSET_PREFIX}',f'/{CLANG_WASM_ASSET_PREFIX}')):
        response.headers['Cross-Origin-Resource-Policy']='same-origin'
    content_type=response.headers.get('content-type','')
    if request.url.path in {'/code-lab-worker.js',f'/{WEBR_ASSET_PREFIX}dist/webr-worker.js',f'/{JAVA_WASM_ASSET_PREFIX}worker-java.js'}:
        response.headers['Content-Security-Policy']=code_lab_worker_content_security_policy(str(request.base_url))
        response.headers['Cross-Origin-Resource-Policy']='same-origin'
        response.headers['Cross-Origin-Embedder-Policy']='require-corp'
    elif content_type.startswith('text/html'):
        page=public_site_file(request.url.path.rsplit('/',1)[-1]) if admin_preview else public_site_file(request.url.path.lstrip('/') or 'index.html')
        if not page and response.status_code==404: page=public_site_file('404.html')
        if not page and response.status_code>=500: page=public_site_file('500.html')
        content=page.read_bytes() if page else getattr(response,'body',None)
        if isinstance(content,bytes):
            websocket_sources=() if sandbox_runner else websocket_sources_for_origin(str(request.base_url),APP_ENV!='production')
            policy=legacy_content_security_policy(
                content,sandbox_runner,websocket_sources,monaco_editor,admin_preview,str(request.base_url).rstrip('/'),admin_gallery,
                report_uri='/api/security/csp-report',
            )
            header='Content-Security-Policy-Report-Only' if CSP_MODE=='report-only' else 'Content-Security-Policy'
            response.headers[header]=policy
    else:
        response.headers['Content-Security-Policy']=api_content_security_policy()
    cache_path=request.url.path
    private_path=reset_page or cache_path in {'/api','/admin'} or cache_path.startswith(('/api/','/admin/'))
    if response.status_code<400 and request.method in {'GET','HEAD'} and not private_path and 'cache-control' not in response.headers:
        if response.headers.get('content-type','').lower().startswith('text/html'):
            response.headers['Cache-Control']='public, max-age=0, must-revalidate'
        elif PurePosixPath(cache_path).suffix.lower() in STATIC_ASSET_SUFFIXES:
            version=request.query_params.get('v','')
            if re.fullmatch(r'[A-Za-z0-9._-]{1,80}',version):
                response.headers['Cache-Control']='public, max-age=31536000, immutable'
            else:
                response.headers['Cache-Control']='public, max-age=0, must-revalidate'
    if cache_path.startswith('/api/') and 'cache-control' not in response.headers:
        response.headers['Cache-Control']='private, no-store'
    if admin_preview or request.url.path in {'/api/admin','/api/member','/api/super-admin','/api/public/selection-check'} or request.url.path.startswith(('/api/admin/','/api/auth/','/api/member/','/api/super-admin/')):
        response.headers['Cache-Control']='private, no-store'
    if APP_ENV=='production' and request.url.scheme=='https':
        response.headers['Strict-Transport-Security']=f'max-age={HSTS_MAX_AGE_SECONDS}'
    return response

@app.post('/api/security/csp-report',include_in_schema=False,dependencies=[csp_report_rate_limit])
async def receive_csp_report(request:Request):
    declared_length=request.headers.get('content-length','')
    if declared_length:
        try: length=int(declared_length)
        except ValueError: raise HTTPException(400,'Invalid CSP report.')
        if length<0 or length>16384: raise HTTPException(413,'CSP report is too large.')
    raw=await request.body()
    if len(raw)>16384: raise HTTPException(413,'CSP report is too large.')
    try: payload=json.loads(raw)
    except (ValueError,UnicodeDecodeError): raise HTTPException(400,'Invalid CSP report.')
    if isinstance(payload,list) and payload and isinstance(payload[0],dict):
        payload=payload[0].get('body',payload[0])
    report=payload.get('csp-report',payload) if isinstance(payload,dict) else {}
    if not isinstance(report,dict): report={}
    directive=report.get('effective-directive') or report.get('violated-directive') or 'unknown'
    if not isinstance(directive,str): directive='unknown'
    directive=re.sub(r'[^A-Za-z0-9-]','',directive)[:64] or 'unknown'
    disposition=report.get('disposition','report')
    if disposition not in {'report','enforce'}: disposition='report'
    blocked=report.get('blocked-uri','')
    blocked_origin='unknown'
    if isinstance(blocked,str) and blocked:
        if blocked in {'inline','eval','wasm-eval','self'}:
            blocked_origin=blocked
        else:
            try:
                parsed=urlsplit(blocked)
                blocked_origin=re.sub(r'[^A-Za-z0-9.:-]','',parsed.hostname or parsed.scheme or 'unknown')[:253] or 'unknown'
            except ValueError:
                blocked_origin='unknown'
    log_event('csp_violation',logging.WARNING,csp_directive=directive,csp_disposition=disposition,csp_blocked_origin=blocked_origin)
    return Response(status_code=204,headers={'Cache-Control':'no-store'})

@app.get('/sitemap.xml',include_in_schema=False)
def public_sitemap(request:Request):
    configured=os.getenv('PUBLIC_SITE_URL','').strip()
    base=configured or (cors_origins[0] if APP_ENV=='production' else str(request.base_url).rstrip('/'))
    try: parsed=urlsplit(base); parsed.port
    except ValueError: raise HTTPException(500,'PUBLIC_SITE_URL must be a valid public origin.')
    if (parsed.scheme not in {'http','https'} or not parsed.netloc or not parsed.hostname or parsed.username or parsed.password
            or parsed.path not in ('','/') or parsed.query or parsed.fragment or (APP_ENV=='production' and parsed.scheme!='https')):
        raise HTTPException(500,'PUBLIC_SITE_URL must be an HTTP origin, and HTTPS in production.')
    origin=f'{parsed.scheme}://{parsed.netloc}'
    paths=('/','/events.html','/programs.html','/team.html','/results.html','/community.html','/join.html','/gallery.html','/privacy.html')
    entries=''.join(f'<url><loc>{xml_escape(origin+path)}</loc></url>' for path in paths)
    content=f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{entries}</urlset>'
    return Response(content,media_type='application/xml',headers={'Cache-Control':'public, max-age=3600'})

@app.get('/monaco/0.58.0/vs/{asset_path:path}',include_in_schema=False)
def versioned_monaco_asset(asset_path:str):
    asset=public_site_file(f'{MONACO_ASSET_PREFIX}{asset_path}')
    if not asset: raise HTTPException(404,'Not Found')
    return FileResponse(asset)

@app.get('/typescript/5.9.3/typescript.js',include_in_schema=False)
def pinned_typescript_asset():
    asset=public_site_file('assets/vendor/typescript/5.9.3/typescript.js')
    if not asset: raise HTTPException(404,'Not Found')
    return FileResponse(asset)

@app.get('/{site_path:path}',include_in_schema=False)
def public_site_route(site_path:str,request:Request):
    if not site_path: site_path='index.html'
    page=public_site_file(site_path)
    if page: return FileResponse(page,media_type='text/plain' if site_path.lower().endswith('.txt') else None)

    relative=PurePosixPath(site_path)
    first=relative.parts[0] if relative.parts else ''
    if first in PRIVATE_SITE_ROOTS or first.startswith('.') or first in {'api','docs','openapi.json','redoc'}:
        raise HTTPException(404,'Not Found')
    if relative.suffix.lower() in STATIC_ASSET_SUFFIXES:
        raise HTTPException(404,'Not Found')

    if 'text/html' in request.headers.get('accept','').lower():
        not_found=public_site_file('404.html')
        if not_found: return FileResponse(not_found,status_code=404,headers={'Cache-Control':'no-store'})
    raise HTTPException(404,'Not Found')
