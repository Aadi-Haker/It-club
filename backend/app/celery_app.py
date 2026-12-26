import os
from urllib.parse import urlsplit

from celery import Celery
from celery.schedules import crontab
from app.telemetry import init_telemetry, instrument_celery


broker_url=os.getenv('CELERY_BROKER_URL','').strip()
if not broker_url:
    raise RuntimeError('CELERY_BROKER_URL must point to a dedicated Celery broker.')
if os.getenv('APP_ENV','development').strip().lower()=='production':
    try:
        broker=urlsplit(broker_url)
        broker.port
    except ValueError:
        raise RuntimeError('Production CELERY_BROKER_URL must be a valid authenticated TLS Redis URL.')
    if broker.scheme!='rediss' or not broker.hostname or not broker.password:
        raise RuntimeError('Production CELERY_BROKER_URL must use authenticated TLS (rediss://).')
    cache_url=os.getenv('REDIS_URL','').strip()
    try:
        cache=urlsplit(cache_url)
        cache.port
    except ValueError:
        raise RuntimeError('REDIS_URL must be valid when the Celery broker is configured.')
    if broker.hostname.lower()==(cache.hostname or '').lower() and (broker.port or 6379)==(cache.port or 6379):
        raise RuntimeError('CELERY_BROKER_URL must use a Redis service separate from REDIS_URL.')

schedule_setting=os.getenv('BACKUP_SCHEDULE_ENABLED','false').strip().lower()
if schedule_setting not in {'true','false'}:
    raise RuntimeError('BACKUP_SCHEDULE_ENABLED must be true or false.')
if schedule_setting=='true':
    if not os.getenv('BACKUP_AGE_RECIPIENT','').strip() or not os.getenv('BACKUP_OUTPUT_DIR','').strip():
        raise RuntimeError('Scheduled backups require BACKUP_AGE_RECIPIENT and BACKUP_OUTPUT_DIR.')
    try: retention_days=int(os.getenv('BACKUP_RETENTION_DAYS','30'))
    except ValueError: raise RuntimeError('BACKUP_RETENTION_DAYS must be between 1 and 3650.')
    if not 1<=retention_days<=3650: raise RuntimeError('BACKUP_RETENTION_DAYS must be between 1 and 3650.')

celery_app=Celery('itclub',broker=broker_url,include=['app.backup_tasks'])
init_telemetry(os.getenv('OTEL_SERVICE_NAME','itclub-worker'))
instrument_celery()
celery_app.conf.update(
    accept_content=['json'],
    broker_connection_retry_on_startup=True,
    broker_transport_options={'visibility_timeout':10800,'health_check_interval':30},
    enable_utc=True,
    result_backend=None,
    result_serializer='json',
    task_acks_late=True,
    task_default_delivery_mode=2,
    task_default_queue='backups',
    task_ignore_result=True,
    task_reject_on_worker_lost=True,
    task_serializer='json',
    task_soft_time_limit=6600,
    task_time_limit=7200,
    timezone='UTC',
    worker_cancel_long_running_tasks_on_connection_loss=True,
    worker_max_tasks_per_child=50,
    worker_prefetch_multiplier=1,
)

celery_app.conf.beat_schedule={}
if schedule_setting=='true':
    celery_app.conf.beat_schedule={
        'daily-postgres-backup':{
            'task':'app.backup_tasks.enqueue_postgres_backup',
            'schedule':crontab(hour=2,minute=0),
            'options':{'expires':3600},
        },
        'daily-media-backup':{
            'task':'app.backup_tasks.enqueue_media_backup',
            'schedule':crontab(hour=2,minute=30),
            'options':{'expires':3600},
        },
        'daily-backup-retention':{
            'task':'app.backup_tasks.prune_expired_backups',
            'schedule':crontab(hour=3,minute=0),
            'options':{'expires':3600},
        },
        'requeue-stale-backups':{
            'task':'app.backup_tasks.requeue_queued_backups',
            'schedule':crontab(minute='*/5'),
            'options':{'expires':240},
        },
        'collect-backup-health':{
            'task':'app.backup_tasks.collect_backup_health',
            'schedule':crontab(minute='*/1'),
            'options':{'expires':50},
        },
    }