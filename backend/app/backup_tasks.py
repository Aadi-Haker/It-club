import hashlib
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from celery.exceptions import Retry, SoftTimeLimitExceeded
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from scripts.backup_media import create_backup as create_media_backup
from scripts.backup_postgres import create_backup as create_postgres_backup

from app.celery_app import celery_app
from app.main import BackupRun, DATABASE_URL, SITE_ROOT, SessionLocal, media_root
from app.telemetry import log_event, record_backup_task, update_backup_health
from celery.signals import task_failure, task_prerun


AGE_RECIPIENT_ENV='BACKUP_AGE_RECIPIENT'
BACKUP_OUTPUT_ENV='BACKUP_OUTPUT_DIR'
RETENTION_ENV='BACKUP_RETENTION_DAYS'
BACKUP_RUN_LEASE=timedelta(hours=2,minutes=30)
IDEMPOTENCY_PATTERN=re.compile(r'(?:postgres|media):\d{4}-\d{2}-\d{2}\Z')
ARTIFACT_PATTERNS={
    'postgres':re.compile(r'itclub-postgres-\d{8}T\d{6}Z-[0-9a-f]{16}\.dump\.age\Z'),
    'media':re.compile(r'itclub-media-\d{8}T\d{6}Z-[0-9a-f]{16}\.tar\.gz\.age\Z'),
}
PARTIAL_PATTERN=re.compile(r'\.itclub-(?:backup(?:-encrypted)?|media(?:-encrypted)?)-[a-zA-Z0-9_-]+\.partial\Z')
RETRYABLE_ERRORS=(OSError,RuntimeError,SQLAlchemyError,SoftTimeLimitExceeded)


@task_prerun.connect(weak=False)
def log_task_start(sender=None,task_id=None,**_):
    log_event('celery_task_started',task_id=task_id or '',task_name=getattr(sender,'name','unknown'))


@task_failure.connect(weak=False)
def log_task_failure(task_id=None,task=None,exception=None,**_):
    log_event('celery_task_failed',level=40,task_id=task_id or '',task_name=getattr(task,'name','unknown'),
              exception_type=type(exception).__name__ if exception is not None else 'UnknownError')


def _utcnow():
    return datetime.now(timezone.utc)


def _as_utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _task_identity(idempotency_key):
    if not isinstance(idempotency_key,str) or not IDEMPOTENCY_PATTERN.fullmatch(idempotency_key):
        raise ValueError('Backup idempotency key is invalid.')
    kind,period=idempotency_key.split(':',1)
    try: datetime.strptime(period,'%Y-%m-%d')
    except ValueError: raise ValueError('Backup idempotency date is invalid.')
    return kind,str(uuid5(NAMESPACE_URL,f'itclub-backup:{idempotency_key}')),hashlib.sha256(idempotency_key.encode('utf-8')).hexdigest()


def _backup_root():
    configured=os.getenv(BACKUP_OUTPUT_ENV,'').strip()
    if not configured: raise RuntimeError('BACKUP_OUTPUT_DIR must point to private persistent storage.')
    requested=Path(configured).expanduser()
    if requested.is_symlink(): raise ValueError('BACKUP_OUTPUT_DIR cannot be a symbolic link.')
    candidate=requested.absolute().resolve()
    media=Path(media_root()).resolve()
    site=SITE_ROOT.resolve()
    if candidate==media or candidate.is_relative_to(media) or media.is_relative_to(candidate):
        raise ValueError('Backup storage must be separate from MEDIA_DIR.')
    if candidate==site or candidate.is_relative_to(site) or site.is_relative_to(candidate):
        raise ValueError('Backup storage must be outside the public site tree.')
    requested.mkdir(mode=0o700,parents=True,exist_ok=True)
    if requested.is_symlink() or not requested.is_dir(): raise ValueError('BACKUP_OUTPUT_DIR must be a private directory.')
    root=requested.resolve(strict=True)
    if root!=candidate: raise ValueError('BACKUP_OUTPUT_DIR resolved to a different directory.')
    os.chmod(root,0o700)
    return root


