"""Prevent concurrent duplicate event registrations."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0009_registration_email_guards'
down_revision='0008_backup_runs'
branch_labels=None
depends_on=None

def upgrade():
    if 'registration_email_guards' in inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        'registration_email_guards',
        sa.Column('email_normalized',sa.String(length=254),nullable=False),
        sa.Column('event_public_id',sa.String(length=40),nullable=False),
        sa.PrimaryKeyConstraint('email_normalized','event_public_id'),
    )

def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to protect registration history.')