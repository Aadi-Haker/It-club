"""Add per-account TOTP enrollment state for privileged accounts."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0007_admin_totp_mfa'
down_revision='0006_site_settings'
branch_labels=None
depends_on=None

def upgrade():
    bind=op.get_bind()
    tables=set(inspect(bind).get_table_names())
    if 'rbac_accounts' not in tables:
        return
    columns={column['name'] for column in inspect(bind).get_columns('rbac_accounts')}
    if 'mfa_nonce' not in columns:
        op.add_column('rbac_accounts',sa.Column('mfa_nonce',sa.String(length=64),nullable=True))

def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to preserve account MFA enrollment state.')