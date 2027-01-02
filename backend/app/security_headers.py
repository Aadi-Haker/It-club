import base64
import hashlib
import ipaddress
import re
from urllib.parse import urlsplit

_INLINE_SCRIPT = re.compile(rb"<script\b([^>]*)>(.*?)</script\s*>", re.IGNORECASE | re.DOTALL)
_INLINE_STYLE = re.compile(rb"<style\b([^>]*)>(.*?)</style\s*>", re.IGNORECASE | re.DOTALL)


def _content_hashes(pattern, content):
    hashes = []
    for attributes, body in pattern.findall(content):
        if re.search(rb"\bsrc\s*=", attributes, re.IGNORECASE):
            continue
        if body.strip():
            normalized_body=body.replace(b"\r\n",b"\n").replace(b"\r",b"\n")
            digest = base64.b64encode(hashlib.sha256(normalized_body).digest()).decode("ascii")
            hashes.append(f"'sha256-{digest}'")
    return hashes


def websocket_sources_for_origin(origin, local_development=False):
    try:
        parsed=urlsplit(origin)
        hostname=(parsed.hostname or '').lower().rstrip('.')
        port=parsed.port
    except ValueError:
        return ()
    if parsed.scheme not in {'http','https'} or not hostname or parsed.path not in ('','/') or parsed.query or parsed.fragment or parsed.username or parsed.password:
        return ()
    try:
        address=ipaddress.ip_address(hostname)
        is_loopback=address.is_loopback
        valid_hostname=True
    except ValueError:
        is_loopback=hostname=='localhost'
        valid_hostname=len(hostname)<=253 and all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?',label) for label in hostname.split('.'))
    if not valid_hostname or (port is not None and not 1<=port<=65535):
        return ()
    host=f'[{hostname}]' if ':' in hostname else hostname
    websocket_scheme='wss' if parsed.scheme=='https' else 'ws'
    default_port=443 if parsed.scheme=='https' else 80
    source=f'{websocket_scheme}://{host}{f":{port}" if port and port!=default_port else ""}'
    sources=[source]
    if local_development and is_loopback:
        local_source=f'ws://{host}:18001'
        if local_source not in sources: sources.append(local_source)
    return tuple(sources)


def legacy_content_security_policy(content, sandbox_runner=False, websocket_sources=(), monaco_editor=False, admin_preview=False, site_origin=None, image_previews=False, report_uri=None):
    script_sources = ["'self'", "'wasm-unsafe-eval'"]
    style_sources = ["'self'", "https://fonts.googleapis.com"]
    if sandbox_runner:
        script_sources.append("'unsafe-eval'")
    elif monaco_editor:
        script_sources.append("'unsafe-eval'")
        script_sources.append("blob:")
        script_sources.extend(_content_hashes(_INLINE_SCRIPT, content))
        style_sources.append("blob:")
    else:
        script_sources.append("https://cdn.jsdelivr.net")
        script_sources.extend(_content_hashes(_INLINE_SCRIPT, content))
        style_sources.extend(_content_hashes(_INLINE_STYLE, content))
        style_sources.append("blob:")
    frame_ancestors = "'self'" if sandbox_runner or admin_preview else "'none'"
    if sandbox_runner:
        connect_sources = ["'self'"]
    elif monaco_editor:
        try:
            parsed_origin = urlsplit(site_origin or "")
            authority = parsed_origin.netloc
            if (parsed_origin.scheme not in {"http", "https"} or not parsed_origin.hostname or parsed_origin.username
                    or parsed_origin.password or not re.fullmatch(r"[A-Za-z0-9.\[\]:-]+", authority)):
                raise ValueError
            parsed_origin.port
            base_origin = f"{parsed_origin.scheme}://{authority}"
            connect_sources = [
                f"{base_origin}/assets/vendor/pyodide/",
                f"{base_origin}/assets/vendor/sqljs/",
                f"{base_origin}/api/public/site-settings",
                f"{base_origin}/api/public/site-content",
                f"{base_origin}/api/local/code-lab/status",
                f"{base_origin}/api/local/code-lab/terminal",
                f"{base_origin}/api/local/code-lab/terminal/",
                f"{base_origin}/assets/vendor/java-wasm/0.1.0/",
                f"{base_origin}/assets/vendor/yowasp-clang/21.1.4-3/",
                *websocket_sources,
            ]
        except (TypeError, ValueError):
            connect_sources = ["'none'"]
    else:
        connect_sources = ["'self'", *websocket_sources, "https://cdn.jsdelivr.net"]
    font_sources = "'self' https://fonts.gstatic.com data:" if monaco_editor else "'self' https://fonts.gstatic.com"
    directives = (
        "default-src 'self'",
        f"script-src {' '.join(script_sources)}",
        f"style-src {' '.join(style_sources)}",
        f"img-src 'self' data:{' blob:' if admin_preview or image_previews else ''}",
        f"font-src {font_sources}",
        f"connect-src {' '.join(connect_sources)}",
        "worker-src 'self' blob: data:",
        "frame-src 'self' blob: data:",
        "media-src 'self' data:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        f"frame-ancestors {frame_ancestors}",
    )
    if monaco_editor:
        directives += ("style-src-attr 'unsafe-inline'", f"style-src-elem {' '.join(style_sources)} 'unsafe-inline'")
    elif not sandbox_runner:
        directives += (f"style-src-elem {' '.join(style_sources)}",)
    if report_uri:
        directives += (f'report-uri {report_uri}',)
    return "; ".join(directives)


def code_lab_worker_content_security_policy(origin):
    try:
        parsed = urlsplit(origin)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError
        authority = parsed.netloc
        if not re.fullmatch(r"[A-Za-z0-9.\[\]:-]+", authority):
            raise ValueError
        parsed.port
        runtime_sources = (
            f"{parsed.scheme}://{authority}/assets/vendor/pyodide/",
            f"{parsed.scheme}://{authority}/assets/vendor/sqljs/",
            f"{parsed.scheme}://{authority}/assets/vendor/php-cli-wasm/0.2.0/",
            f"{parsed.scheme}://{authority}/assets/vendor/webr/0.6.1/",
            f"{parsed.scheme}://{authority}/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/",
            f"{parsed.scheme}://{authority}/assets/vendor/java-wasm/0.1.0/",
            f"{parsed.scheme}://{authority}/assets/vendor/yowasp-clang/21.1.4-3/",
            f"{parsed.scheme}://{authority}/assets/vendor/browser-wasi-shim/0.4.2/",
        )
    except (TypeError, ValueError):
        runtime_sources = ()
    connect_sources = " ".join(runtime_sources) if runtime_sources else "'none'"
    return "; ".join((
        "default-src 'none'",
        "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'",
        f"connect-src {connect_sources}",
        "worker-src 'self' blob: data:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
    ))


def api_content_security_policy():
    return "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'"