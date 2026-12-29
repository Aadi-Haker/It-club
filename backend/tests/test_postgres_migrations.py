import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url


BACKEND_ROOT=Path(__file__).resolve().parents[1]
POSTGRES_TEST_DATABASE_URL=os.getenv('POSTGRES_TEST_DATABASE_URL')


@pytest.mark.skipif(not POSTGRES_TEST_DATABASE_URL,reason='Set POSTGRES_TEST_DATABASE_URL to run PostgreSQL migration integration tests.')
def test_fresh_postgres_migration_chain_supports_long_revision_ids(monkeypatch):
    database_url=make_url(POSTGRES_TEST_DATABASE_URL)
    schema=f'itclub_test_{uuid.uuid4().hex}'
    engine=create_engine(database_url)
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA {schema}'))

        isolated_url=database_url.update_query_dict({'options':[f'-c search_path={schema}']})
        monkeypatch.setenv('DATABASE_URL',isolated_url.render_as_string(hide_password=False))
        config=Config(str(BACKEND_ROOT/'alembic.ini'))
        command.upgrade(config,'head')

        with engine.connect() as connection:
            connection.execute(text(f'SET search_path TO {schema}'))
            version=connection.execute(text('SELECT version_num FROM alembic_version')).scalar_one()
            gallery_tables=connection.execute(text("SELECT to_regclass('gallery_albums'), to_regclass('gallery_photos')")).one()
            version_length=connection.execute(text('''
                SELECT character_maximum_length
                FROM information_schema.columns
                WHERE table_schema=:schema AND table_name='alembic_version' AND column_name='version_num'
            '''),{'schema':schema}).scalar_one()

        assert version=='0016_contact_message_replies'
        assert all(gallery_tables)
        assert version_length==64
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS {schema} CASCADE'))
        engine.dispose()