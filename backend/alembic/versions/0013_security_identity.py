"""Add encrypted personal-data storage, session inventory, and audit chaining."""
import sqlalchemy as sa
from datetime import datetime
from alembic import op
from sqlalchemy import inspect

from app.audit_chain import AUDIT_CHAIN_GENESIS, audit_entry_hash, audit_timestamp_text, canonical_audit_entry, redact_audit_detail


revision = '0013_security_identity'
down_revision = '0012_gallery'
branch_labels = None
depends_on = None


def _add_column_if_missing(table, column):
    inspector = inspect(op.get_bind())
    if table in inspector.get_table_names() and column.name not in {item['name'] for item in inspector.get_columns(table)}:
        op.add_column(table, column)


def _ensure_admin_session_timestamps():
    bind = op.get_bind()
    inspector = inspect(bind)
    if 'admin_sessions' not in inspector.get_table_names():
        return

    timestamp_columns = ('created_at', 'last_active_at')
    columns = {column['name']: column for column in inspector.get_columns('admin_sessions')}
    for name in timestamp_columns:
        if name not in columns:
            op.add_column('admin_sessions', sa.Column(name, sa.DateTime(timezone=True), nullable=True))

    bind = op.get_bind()
    bind.execute(sa.text('UPDATE admin_sessions SET created_at=COALESCE(created_at, CURRENT_TIMESTAMP)'))
    bind.execute(sa.text('''
        UPDATE admin_sessions
        SET last_active_at=COALESCE(last_active_at, created_at, CURRENT_TIMESTAMP)
    '''))
    columns = {column['name']: column for column in inspect(bind).get_columns('admin_sessions')}
    if not any(columns[name]['nullable'] for name in timestamp_columns):
        return

    if bind.dialect.name == 'sqlite':
        with op.batch_alter_table('admin_sessions', recreate='always') as batch:
            for name in timestamp_columns:
                batch.alter_column(name, existing_type=sa.DateTime(timezone=True), nullable=False)
    else:
        for name in timestamp_columns:
            op.alter_column('admin_sessions', name, existing_type=sa.DateTime(timezone=True), nullable=False)


def upgrade():
    _add_column_if_missing('records', sa.Column('personal_data_ciphertext', sa.JSON(), nullable=True))
    _add_column_if_missing('records', sa.Column('email_lookup_hmac', sa.String(length=254), nullable=True))
    _add_column_if_missing('admin_sessions', sa.Column('device_label', sa.String(length=120), nullable=False, server_default=''))
    _ensure_admin_session_timestamps()
    _add_column_if_missing('audit_logs', sa.Column('source', sa.String(length=64), nullable=False, server_default=''))
    _add_column_if_missing('audit_logs', sa.Column('result', sa.String(length=16), nullable=False, server_default='success'))
    _add_column_if_missing('audit_logs', sa.Column('previous_hash', sa.String(length=64), nullable=True))
    _add_column_if_missing('audit_logs', sa.Column('entry_hash', sa.String(length=64), nullable=True))

    tables = set(inspect(op.get_bind()).get_table_names())
    if 'records' in tables:
        indexes = {index['name'] for index in inspect(op.get_bind()).get_indexes('records')}
        if 'ix_records_email_lookup_hmac' not in indexes:
            op.create_index('ix_records_email_lookup_hmac', 'records', ['email_lookup_hmac'], unique=False)
    if 'audit_chain_heads' not in tables:
        op.create_table(
            'audit_chain_heads',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('entry_hash', sa.String(length=64), nullable=False),
        )

    bind = op.get_bind()
    head = AUDIT_CHAIN_GENESIS
    if 'audit_logs' in tables:
        last_id = 0
        while True:
            rows = bind.execute(sa.text('''
                SELECT id, actor, action, resource, resource_id, detail, role, page, created_at
                FROM audit_logs
                WHERE action <> 'page_view' AND id > :last_id
                ORDER BY id
                LIMIT 500
            '''), {'last_id': last_id}).mappings().all()
            if not rows:
                break
            for row in rows:
                created_at = row['created_at']
                if isinstance(created_at, str):
                    created_at = datetime.fromisoformat(created_at)
                created_at = audit_timestamp_text(created_at)
                detail = redact_audit_detail(row['detail'])
                result = 'failure' if row['action'] == 'failed_login' else 'success'
                entry = canonical_audit_entry(
                    row['actor'], row['action'], row['resource'], row['resource_id'], detail,
                    row['role'], row['page'], '', result, created_at,
                )
                entry_hash = audit_entry_hash(head, entry)
                bind.execute(sa.text('''
                    UPDATE audit_logs SET detail=:detail, source=:source, result=:result, previous_hash=:previous_hash, entry_hash=:entry_hash
                    WHERE id=:id
                '''), {
                    'detail': detail, 'source': '', 'result': result, 'previous_hash': head, 'entry_hash': entry_hash, 'id': row['id'],
                })
                head = entry_hash
                last_id = row['id']

    existing_head = bind.execute(sa.text('SELECT id FROM audit_chain_heads WHERE id=1')).first()
    if existing_head:
        bind.execute(sa.text('UPDATE audit_chain_heads SET entry_hash=:entry_hash WHERE id=1'), {'entry_hash': head})
    else:
        bind.execute(sa.text('INSERT INTO audit_chain_heads (id, entry_hash) VALUES (1, :entry_hash)'), {'entry_hash': head})

    dialect = bind.dialect.name
    if dialect == 'sqlite' and 'audit_logs' in tables:
        op.execute('''
            CREATE TRIGGER IF NOT EXISTS audit_chain_no_update
            BEFORE UPDATE ON audit_logs WHEN OLD.entry_hash IS NOT NULL
            BEGIN SELECT RAISE(ABORT, 'security audit entries are append-only'); END
        ''')
        op.execute('''
            CREATE TRIGGER IF NOT EXISTS audit_chain_no_delete
            BEFORE DELETE ON audit_logs WHEN OLD.entry_hash IS NOT NULL
            BEGIN SELECT RAISE(ABORT, 'security audit entries are append-only'); END
        ''')
    elif dialect == 'postgresql' and 'audit_logs' in tables:
        op.execute('''
            CREATE OR REPLACE FUNCTION prevent_audit_chain_mutation() RETURNS trigger AS $$
            BEGIN
                IF OLD.entry_hash IS NOT NULL THEN
                    RAISE EXCEPTION 'security audit entries are append-only';
                END IF;
                RETURN OLD;
            END;
            $$ LANGUAGE plpgsql
        ''')
        op.execute('''
            CREATE TRIGGER audit_chain_no_update_or_delete
            BEFORE UPDATE OR DELETE ON audit_logs
            FOR EACH ROW EXECUTE FUNCTION prevent_audit_chain_mutation()
        ''')


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled; preserve encrypted records and audit evidence.')