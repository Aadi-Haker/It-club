"""Add rotating session families and single-use password reset tokens."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect


revision = '0014_session_rotation_password_resets'
down_revision = '0013_security_identity'
branch_labels = None
depends_on = None


def _add_column_if_missing(table, column):
    inspector = inspect(op.get_bind())
    if table in inspector.get_table_names() and column.name not in {item['name'] for item in inspector.get_columns(table)}:
        op.add_column(table, column)


def upgrade():
    _add_column_if_missing('admin_sessions', sa.Column('family_id', sa.String(length=32), nullable=True))
    _add_column_if_missing('admin_sessions', sa.Column('generation', sa.Integer(), nullable=False, server_default='0'))
    _add_column_if_missing('admin_sessions', sa.Column('previous_token_hash', sa.String(length=64), nullable=True))
    _add_column_if_missing('admin_sessions', sa.Column('rotated_at', sa.DateTime(timezone=True), nullable=True))

    inspector = inspect(op.get_bind())
    if 'admin_sessions' in inspector.get_table_names():
        family_index_exists = any(index.get('unique') and index.get('column_names') == ['family_id']
                                  for index in inspector.get_indexes('admin_sessions'))
        if not family_index_exists:
            op.create_index('uq_admin_sessions_family_id', 'admin_sessions', ['family_id'], unique=True)

    if 'password_reset_tokens' not in set(inspect(op.get_bind()).get_table_names()):
        op.create_table(
            'password_reset_tokens',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('account_id', sa.Integer(), sa.ForeignKey('rbac_accounts.id'), nullable=False),
            sa.Column('token_hash', sa.String(length=64), nullable=False, unique=True),
            sa.Column('issued_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('CURRENT_TIMESTAMP')),
            sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('consumed_at', sa.DateTime(timezone=True), nullable=True),
            sa.Column('invalidated_at', sa.DateTime(timezone=True), nullable=True),
        )
    indexes = {index['name'] for index in inspect(op.get_bind()).get_indexes('password_reset_tokens')}
    if 'ix_password_reset_tokens_account_id' not in indexes:
        op.create_index('ix_password_reset_tokens_account_id', 'password_reset_tokens', ['account_id'], unique=False)
    if 'ix_password_reset_tokens_expires_at' not in indexes:
        op.create_index('ix_password_reset_tokens_expires_at', 'password_reset_tokens', ['expires_at'], unique=False)


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled; revoke sessions and use forward recovery.')