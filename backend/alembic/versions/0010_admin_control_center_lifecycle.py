"""Add recoverable deletes and richer activity metadata."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0010_admin_control_center_lifecycle'
down_revision='0009_registration_email_guards'
branch_labels=None
depends_on=None


def upgrade():
    bind=op.get_bind()
    if bind.dialect.name=='postgresql':
        op.alter_column(
            'alembic_version','version_num',
            existing_type=sa.String(length=32),
            type_=sa.String(length=64),
            existing_nullable=False,
        )
    inspector=inspect(bind)
    tables=set(inspector.get_table_names())
    for table in ('records','rbac_accounts','member_drafts'):
        if table not in tables:
            continue
        columns={column['name'] for column in inspect(bind).get_columns(table)}
        if 'deleted_at' not in columns:
            op.add_column(table,sa.Column('deleted_at',sa.DateTime(timezone=True),nullable=True))
        if 'deleted_by' not in columns:
            op.add_column(table,sa.Column('deleted_by',sa.String(length=120),nullable=True))
        index_name=f'ix_{table}_deleted_at'
        existing_indexes={index['name'] for index in inspect(bind).get_indexes(table)}
        if index_name not in existing_indexes:
            op.create_index(index_name,table,['deleted_at'],unique=False)

    if 'audit_logs' in tables:
        columns={column['name'] for column in inspect(bind).get_columns('audit_logs')}
        if 'role' not in columns:
            op.add_column('audit_logs',sa.Column('role',sa.String(length=16),nullable=False,server_default='unknown'))
        if 'page' not in columns:
            op.add_column('audit_logs',sa.Column('page',sa.String(length=256),nullable=False,server_default=''))

    if 'recycle_bin_items' not in tables:
        op.create_table(
            'recycle_bin_items',
            sa.Column('id',sa.Integer(),nullable=False),
            sa.Column('item_type',sa.String(length=32),nullable=False),
            sa.Column('item_id',sa.String(length=80),nullable=False),
            sa.Column('label',sa.String(length=200),nullable=False),
            sa.Column('snapshot',sa.JSON(),nullable=False,server_default=sa.text("'{}'")),
            sa.Column('deleted_by',sa.String(length=120),nullable=False),
            sa.Column('deleted_at',sa.DateTime(timezone=True),nullable=False),
            sa.PrimaryKeyConstraint('id'),
        )
        op.create_index('ix_recycle_bin_items_item_type','recycle_bin_items',['item_type'],unique=False)
        op.create_index('ix_recycle_bin_items_item_id','recycle_bin_items',['item_id'],unique=False)
        op.create_index('ix_recycle_bin_items_deleted_at','recycle_bin_items',['deleted_at'],unique=False)


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to protect recoverable content and audit history.')