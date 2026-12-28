import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


MIGRATION_PATH=Path(__file__).resolve().parents[1]/'alembic'/'versions'/'0014_session_rotation_password_resets.py'
SPEC=importlib.util.spec_from_file_location('session_rotation_password_reset_migration',MIGRATION_PATH)
MIGRATION=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MIGRATION)


def test_rotation_reset_migration_adds_legacy_compatible_state_and_is_repeatable():
    engine=sa.create_engine('sqlite://')
    with engine.begin() as connection:
        connection.execute(sa.text('CREATE TABLE rbac_accounts (id INTEGER PRIMARY KEY)'))
        connection.execute(sa.text('''CREATE TABLE admin_sessions (
            id INTEGER PRIMARY KEY, token_hash VARCHAR(64) NOT NULL, expires_at DATETIME NOT NULL,
            revoked BOOLEAN NOT NULL, account_id INTEGER
        )'''))
        connection.execute(sa.text("INSERT INTO admin_sessions VALUES (1, 'a', '2026-12-28 00:00:00', 0, NULL)"))
        context=MigrationContext.configure(connection)
        with Operations.context(context):
            MIGRATION.upgrade()
            MIGRATION.upgrade()

        session=connection.execute(sa.text('SELECT family_id, generation, previous_token_hash, rotated_at FROM admin_sessions WHERE id=1')).mappings().one()
        assert session['family_id'] is None
        assert session['generation']==0
        assert session['previous_token_hash'] is None
        assert session['rotated_at'] is None
        assert 'password_reset_tokens' in sa.inspect(connection).get_table_names()
        assert {column['name'] for column in sa.inspect(connection).get_columns('password_reset_tokens')}=={
            'id','account_id','token_hash','issued_at','expires_at','consumed_at','invalidated_at',
        }
        indexes=sa.inspect(connection).get_indexes('admin_sessions')
        assert any(index['unique'] and index['column_names']==['family_id'] for index in indexes)

    engine.dispose()