def _task_directory(root,kind,digest):
    kind_root=root/kind
    kind_root.mkdir(mode=0o700,exist_ok=True)
    if kind_root.is_symlink() or not kind_root.is_dir(): raise ValueError('Backup task storage is not a regular directory.')
    os.chmod(kind_root,0o700)
    task_dir=kind_root/digest
    if task_dir.is_symlink(): raise ValueError('Backup task storage cannot be a symbolic link.')
    if task_dir.exists() and not task_dir.is_dir(): raise ValueError('Backup task storage is not a regular directory.')
    return task_dir


def _claim_run(task_id,idempotency_key,kind):
    now=_utcnow()
    with SessionLocal() as session:
        run=session.scalar(select(BackupRun).where(BackupRun.idempotency_key==idempotency_key).with_for_update())
        if run is None:
            session.add(BackupRun(task_id=task_id,idempotency_key=idempotency_key,kind=kind,status='running',created_at=now,updated_at=now))
            try:
                session.commit()
                return 'claimed',None
            except IntegrityError:
                session.rollback()
                run=session.scalar(select(BackupRun).where(BackupRun.idempotency_key==idempotency_key).with_for_update())
                if run is None: raise
        if run.kind!=kind or run.task_id!=task_id: raise ValueError('Backup idempotency key is already associated with another task.')
        if run.status in {'succeeded','expired'}: return run.status,run.artifact_path
        if run.status=='running' and now-_as_utc(run.updated_at)<BACKUP_RUN_LEASE: return 'busy',None
        run.status='running';run.updated_at=now;run.error_code=None;session.commit()
        return 'claimed',None


def _hash_file(path):
    digest=hashlib.sha256()
    with path.open('rb') as archive:
        for chunk in iter(lambda:archive.read(1024*1024),b''): digest.update(chunk)
    return digest.hexdigest()


def _existing_artifact(task_dir,kind):
    if not task_dir.exists(): return None
    if task_dir.is_symlink() or not task_dir.is_dir(): raise ValueError('Backup task output is not a regular directory.')
    matches=[]
    with os.scandir(task_dir) as entries:
        for entry in entries:
            if PARTIAL_PATTERN.fullmatch(entry.name): continue
            if not ARTIFACT_PATTERNS[kind].fullmatch(entry.name):
                raise ValueError('Backup task output contains an unexpected entry.')
            if entry.is_symlink() or not entry.is_file(follow_symlinks=False) or entry.stat(follow_symlinks=False).st_size<=0:
                raise ValueError('Backup task output contains an unsafe archive.')
            matches.append(Path(entry.path))
    if len(matches)>1: raise ValueError('Backup task output contains multiple published archives.')
    return matches[0] if matches else None


def _remove_abandoned_partials(task_dir):
    if not task_dir.exists(): return
    if task_dir.is_symlink() or not task_dir.is_dir(): raise ValueError('Backup task output is not a regular directory.')
    with os.scandir(task_dir) as entries:
        for entry in entries:
            if not PARTIAL_PATTERN.fullmatch(entry.name):
                if not ARTIFACT_PATTERNS['postgres'].fullmatch(entry.name) and not ARTIFACT_PATTERNS['media'].fullmatch(entry.name):
                    raise ValueError('Backup task output contains an unexpected entry.')
                continue
            if entry.is_symlink() or not entry.is_file(follow_symlinks=False): raise ValueError('Backup partial output is not a regular file.')
            Path(entry.path).unlink()


