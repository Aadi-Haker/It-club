"""Add editable site content and version history."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0011_full_site_content_versions'
down_revision='0010_admin_control_center_lifecycle'
branch_labels=None
depends_on=None


def upgrade():
    bind=op.get_bind()
    tables=set(inspect(bind).get_table_names())
    if 'site_settings' in tables:
        columns={column['name'] for column in inspect(bind).get_columns('site_settings')}
        if 'site_content' not in columns:
            op.add_column('site_settings',sa.Column('site_content',sa.JSON(),nullable=True))
    if 'content_versions' not in tables:
        op.create_table(
            'content_versions',
            sa.Column('id',sa.Integer(),nullable=False),
            sa.Column('item_type',sa.String(length=32),nullable=False),
            sa.Column('item_id',sa.String(length=80),nullable=False),
            sa.Column('version',sa.Integer(),nullable=False),
            sa.Column('snapshot',sa.JSON(),nullable=False),
            sa.Column('edited_by',sa.String(length=120),nullable=False),
            sa.Column('created_at',sa.DateTime(timezone=True),nullable=False),
            sa.PrimaryKeyConstraint('id'),
        )
        op.create_index('ix_content_versions_item_type','content_versions',['item_type'],unique=False)
        op.create_index('ix_content_versions_item_id','content_versions',['item_id'],unique=False)
        op.create_index('ix_content_versions_created_at','content_versions',['created_at'],unique=False)
        op.create_index('ix_content_versions_item_version','content_versions',['item_type','item_id','version'],unique=True)
    else:
        inspector=inspect(bind)
        indexes={index['name'] for index in inspector.get_indexes('content_versions')}
        constraints={constraint.get('name') for constraint in inspector.get_unique_constraints('content_versions')}
        if 'ix_content_versions_item_version' not in indexes and 'uq_content_versions_item_version' not in constraints:
            op.create_index('ix_content_versions_item_version','content_versions',['item_type','item_id','version'],unique=True)


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to protect site content and version history.')