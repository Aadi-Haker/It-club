import hashlib
import hmac
import json
import re
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import IdempotencyRecord


IDEMPOTENCY_TTL_SECONDS=86400
IDEMPOTENCY_KEY_PATTERN=re.compile(r'[A-Za-z0-9._~-]{16,128}\Z')


def _request_digest(payload,operation,secret):
    def serialize(value):
        if isinstance(value,(date,datetime)):
            return value.isoformat()
        raise TypeError('Idempotency payload must be JSON serializable.')

    try:
        encoded=json.dumps(payload,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False,default=serialize).encode('utf-8')
    except (TypeError,ValueError,RecursionError):
        raise HTTPException(422,'Create request cannot be safely fingerprinted.') from None
    message=b'idempotency-request:'+operation.encode('utf-8')+b'\0'+encoded
    return hmac.new(secret.encode('utf-8'),message,hashlib.sha256).hexdigest()


def begin_idempotency(session:Session,request:Request,operation:str,principal_scope:str,payload,secret:str,
                      now:datetime|None=None,ttl_seconds:int=IDEMPOTENCY_TTL_SECONDS):
    key=request.headers.get('Idempotency-Key')
    if key is None:
        return None,False
    if not IDEMPOTENCY_KEY_PATTERN.fullmatch(key):
        raise HTTPException(400,'Idempotency-Key must contain 16 to 128 safe characters.')
    now=now or datetime.now(timezone.utc)
    key_digest=hmac.new(secret.encode('utf-8'),b'idempotency-key:'+key.encode('ascii'),hashlib.sha256).hexdigest()
    request_digest=_request_digest(payload,operation,secret)
    filters=(IdempotencyRecord.principal_scope==principal_scope,
             IdempotencyRecord.operation==operation,IdempotencyRecord.key_digest==key_digest)
    existing=session.scalar(select(IdempotencyRecord).where(*filters))

    def resolve_existing(entry):
        if not hmac.compare_digest(entry.request_digest,request_digest):
            raise HTTPException(409,'This Idempotency-Key was already used with a different request.')
        if not entry.result_type or entry.result_reference is None:
            raise HTTPException(409,'The original create request is still being processed; retry shortly.')
        return entry,True

    if existing is not None:
        expires_at=existing.expires_at
        if expires_at.tzinfo is None:
            expires_at=expires_at.replace(tzinfo=timezone.utc)
        if expires_at>now:
            return resolve_existing(existing)
        session.delete(existing)
        session.flush()

    entry=IdempotencyRecord(
        principal_scope=principal_scope,
        operation=operation,
        key_digest=key_digest,
        request_digest=request_digest,
        created_at=now,
        expires_at=now+timedelta(seconds=ttl_seconds),
    )
    try:
        with session.begin_nested():
            session.add(entry)
            session.flush()
    except IntegrityError:
        existing=session.scalar(select(IdempotencyRecord).where(*filters))
        if existing is None:
            raise HTTPException(409,'The original create request is still being processed; retry shortly.') from None
        return resolve_existing(existing)
    return entry,False


def mark_idempotency_result(entry:IdempotencyRecord|None,result_type:str,result_reference,status_code:int):
    if entry is None:
        return
    entry.result_type=result_type
    entry.result_reference=str(result_reference)
    entry.response_status=status_code


def replay_idempotency_result(entry:IdempotencyRecord,response:Response,result_type:str):
    if entry.result_type!=result_type or entry.result_reference is None:
        raise HTTPException(409,'The original create result is no longer available.')
    response.status_code=entry.response_status
    response.headers['Idempotency-Replayed']='true'
    return entry.result_reference