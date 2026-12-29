"""Add member profile deduplication and application linkage."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect


revision = '0017_member_management'
down_revision = '0016_contact_message_replies'
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if 'records' in set(inspect(bind).get_table_names()):
        columns = {column['name'] for column in inspect(bind).get_columns('records')}
        if 'linked_member_id' not in columns:
            if bind.dialect.name == 'sqlite':
                with op.batch_alter_table('records', recreate='always') as batch:
                    batch.add_column(sa.Column('linked_member_id', sa.Integer(), nullable=True))
                    batch.create_foreign_key('fk_records_linked_member_id_records', 'records',
                                             ['linked_member_id'], ['id'])
                    batch.create_unique_constraint('uq_records_linked_member_id', ['linked_member_id'])
            else:
                op.add_column('records', sa.Column('linked_member_id', sa.Integer(), nullable=True))
                op.create_foreign_key('fk_records_linked_member_id_records', 'records', 'records',
                                      ['linked_member_id'], ['id'])
                op.create_unique_constraint('uq_records_linked_member_id', 'records', ['linked_member_id'])
    if 'member_email_guards' not in set(inspect(bind).get_table_names()):
        op.create_table(
            'member_email_guards',
            sa.Column('email_key', sa.String(length=254), primary_key=True),
        )


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled; preserve member profiles and application links.')