def _mark_success(task_id,kind,idempotency_key,task_dir,artifact,expected_sha=None):
    root=_backup_root()
    artifact=Path(artifact)
    if artifact.is_symlink() or not artifact.is_file(): raise ValueError('Backup utility returned an unsafe artifact path.')
    path=artifact.resolve(strict=True)
    if not path.is_relative_to(task_dir.resolve(strict=True)):
        raise ValueError('Backup utility returned an unsafe artifact path.')
    size=path.stat().st_size
    if size<=0: raise ValueError('Backup utility returned an empty artifact.')
    digest=_hash_file(path)
    if expected_sha is not None and digest!=expected_sha: raise RuntimeError('Backup archive checksum changed before task completion.')
    relative=path.relative_to(root).as_posix()
    now=_utcnow()
    with SessionLocal() as session:
        run=session.scalar(select(BackupRun).where(BackupRun.idempotency_key==idempotency_key))
        if run is None or run.task_id!=task_id or run.kind!=kind: raise RuntimeError('Backup task state is missing.')
        run.status='succeeded';run.artifact_path=relative;run.sha256=digest;run.size_bytes=size;run.error_code=None;run.updated_at=now;session.commit()
    return {'task_id':task_id,'kind':kind,'status':'succeeded','artifact_name':path.name,'size_bytes':size,'sha256':digest}


def _mark_failed(task_id,kind,error):
    with SessionLocal() as session:
        run=session.scalar(select(BackupRun).where(BackupRun.task_id==task_id))
        if run and run.kind==kind:
            run.status='failed';run.error_code=type(error).__name__[:64];run.updated_at=_utcnow();session.commit()


def _completed_result(task_id,kind,root,relative_path):
    if not relative_path: raise RuntimeError('Completed backup task has no artifact reference.')
    candidate=root/relative_path
    if candidate.is_symlink(): raise RuntimeError('Previously completed backup artifact is unavailable; operator review is required.')
    path=candidate.resolve(strict=True)
    if not path.is_relative_to(root) or not path.is_file():
        raise RuntimeError('Previously completed backup artifact is unavailable; operator review is required.')
    with SessionLocal() as session:
        run=session.scalar(select(BackupRun).where(BackupRun.task_id==task_id))
        if not run or run.kind!=kind or run.sha256!=_hash_file(path):
            raise RuntimeError('Previously completed backup artifact failed its stored checksum; operator review is required.')
        return {'task_id':task_id,'kind':kind,'status':'succeeded','artifact_name':path.name,'size_bytes':run.size_bytes,'sha256':run.sha256}


def _run_backup(task,kind,idempotency_key):
    started=time.perf_counter()
    actual_kind,task_id,digest=_task_identity(idempotency_key)
    if actual_kind!=kind: raise ValueError('Backup idempotency key does not match the task type.')
    root=_backup_root()
    task_dir=_task_directory(root,kind,digest)
    state,artifact_path=_claim_run(task_id,idempotency_key,kind)
    if state=='succeeded':
        result=_completed_result(task_id,kind,root,artifact_path)
        record_backup_task(kind,'succeeded',time.perf_counter()-started)
        return result
    if state=='expired':
        record_backup_task(kind,'expired',time.perf_counter()-started)
        return {'task_id':task_id,'kind':kind,'status':'expired'}
    try:
        existing=_existing_artifact(task_dir,kind)
        if existing:
            result=_mark_success(task_id,kind,idempotency_key,task_dir,existing)
            record_backup_task(kind,'succeeded',time.perf_counter()-started)
            return result
        if state=='busy':
            raise task.retry(exc=RuntimeError('Backup task is already being processed.'),countdown=60,max_retries=180)
        _remove_abandoned_partials(task_dir)
        recipient=os.getenv(AGE_RECIPIENT_ENV,'').strip()
        if kind=='postgres':
            task_dir.mkdir(mode=0o700,exist_ok=True)
            if task_dir.is_symlink() or not task_dir.is_dir(): raise ValueError('PostgreSQL backup output is not a regular directory.')
            os.chmod(task_dir,0o700)
            result=create_postgres_backup(DATABASE_URL,str(task_dir),age_recipient=recipient)
        else:
            result=create_media_backup(str(media_root()),str(task_dir),age_recipient=recipient)
        artifact=Path(result['path'])
        response=_mark_success(task_id,kind,idempotency_key,task_dir,artifact,result.get('sha256'))
        record_backup_task(kind,'succeeded',time.perf_counter()-started)
        return response
    except Retry:
        raise
    except ValueError as error:
        _mark_failed(task_id,kind,error)
        record_backup_task(kind,'failed',time.perf_counter()-started,type(error).__name__)
        raise
    except RETRYABLE_ERRORS as error:
        _mark_failed(task_id,kind,error)
        record_backup_task(kind,'failed',time.perf_counter()-started,type(error).__name__)
        if task.request.retries>=5: raise RuntimeError(f'{kind} backup failed after bounded retries ({type(error).__name__}).') from None
        countdown=min(900,60*(2**task.request.retries))
        raise task.retry(exc=RuntimeError(f'{kind} backup failed ({type(error).__name__}).'),countdown=countdown,max_retries=5) from None
    except Exception as error:
        _mark_failed(task_id,kind,error)
        record_backup_task(kind,'failed',time.perf_counter()-started,type(error).__name__)
        raise


