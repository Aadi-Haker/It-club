"""Normalize legacy record statuses into per-kind lifecycles."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0004_record_status_lifecycles'
down_revision='0003_argon2id_password_hashes'
branch_labels=None
depends_on=None

STATUS_TRANSLATIONS={
    'membership':{
        'approved':'selected','rejected':'not_selected','read':'new','replied':'new',
        'published':'new','draft':'new','cancelled':'new','completed':'new','archived':'new',
    },
    'registration':{
        'reviewing':'new','read':'approved','replied':'rejected','published':'approved',
        'draft':'new','cancelled':'rejected','completed':'approved','archived':'rejected',
    },
    'contact':{
        'reviewing':'new','approved':'read','rejected':'replied','published':'read',
        'draft':'new','cancelled':'replied','completed':'replied','archived':'replied',
    },
    'event':{
        'new':'draft','reviewing':'draft','approved':'published','rejected':'cancelled',
        'read':'draft','replied':'cancelled','archived':'cancelled',
    },
    'project':{
        'new':'draft','reviewing':'draft','approved':'published','rejected':'archived',
        'read':'draft','replied':'archived','cancelled':'archived','completed':'published',
    },
    'team':{
        'new':'draft','reviewing':'draft','approved':'published','rejected':'archived',
        'read':'draft','replied':'archived','cancelled':'archived','completed':'published',
    },
    'content':{
        'new':'draft','reviewing':'draft','approved':'published','rejected':'archived',
        'read':'draft','replied':'archived','cancelled':'archived','completed':'published',
    },
}

def upgrade():
    bind=op.get_bind()
    tables=set(inspect(bind).get_table_names())
    if 'records' not in tables:
        return
    columns={column['name'] for column in inspect(bind).get_columns('records')}
    if not {'kind','status'}<=columns:
        return
    statement=sa.text('UPDATE records SET status=:new_status WHERE kind=:kind AND status=:old_status')
    for kind,translations in STATUS_TRANSLATIONS.items():
        for old_status,new_status in translations.items():
            bind.execute(statement,{'kind':kind,'old_status':old_status,'new_status':new_status})

def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to protect existing record decisions.')