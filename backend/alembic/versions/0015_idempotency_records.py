"""Add scoped, expiring idempotency records for create operations."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect


revision = '0015_idempotency_records'
down_revision = '0014_session_rotation_password_resets'
branch_labels = None
depends_on = None


def upgrade():
    if 'idempotency_records' not in set(inspect(op.get_bind()).get_table_names()):
        op.create_table(
            'idempotency_records',
            sa.Column('id',sa.Integer(),primary_key=True),
            sa.Column('principal_scope',sa.String(length=120),nullable=False),
            sa.Column('operation',sa.String(length=120),nullable=False),
            sa.Column('key_digest',sa.String(length=64),nullable=False),
            sa.Column('request_digest',sa.String(length=64),nullable=False),
            sa.Column('result_type',sa.String(length=32),nullable=True),
            sa.Column('result_reference',sa.String(length=512),nullable=True),
            sa.Column('response_status',sa.Integer(),nullable=False,server_default='200'),
            sa.Column('created_at',sa.DateTime(timezone=True),nullable=False,server_default=sa.text('CURRENT_TIMESTAMP')),
            sa.Column('expires_at',sa.DateTime(timezone=True),nullable=False),
            sa.UniqueConstraint('principal_scope','operation','key_digest',name='uq_idempotency_scope_operation_key'),
        )
    indexes={index['name'] for index in inspect(op.get_bind()).get_indexes('idempotency_records')}
    if 'ix_idempotency_records_expires_at' not in indexes:
        op.create_index('ix_idempotency_records_expires_at','idempotency_records',['expires_at'],unique=False)


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled; retain create-request replay records through the forward recovery window.')