def _enqueue_backup(kind):
    period=_utcnow().strftime('%Y-%m-%d')
    idempotency_key=f'{kind}:{period}'
    actual_kind,task_id,_=_task_identity(idempotency_key)
    if actual_kind!=kind: raise ValueError('Backup schedule kind is invalid.')
    now=_utcnow()
    with SessionLocal() as session:
        run=session.scalar(select(BackupRun).where(BackupRun.idempotency_key==idempotency_key))
        if run is None:
            session.add(BackupRun(task_id=task_id,idempotency_key=idempotency_key,kind=kind,status='queued',created_at=now,updated_at=now))
            try: session.commit()
            except IntegrityError:
                session.rollback()
                run=session.scalar(select(BackupRun).where(BackupRun.idempotency_key==idempotency_key))
        if run and (run.kind!=kind or run.task_id!=task_id): raise ValueError('Backup schedule key collides with another task.')
        if run and run.status in {'succeeded','expired'}: return {'kind':kind,'status':run.status}
    task=backup_postgres if kind=='postgres' else backup_media
    task.apply_async(kwargs={'idempotency_key':idempotency_key},task_id=task_id)
    return {'task_id':task_id,'kind':kind,'status':'queued'}


@celery_app.task(bind=True,name='app.backup_tasks.enqueue_postgres_backup',max_retries=5,ignore_result=True)
def enqueue_postgres_backup(self):
    try: return _enqueue_backup('postgres')
    except Exception as error:
        if self.request.retries>=5: raise RuntimeError(f'Could not enqueue PostgreSQL backup ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError(f'Could not enqueue PostgreSQL backup ({type(error).__name__}).'),countdown=min(900,60*(2**self.request.retries)),max_retries=5) from None


@celery_app.task(bind=True,name='app.backup_tasks.enqueue_media_backup',max_retries=5,ignore_result=True)
def enqueue_media_backup(self):
    try: return _enqueue_backup('media')
    except Exception as error:
        if self.request.retries>=5: raise RuntimeError(f'Could not enqueue media backup ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError(f'Could not enqueue media backup ({type(error).__name__}).'),countdown=min(900,60*(2**self.request.retries)),max_retries=5) from None


@celery_app.task(bind=True,name='app.backup_tasks.backup_postgres',max_retries=5,acks_late=True,reject_on_worker_lost=True,ignore_result=True,soft_time_limit=6600,time_limit=7200)
def backup_postgres(self,idempotency_key):
    return _run_backup(self,'postgres',idempotency_key)


@celery_app.task(bind=True,name='app.backup_tasks.backup_media',max_retries=5,acks_late=True,reject_on_worker_lost=True,ignore_result=True,soft_time_limit=6600,time_limit=7200)
def backup_media(self,idempotency_key):
    return _run_backup(self,'media',idempotency_key)


@celery_app.task(bind=True,name='app.backup_tasks.requeue_queued_backups',max_retries=3,ignore_result=True,soft_time_limit=60,time_limit=120)
def requeue_queued_backups(self):
    try:
        now=_utcnow()
        cutoff=now-timedelta(minutes=1)
        with SessionLocal() as session:
            runs=session.scalars(select(BackupRun).where(
                BackupRun.status=='queued',BackupRun.updated_at<cutoff,
            ).order_by(BackupRun.created_at.asc()).limit(100)).all()
            pending=[]
            for run in runs:
                kind,expected_task_id,_=_task_identity(run.idempotency_key)
                if kind!=run.kind or expected_task_id!=run.task_id: continue
                pending.append((kind,run.idempotency_key,run.task_id))
                run.updated_at=now
            session.commit()
        for kind,idempotency_key,task_id in pending:
            task=backup_postgres if kind=='postgres' else backup_media
            task.apply_async(kwargs={'idempotency_key':idempotency_key},task_id=task_id)
        return {'status':'succeeded','requeued':len(pending)}
    except Exception as error:
        if self.request.retries>=3: raise RuntimeError(f'Could not requeue pending backups ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError(f'Could not requeue pending backups ({type(error).__name__}).'),countdown=min(300,60*(2**self.request.retries)),max_retries=3) from None


@celery_app.task(bind=True,name='app.backup_tasks.collect_backup_health',max_retries=2,ignore_result=True,soft_time_limit=30,time_limit=60)
def collect_backup_health(self):
    try:
        now=_utcnow()
        with SessionLocal() as session:
            depth=session.scalar(select(func.count()).select_from(BackupRun).where(BackupRun.status=='queued')) or 0
            oldest=session.scalar(select(func.min(BackupRun.created_at)).where(BackupRun.status=='queued'))
            latest={}
            for kind in ('postgres','media'):
                success=session.scalar(select(func.max(BackupRun.updated_at)).where(BackupRun.kind==kind,BackupRun.status=='succeeded'))
                if success is not None: latest[kind]=_as_utc(success).timestamp()
        age=max(0,(now-_as_utc(oldest)).total_seconds()) if oldest is not None else 0
        update_backup_health(depth,age,latest)
        return {'status':'succeeded','queue_depth':int(depth)}
    except Exception as error:
        if self.request.retries>=2: raise RuntimeError(f'Could not collect backup queue health ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError(f'Could not collect backup queue health ({type(error).__name__}).'),countdown=min(120,30*(2**self.request.retries)),max_retries=2) from None


def _retention_days():
    raw=os.getenv(RETENTION_ENV,'30').strip()
    try: days=int(raw)
    except ValueError: raise ValueError('BACKUP_RETENTION_DAYS must be between 1 and 3650.')
    if not 1<=days<=3650: raise ValueError('BACKUP_RETENTION_DAYS must be between 1 and 3650.')
    return days


def _remove_task_output(task_dir,kind):
    if not task_dir.exists(): return True
    if task_dir.is_symlink() or not task_dir.is_dir(): return False
    with os.scandir(task_dir) as entries:
        names=[]
        for entry in entries:
            if not ARTIFACT_PATTERNS[kind].fullmatch(entry.name) and not PARTIAL_PATTERN.fullmatch(entry.name): return False
            if entry.is_symlink() or not entry.is_file(follow_symlinks=False): return False
            names.append(entry.name)
    for name in names: (task_dir/name).unlink()
    task_dir.rmdir()
    return True


@celery_app.task(bind=True,name='app.backup_tasks.prune_expired_backups',max_retries=3,ignore_result=True)
def prune_expired_backups(self):
    try:
        root=_backup_root()
        cutoff=_utcnow()-timedelta(days=_retention_days())
        removed=0
        with SessionLocal() as session:
            runs=session.scalars(select(BackupRun).where(BackupRun.status=='succeeded',BackupRun.updated_at<cutoff)).all()
            for run in runs:
                _,_,digest=_task_identity(run.idempotency_key)
                task_dir=root/run.kind/digest
                if not _remove_task_output(task_dir,run.kind): continue
                run.status='expired';run.artifact_path=None;run.sha256=None;run.size_bytes=None;run.updated_at=_utcnow();removed+=1
            session.commit()
        return {'status':'succeeded','expired_runs':removed}
    except Exception as error:
        if self.request.retries>=3: raise RuntimeError(f'Backup retention cleanup failed ({type(error).__name__}).') from None
        raise self.retry(exc=RuntimeError(f'Backup retention cleanup failed ({type(error).__name__}).'),countdown=min(900,60*(2**self.request.retries)),max_retries=3) from None