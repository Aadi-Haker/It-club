import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.orm import Session

from app.models import Base, IdempotencyRecord
from app.retention import purge_expired_idempotency_records


MIGRATION_PATH=Path(__file__).resolve().parents[1]/'alembic'/'versions'/'0015_idempotency_records.py'
SPEC=importlib.util.spec_from_file_location('idempotency_records_migration',MIGRATION_PATH)
MIGRATION=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MIGRATION)


def test_idempotency_migration_is_repeatable_and_adds_scoped_unique_key():
    engine=sa.create_engine('sqlite://')
    with engine.begin() as connection:
        context=MigrationContext.configure(connection)
        with Operations.context(context):
            MIGRATION.upgrade()
            MIGRATION.upgrade()
        inspector=sa.inspect(connection)
        assert 'idempotency_records' in inspector.get_table_names()
        assert {column['name'] for column in inspector.get_columns('idempotency_records')}=={
            'id','principal_scope','operation','key_digest','request_digest','result_type',
            'result_reference','response_status','created_at','expires_at',
        }
        constraints=inspector.get_unique_constraints('idempotency_records')
        assert any(constraint['name']=='uq_idempotency_scope_operation_key'
                   and constraint['column_names']==['principal_scope','operation','key_digest']
                   for constraint in constraints)
        assert any(index['name']=='ix_idempotency_records_expires_at' for index in inspector.get_indexes('idempotency_records'))
    engine.dispose()


def test_expired_idempotency_cleanup_keeps_unexpired_replay_rows():
    engine=sa.create_engine('sqlite://')
    Base.metadata.create_all(engine)
    now=datetime.now(timezone.utc)
    with Session(engine) as session:
        session.add_all([
            IdempotencyRecord(principal_scope='anonymous',operation='public:contact',key_digest='a'*64,
                              request_digest='b'*64,result_type='public_submission',result_reference='1',
                              created_at=now-timedelta(days=2),expires_at=now-timedelta(seconds=1)),
            IdempotencyRecord(principal_scope='anonymous',operation='public:contact',key_digest='c'*64,
                              request_digest='d'*64,result_type='public_submission',result_reference='2',
                              created_at=now,expires_at=now+timedelta(days=1)),
        ])
        session.commit()
        assert purge_expired_idempotency_records(session,now)==1
        remaining=session.query(IdempotencyRecord).all()
        assert len(remaining)==1 and remaining[0].result_reference=='2'
    Base.metadata.drop_all(engine)
    engine.dispose()