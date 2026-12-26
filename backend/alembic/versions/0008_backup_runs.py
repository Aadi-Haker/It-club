"""Track idempotent background backup runs."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0008_backup_runs'
down_revision='0007_admin_totp_mfa'
branch_labels=None
depends_on=None

def upgrade():
    if 'backup_runs' in inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        'backup_runs',
        sa.Column('id',sa.Integer(),nullable=False),
        sa.Column('task_id',sa.String(length=36),nullable=False),
        sa.Column('idempotency_key',sa.String(length=128),nullable=False),
        sa.Column('kind',sa.String(length=16),nullable=False),
        sa.Column('status',sa.String(length=16),nullable=False),
        sa.Column('artifact_path',sa.Text(),nullable=True),
        sa.Column('sha256',sa.String(length=64),nullable=True),
        sa.Column('size_bytes',sa.Integer(),nullable=True),
        sa.Column('error_code',sa.String(length=64),nullable=True),
        sa.Column('created_at',sa.DateTime(timezone=True),nullable=False),
        sa.Column('updated_at',sa.DateTime(timezone=True),nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_backup_runs_task_id','backup_runs',['task_id'],unique=True)
    op.create_index('ix_backup_runs_idempotency_key','backup_runs',['idempotency_key'],unique=True)
    op.create_index('ix_backup_runs_kind','backup_runs',['kind'],unique=False)
    op.create_index('ix_backup_runs_status','backup_runs',['status'],unique=False)
    op.create_index('ix_backup_runs_created_at','backup_runs',['created_at'],unique=False)

def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to preserve backup task history.')