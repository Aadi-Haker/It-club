import hashlib
import json
import re
from datetime import datetime, timezone


AUDIT_CHAIN_GENESIS = '0' * 64


def canonical_audit_entry(actor, action, resource, resource_id, detail, role, page, source, result, created_at):
    return json.dumps({
        'actor': actor,
        'action': action,
        'resource': resource,
        'resource_id': resource_id,
        'detail': detail,
        'role': role,
        'page': page,
        'source': source,
        'result': result,
        'created_at': created_at,
    }, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def audit_entry_hash(previous_hash, entry):
    return hashlib.sha256(f'{previous_hash}:{entry}'.encode('utf-8')).hexdigest()


def audit_timestamp_text(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def redact_audit_detail(detail):
    text = str(detail or '')
    try:
        value = json.loads(text)
    except (ValueError, TypeError):
        value = None
    sensitive = re.compile(r'(password|secret|token|authorization|cookie|email|phone|totp|mfa)', re.I)

    def redact(value):
        if isinstance(value, dict):
            return {key: ('[redacted]' if sensitive.search(str(key)) else redact(item)) for key, item in value.items()}
        if isinstance(value, list):
            return [redact(item) for item in value]
        return value

    if isinstance(value, (dict, list)):
        text = json.dumps(redact(value), ensure_ascii=False, separators=(',', ':'))
    text = re.sub(r'(?i)\b(password|secret|token|authorization|cookie|totp|mfa)\s*[:=]\s*([^,\n;]+)', r'\1=[redacted]', text)
    text = re.sub(r'(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b', '[redacted-email]', text)
    text = re.sub(r'(?<!\d)(?:\+?977[- ]?)?9[678]\d{8}(?!\d)', '[redacted-phone]', text)
    return text[:1000]