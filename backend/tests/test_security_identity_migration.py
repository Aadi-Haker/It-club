import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.audit_chain import AUDIT_CHAIN_GENESIS, audit_entry_hash, audit_timestamp_text, canonical_audit_entry


MIGRATION_PATH = Path(__file__).resolve().parents[1] / 'alembic' / 'versions' / '0013_security_identity.py'
SPEC = importlib.util.spec_from_file_location('security_identity_migration', MIGRATION_PATH)
MIGRATION = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MIGRATION)


def test_security_migration_adds_columns_redacts_and_protects_legacy_audit_chain():
    engine = sa.create_engine('sqlite://')
    with engine.begin() as connection:
        connection.execute(sa.text('CREATE TABLE records (id INTEGER PRIMARY KEY)'))
        connection.execute(sa.text('CREATE TABLE admin_sessions (id INTEGER PRIMARY KEY, token_hash VARCHAR(64), expires_at DATETIME, revoked BOOLEAN, account_id INTEGER)'))
        connection.execute(sa.text('''CREATE TABLE audit_logs (
            id INTEGER PRIMARY KEY, actor VARCHAR(120), action VARCHAR(80), resource VARCHAR(80),
            resource_id VARCHAR(80), detail TEXT, role VARCHAR(16), page VARCHAR(256), created_at DATETIME
        )'''))
        connection.execute(sa.text('''INSERT INTO audit_logs
            (id, actor, action, resource, resource_id, detail, role, page, created_at)
            VALUES (1, 'anonymous', 'failed_login', 'auth', 'login',
                    '{"password":"do-not-keep","email":"student@example.test"}',
                    'admin', '/admin', '2026-12-28 00:00:00')'''))
        connection.execute(sa.text('''INSERT INTO audit_logs
            (id, actor, action, resource, resource_id, detail, role, page, created_at)
            VALUES (2, 'anonymous', 'page_view', 'page', '/index.html', '',
                    'anonymous', '/', '2026-12-28 00:00:01')'''))

        context = MigrationContext.configure(connection)
        with Operations.context(context):
            MIGRATION.upgrade()

        row = connection.execute(sa.text('SELECT * FROM audit_logs WHERE id=1')).mappings().one()
        timestamp = audit_timestamp_text(row['created_at'])
        entry = canonical_audit_entry(row['actor'], row['action'], row['resource'], row['resource_id'],
                                      row['detail'], row['role'], row['page'], row['source'], row['result'], timestamp)
        expected_hash = audit_entry_hash(AUDIT_CHAIN_GENESIS, entry)
        assert row['previous_hash'] == AUDIT_CHAIN_GENESIS
        assert row['entry_hash'] == expected_hash
        assert row['result'] == 'failure'
        assert 'do-not-keep' not in row['detail']
        assert 'student@example.test' not in row['detail']
        assert connection.execute(sa.text('SELECT entry_hash FROM audit_chain_heads WHERE id=1')).scalar_one() == expected_hash
        with pytest.raises(sa.exc.IntegrityError):
            connection.execute(sa.text("UPDATE audit_logs SET detail='altered' WHERE id=1"))
        connection.execute(sa.text("DELETE FROM audit_logs WHERE action='page_view'"))

    engine.dispose()