import argparse
import hmac
import json
import os

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker

from app.kms import KmsUnavailable, OpenBaoTransit
from app.models import MembershipEmailGuard, Record, RegistrationEmailGuard
from app.settings import database_url_from_env


PRIVATE_KINDS = ('membership', 'registration', 'contact')
BATCH_SIZE = 100


def kms_client_from_env():
    return OpenBaoTransit(
        os.getenv('KMS_TRANSIT_URL', '').strip(),
        os.getenv('KMS_TOKEN', '').strip(),
        os.getenv('KMS_PII_KEY', 'itclub-pii').strip(),
        os.getenv('KMS_LOOKUP_KEY', 'itclub-email-index').strip(),
        timeout=3,
        require_tls=os.getenv('APP_ENV', '').strip().lower() == 'production',
        ca_file=os.getenv('KMS_CA_FILE', '').strip(),
        renewal_enabled=os.getenv('KMS_TOKEN_RENEWAL_ENABLED', 'false').strip().lower() == 'true',
        renewal_interval=int(os.getenv('KMS_TOKEN_RENEWAL_INTERVAL_SECONDS', '21600')),
    )


def aad(public_id, field):
    return f'itclub-record-v1:{public_id}:{field}'


def encrypt_values(client, record, values):
    payload = json.dumps(values['payload'] if isinstance(values['payload'], dict) else {},
                         ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    return {
        'format': 1,
        'name': client.encrypt(values['name'] or '', aad(record.public_id, 'name')),
        'email': client.encrypt(values['email'] or '', aad(record.public_id, 'email')),
        'payload': client.encrypt(payload, aad(record.public_id, 'payload')),
    }


def decrypt_values(client, record):
    envelope = record.personal_data_ciphertext
    payload = json.loads(client.decrypt(envelope['payload'], aad(record.public_id, 'payload')))
    if not isinstance(payload, dict):
        raise KmsUnavailable()
    return {
        'name': client.decrypt(envelope['name'], aad(record.public_id, 'name')),
        'email': client.decrypt(envelope['email'], aad(record.public_id, 'email')),
        'payload': payload,
    }


def guard_rows(session, client, model):
    while True:
        rows = session.scalars(select(model).where(~model.email_normalized.like('vault:v%'))
                               .order_by(model.email_normalized).limit(BATCH_SIZE)).all()
        if not rows:
            break
        for row in rows:
            row.email_normalized = client.hmac(row.email_normalized.strip().casefold())
        session.commit()


def ensure_record_guards(session, client):
    last_id = 0
    while True:
        records = session.scalars(select(Record).where(Record.id > last_id, Record.kind.in_(PRIVATE_KINDS))
                                 .order_by(Record.id).limit(BATCH_SIZE)).all()
        if not records:
            break
        for record in records:
            last_id = record.id
            values = decrypt_values(client, record)
            email = (values['email'] or '').strip().casefold()
            if not email:
                continue
            email_hash = client.hmac(email)
            record.email_lookup_hmac = email_hash
            if record.kind == 'membership' and not session.get(MembershipEmailGuard, email_hash):
                session.add(MembershipEmailGuard(email_normalized=email_hash))
            elif record.kind == 'registration':
                event_id = (values['payload'] or {}).get('event_id')
                if isinstance(event_id, str) and event_id and not session.get(
                        RegistrationEmailGuard, {'email_normalized': email_hash, 'event_public_id': event_id}):
                    session.add(RegistrationEmailGuard(email_normalized=email_hash, event_public_id=event_id))
        session.commit()


def verify(session, client, require_erased):
    missing = session.scalar(select(func.count()).select_from(Record).where(
        Record.kind.in_(PRIVATE_KINDS), Record.personal_data_ciphertext.is_(None))) or 0
    missing_lookup = session.scalar(select(func.count()).select_from(Record).where(
        Record.kind.in_(PRIVATE_KINDS), Record.email_lookup_hmac.is_(None))) or 0
    plain_guards = 0
    for model in (MembershipEmailGuard, RegistrationEmailGuard):
        plain_guards += session.scalar(select(func.count()).select_from(model).where(
            ~model.email_normalized.like('vault:v%'))) or 0
    plaintext_rows = 0
    missing_guards = 0
    lookup_mismatch = 0
    for record in session.scalars(select(Record).where(Record.kind.in_(PRIVATE_KINDS),
                                                       Record.personal_data_ciphertext.is_not(None))).all():
        has_payload = record.payload not in (None, {}, '')
        if record.name or record.email or has_payload:
            plaintext_rows += 1
        values = decrypt_values(client, record)
        expected_lookup = client.hmac((values['email'] or '').strip().casefold())
        if not record.email_lookup_hmac or not hmac.compare_digest(record.email_lookup_hmac, expected_lookup):
            lookup_mismatch += 1
        if record.kind in {'membership','registration'}:
            email = (values['email'] or '').strip().casefold()
            if email:
                email_hash = client.hmac(email)
                if record.kind == 'membership' and not session.get(MembershipEmailGuard, email_hash):
                    missing_guards += 1
                if record.kind == 'registration':
                    event_id = (values['payload'] or {}).get('event_id')
                    if isinstance(event_id, str) and event_id and not session.get(
                            RegistrationEmailGuard, {'email_normalized': email_hash, 'event_public_id': event_id}):
                        missing_guards += 1
    print(f'encrypted_records_missing={missing} lookup_hashes_missing={missing_lookup} lookup_hash_mismatch={lookup_mismatch} plaintext_records={plaintext_rows} unhashed_email_guards={plain_guards} missing_record_guards={missing_guards}')
    return missing == 0 and missing_lookup == 0 and lookup_mismatch == 0 and plain_guards == 0 and missing_guards == 0 and (not require_erased or plaintext_rows == 0)


def main():
    parser = argparse.ArgumentParser(description='Backfill or re-encrypt sensitive record fields using OpenBao Transit.')
    parser.add_argument('--apply', action='store_true', help='Persist the migration; otherwise report only.')
    parser.add_argument('--erase-plaintext', action='store_true', help='Clear legacy name/email/payload columns after encryption.')
    parser.add_argument('--rotate', action='store_true', help='Decrypt existing ciphertext and encrypt with the latest Transit key version.')
    parser.add_argument('--rotate-lookup-index', action='store_true', help='Recompute all email HMAC indexes using the configured lookup key.')
    parser.add_argument('--verify', action='store_true', help='Verify encryption and email-index coverage without modifying data.')
    parser.add_argument('--require-erased', action='store_true', help='Require all legacy plaintext columns to be empty during verification.')
    args = parser.parse_args()
    if args.erase_plaintext and not args.apply:
        parser.error('--erase-plaintext requires --apply.')
    if args.rotate and not args.apply:
        parser.error('--rotate requires --apply.')
    if args.rotate_lookup_index and not args.apply:
        parser.error('--rotate-lookup-index requires --apply.')

    engine = create_engine(database_url_from_env())
    session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with session_factory() as session:
        client = kms_client_from_env()
        if args.verify:
            raise SystemExit(0 if verify(session, client, args.require_erased) else 1)
        total = 0
        last_id = 0
        while True:
            rows = session.scalars(select(Record).where(Record.id > last_id, Record.kind.in_(PRIVATE_KINDS))
                                   .order_by(Record.id).limit(BATCH_SIZE)).all()
            if not rows:
                break
            for record in rows:
                last_id = record.id
                if record.personal_data_ciphertext and not args.rotate:
                    values = decrypt_values(client, record)
                    if args.rotate_lookup_index or not record.email_lookup_hmac:
                        record.email_lookup_hmac = client.hmac((values['email'] or '').strip().casefold())
                    if args.erase_plaintext:
                        record.name = ''
                        record.email = ''
                        record.payload = {}
                    total += 1
                    continue
                values = decrypt_values(client, record) if record.personal_data_ciphertext else {
                    'name': record.name or '', 'email': record.email or '',
                    'payload': record.payload if isinstance(record.payload, dict) else {},
                }
                record.personal_data_ciphertext = encrypt_values(client, record, values)
                record.email_lookup_hmac = client.hmac((values['email'] or '').strip().casefold())
                if args.erase_plaintext:
                    record.name = ''
                    record.email = ''
                    record.payload = {}
                total += 1
            if args.apply:
                session.commit()
            else:
                session.rollback()

        if args.apply:
            guard_rows(session, client, MembershipEmailGuard)
            guard_rows(session, client, RegistrationEmailGuard)
            ensure_record_guards(session, client)
        print(f'records_processed={total} mode={"apply" if args.apply else "dry-run"} erased={args.erase_plaintext}')


if __name__ == '__main__':
    main()