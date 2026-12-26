"""Add the singleton site settings row."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision='0006_site_settings'
down_revision='0005_membership_email_guards'
branch_labels=None
depends_on=None

def upgrade():
    if 'site_settings' in inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        'site_settings',
        sa.Column('id',sa.Integer(),nullable=False),
        sa.Column('facebook_url',sa.String(length=2048),server_default=sa.text("''"),nullable=False),
        sa.Column('instagram_url',sa.String(length=2048),server_default=sa.text("''"),nullable=False),
        sa.Column('discord_url',sa.String(length=2048),server_default=sa.text("''"),nullable=False),
        sa.Column('newsletter_url',sa.String(length=2048),server_default=sa.text("''"),nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )

def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to protect site settings.')