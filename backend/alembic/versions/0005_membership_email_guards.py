"""Add normalized-email uniqueness guards for new membership applications."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0005_membership_email_guards'
down_revision='0004_record_status_lifecycles'
branch_labels=None
depends_on=None

def upgrade():
    bind=op.get_bind()
    tables=set(inspect(bind).get_table_names())
    if 'membership_email_guards' not in tables:
        op.create_table(
            'membership_email_guards',
            sa.Column('email_normalized',sa.String(length=254),nullable=False,primary_key=True),
        )
        tables.add('membership_email_guards')
    if 'records' not in tables:
        return
    columns={column['name'] for column in inspect(bind).get_columns('records')}
    if not {'kind','email'}<=columns:
        return
    bind.execute(sa.text('''
        INSERT INTO membership_email_guards (email_normalized)
        SELECT DISTINCT lower(trim(records.email))
        FROM records
        WHERE records.kind='membership'
          AND trim(records.email)<>''
          AND NOT EXISTS (
            SELECT 1 FROM membership_email_guards guards
            WHERE guards.email_normalized=lower(trim(records.email))
          )
    '''))

def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to protect membership history.')