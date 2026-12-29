"""Persist administrator contact replies and email delivery state."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect


revision = '0016_contact_message_replies'
down_revision = '0015_idempotency_records'
branch_labels = None
depends_on = None


def upgrade():
    if 'message_replies' not in set(inspect(op.get_bind()).get_table_names()):
        op.create_table(
            'message_replies',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('public_id', sa.String(length=40), nullable=False, unique=True),
            sa.Column('record_id', sa.Integer(), sa.ForeignKey('records.id'), nullable=False),
            sa.Column('author', sa.String(length=120), nullable=False),
            sa.Column('body', sa.Text(), nullable=False, server_default=''),
            sa.Column('body_ciphertext', sa.JSON(), nullable=True),
            sa.Column('delivery_status', sa.String(length=16), nullable=False, server_default='pending'),
            sa.Column('delivery_attempts', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('delivery_error', sa.String(length=64), nullable=True),
            sa.Column('delivered_at', sa.DateTime(timezone=True), nullable=True),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('CURRENT_TIMESTAMP')),
        )
    indexes = {index['name'] for index in inspect(op.get_bind()).get_indexes('message_replies')}
    for name, columns in (
        ('ix_message_replies_public_id', ['public_id']),
        ('ix_message_replies_record_id', ['record_id']),
        ('ix_message_replies_delivery_status', ['delivery_status']),
        ('ix_message_replies_created_at', ['created_at']),
    ):
        if name not in indexes:
            op.create_index(name, 'message_replies', columns, unique=False)


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled; preserve administrator correspondence and delivery history.')
