from app.celery_app import celery_app
from app.main import PAGE_VIEW_RETENTION_DAYS, PERSONAL_DATA_RETENTION_DAYS, SessionLocal
from app.retention import purge_expired_idempotency_records, purge_expired_page_views, purge_expired_public_submissions
from app.telemetry import log_event


@celery_app.task(bind=True,name='app.retention_tasks.prune_expired_page_views',max_retries=3,acks_late=True,ignore_result=True)
def prune_expired_page_views_task(self):
    try:
        with SessionLocal() as session:
            deleted=purge_expired_page_views(session,PAGE_VIEW_RETENTION_DAYS)
        log_event('page_view_retention_completed',deleted_count=deleted,retention_days=PAGE_VIEW_RETENTION_DAYS)
        return {'status':'succeeded','deleted_rows':deleted}
    except Exception as error:
        if self.request.retries>=3: raise RuntimeError(f'Page-view retention failed ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError('Page-view retention transient failure'),countdown=min(900,60*(2**self.request.retries)),max_retries=3) from None


@celery_app.task(bind=True,name='app.retention_tasks.purge_expired_idempotency_records',max_retries=3,acks_late=True,ignore_result=True)
def purge_expired_idempotency_records_task(self):
    try:
        with SessionLocal() as session:
            deleted=purge_expired_idempotency_records(session)
        log_event('idempotency_retention_completed',deleted_count=deleted)
        return {'status':'succeeded','deleted_rows':deleted}
    except Exception as error:
        if self.request.retries>=3: raise RuntimeError(f'Idempotency retention failed ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError('Idempotency retention transient failure'),countdown=min(900,60*(2**self.request.retries)),max_retries=3) from None


@celery_app.task(bind=True,name='app.retention_tasks.purge_expired_public_submissions',max_retries=3,acks_late=True,ignore_result=True)
def purge_expired_public_submissions_task(self):
    if PERSONAL_DATA_RETENTION_DAYS<1:
        return {'status':'disabled','deleted_records':0}
    try:
        with SessionLocal() as session:
            result=purge_expired_public_submissions(session,PERSONAL_DATA_RETENTION_DAYS)
        log_event('public_submission_retention_completed',**result,retention_days=PERSONAL_DATA_RETENTION_DAYS)
        return {'status':'succeeded',**result}
    except Exception as error:
        if self.request.retries>=3: raise RuntimeError(f'Public-submission retention failed ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError('Public-submission retention transient failure'),countdown=min(900,60*(2**self.request.retries)),max_retries=3) from None