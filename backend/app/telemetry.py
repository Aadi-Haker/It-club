import contextvars
import json
import logging
import os
import re
from datetime import datetime, timezone
from threading import Lock
from types import MappingProxyType

from opentelemetry import metrics, trace
from opentelemetry.exporter.otlp.proto.http.log_exporter import OTLPLogExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.metrics import Observation
from opentelemetry.logs import SeverityNumber, set_logger_provider
from opentelemetry.sdk.logs import LoggerProvider
from opentelemetry.sdk.logs.export import BatchLogRecordProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import Event as SDKTraceEvent, ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter
from opentelemetry.sdk.trace.sampling import ParentBased, TraceIdRatioBased
from opentelemetry.trace import Link, SpanContext, TraceState
from opentelemetry.trace.status import Status
from celery.signals import setup_logging


_REQUEST_ID=contextvars.ContextVar('itclub_request_id',default='')
_LOGGER=logging.getLogger('itclub')
_LOCK=Lock()
_INITIALIZED=False
_HTTP_REQUESTS=None
_HTTP_DURATION=None
_CACHE_LOOKUPS=None
_BACKUP_TASKS=None
_BACKUP_QUEUE_DEPTH=0
_BACKUP_QUEUE_AGE_SECONDS=0.0
_BACKUP_SUCCESS_TIMESTAMPS={}
_BACKUP_STATE_LOCK=Lock()
_DATABASE_ENGINE=None
_CELERY_INSTRUMENTED=False
_OTEL_LOGGER=None
_LOG_FIELDS={
    'request_id','method','route','status_code','duration_ms','task_id','task_name',
    'kind','outcome','exception_type','queue_depth','queue_age_seconds',
    'csp_directive','csp_disposition','csp_blocked_origin',
}
_SENSITIVE_ATTRIBUTE_PARTS=(
    'authorization','cookie','password','secret','token','email','phone','body',
    'header','url.full','url.path','url.query','http.url','http.target','connection',
    'user_agent','user.id','user.name','enduser','redis.key','redis.command',
    'db.statement.parameters','parameter','celery.args','celery.kwargs',
    'exception.message','exception.stacktrace','client.address','client.port','net.peer',
)


def sanitize_span_attributes(attributes):
    safe={}
    values=attributes or {}
    is_redis=str(values.get('db.system',values.get('db.system.name',''))).lower()=='redis'
    for key,value in (attributes or {}).items():
        normalized=str(key).lower()
        if any(part in normalized for part in _SENSITIVE_ATTRIBUTE_PARTS): continue
        if is_redis and normalized in {'db.statement','db.operation.name','db.query.text'}: continue
        safe[key]=value
    return MappingProxyType(safe)


class PrivacySafeSpanExporter(SpanExporter):
    def __init__(self,exporter):
        self._exporter=exporter

    def export(self,spans):
        safe_spans=[]
        for span in spans:
            safe_events=[SDKTraceEvent(event.name,attributes=sanitize_span_attributes(event.attributes),timestamp=event.timestamp) for event in span.events]
            safe_links=[Link(_safe_span_context(link.context),attributes=sanitize_span_attributes(link.attributes)) for link in span.links]
            safe_resource=Resource(sanitize_span_attributes(span.resource.attributes),schema_url=span.resource.schema_url)
            name=span.name
            normalized_name=name.lower()
            if any(marker in normalized_name for marker in ('?','@','://','password','secret','token')) or re.search(r'\b[0-9a-f]{24,}\b',normalized_name):
                name='redacted'
            safe_spans.append(ReadableSpan(
                name=name,
                context=_safe_span_context(span.context),
                parent=_safe_span_context(span.parent) if span.parent else None,
                resource=safe_resource,
                attributes=sanitize_span_attributes(span.attributes),
                events=safe_events,
                links=safe_links,
                kind=span.kind,
                status=Status(span.status.status_code),
                start_time=span.start_time,
                end_time=span.end_time,
                instrumentation_scope=getattr(span,'instrumentation_scope',None),
                _type=getattr(span,'_type',None),
            ))
        return self._exporter.export(safe_spans)

    def shutdown(self):
        self._exporter.shutdown()

    def force_flush(self,timeout_millis=30000):
        force_flush=getattr(self._exporter,'force_flush',None)
        return force_flush(timeout_millis) if callable(force_flush) else True


def _safe_span_context(context):
    if context is None: return None
    return SpanContext(
        trace_id=context.trace_id,
        span_id=context.span_id,
        is_remote=context.is_remote,
        trace_flags=context.trace_flags,
        trace_state=TraceState.get_default(),
    )


class JsonLogFormatter(logging.Formatter):
    def format(self,record):
        span_context=trace.get_current_span().get_span_context()
        payload={
            'timestamp':datetime.fromtimestamp(record.created,timezone.utc).isoformat(),
            'severity':record.levelname,
            'event':record.getMessage(),
            'service':os.getenv('OTEL_SERVICE_NAME','itclub-api'),
            'request_id':getattr(record,'request_id','') or _REQUEST_ID.get() or None,
            'trace_id':f'{span_context.trace_id:032x}' if span_context.is_valid else None,
            'span_id':f'{span_context.span_id:016x}' if span_context.is_valid else None,
        }
        for field in _LOG_FIELDS:
            value=getattr(record,field,None)
            if value is not None: payload[field]=value
        return json.dumps(payload,separators=(',',':'),ensure_ascii=False)


class OpenTelemetryLogHandler(logging.Handler):
    def __init__(self,otel_logger):
        super().__init__(level=logging.INFO)
        self._otel_logger=otel_logger

    def emit(self,record):
        severity=(SeverityNumber.FATAL if record.levelno>=logging.CRITICAL else
                  SeverityNumber.ERROR if record.levelno>=logging.ERROR else
                  SeverityNumber.WARN if record.levelno>=logging.WARNING else
                  SeverityNumber.INFO if record.levelno>=logging.INFO else SeverityNumber.DEBUG)
        attributes={field:getattr(record,field) for field in _LOG_FIELDS if getattr(record,field,None) is not None}
        request_id=attributes.get('request_id') or _REQUEST_ID.get()
        if request_id: attributes['request_id']=request_id
        try:
            self._otel_logger.emit(
                timestamp=int(record.created*1_000_000_000),
                severity_number=severity,
                severity_text=record.levelname,
                body=record.getMessage(),
                attributes=attributes or None,
            )
        except Exception:
            return


class SafeCeleryLogFormatter(logging.Formatter):
    def format(self,record):
        span_context=trace.get_current_span().get_span_context()
        task_id=getattr(record,'task_id',None)
        if not isinstance(task_id,str) or not re.fullmatch(r'[0-9a-f-]{36}',task_id): task_id=None
        task_name=getattr(record,'task_name',None)
        if not isinstance(task_name,str) or len(task_name)>120: task_name=None
        exception_type=record.exc_info[0].__name__ if record.exc_info and record.exc_info[0] else None
        payload={
            'timestamp':datetime.fromtimestamp(record.created,timezone.utc).isoformat(),
            'severity':record.levelname,
            'event':'celery_worker_event',
            'service':os.getenv('OTEL_SERVICE_NAME','itclub-worker'),
            'component':record.name[:80],
            'task_id':task_id,
            'task_name':task_name,
            'exception_type':exception_type,
            'trace_id':f'{span_context.trace_id:032x}' if span_context.is_valid else None,
            'span_id':f'{span_context.span_id:016x}' if span_context.is_valid else None,
        }
        return json.dumps(payload,separators=(',',':'),ensure_ascii=False)


@setup_logging.connect(weak=False)
def configure_privacy_safe_celery_logging(**_):
    root=logging.getLogger()
    root.handlers.clear()
    root.setLevel(logging.INFO)
    handler=logging.StreamHandler()
    handler.setFormatter(SafeCeleryLogFormatter())
    root.addHandler(handler)


def _configure_logger():
    _LOGGER.setLevel(logging.INFO)
    _LOGGER.propagate=False
    if not any(getattr(handler,'_itclub_json_handler',False) for handler in _LOGGER.handlers):
        handler=logging.StreamHandler()
        handler._itclub_json_handler=True
        handler.setFormatter(JsonLogFormatter())
        _LOGGER.addHandler(handler)


def _metric_callback(value_getter,attribute_name=None,attribute_value=None):
    value=value_getter()
    if value is None: return []
    attributes={attribute_name:attribute_value} if attribute_name else {}
    return [Observation(value,attributes)]


def init_telemetry(service_name=None):
    global _INITIALIZED,_HTTP_REQUESTS,_HTTP_DURATION,_CACHE_LOOKUPS,_BACKUP_TASKS,_OTEL_LOGGER
    if _INITIALIZED: return
    with _LOCK:
        if _INITIALIZED: return
        _configure_logger()
        service_name=service_name or os.getenv('OTEL_SERVICE_NAME','itclub-api')
        resource=Resource.create({
            'service.name':service_name,
            'deployment.environment.name':os.getenv('APP_ENV','development'),
        })
        try: sample_ratio=float(os.getenv('OTEL_TRACES_SAMPLER_ARG','1.0'))
        except ValueError: raise RuntimeError('OTEL_TRACES_SAMPLER_ARG must be between 0 and 1.')
        if not 0<=sample_ratio<=1: raise RuntimeError('OTEL_TRACES_SAMPLER_ARG must be between 0 and 1.')
        tracer_provider=TracerProvider(resource=resource,sampler=ParentBased(TraceIdRatioBased(sample_ratio)))
        metric_exporters=os.getenv('OTEL_EXPORTER_OTLP_ENDPOINT','').strip()
        if metric_exporters:
            timeout=int(os.getenv('OTEL_EXPORTER_OTLP_TIMEOUT','5'))
            tracer_provider.add_span_processor(BatchSpanProcessor(
                PrivacySafeSpanExporter(OTLPSpanExporter()),
                export_timeout_millis=timeout*1000,
            ))
            metric_reader=PeriodicExportingMetricReader(OTLPMetricExporter(),export_interval_millis=30000,export_timeout_millis=timeout*1000)
            meter_provider=MeterProvider(resource=resource,metric_readers=[metric_reader])
            logger_provider=LoggerProvider(resource=resource)
            logger_provider.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter(),export_timeout_millis=timeout*1000))
            set_logger_provider(logger_provider)
            _OTEL_LOGGER=logger_provider.get_logger('itclub.application','1.0.0')
            _LOGGER.addHandler(OpenTelemetryLogHandler(_OTEL_LOGGER))
        else:
            meter_provider=MeterProvider(resource=resource)
        trace.set_tracer_provider(tracer_provider)
        metrics.set_meter_provider(meter_provider)
        meter=meter_provider.get_meter('itclub.application','1.0.0')
        _HTTP_REQUESTS=meter.create_counter('itclub_http_requests',unit='1')
        _HTTP_DURATION=meter.create_histogram('itclub_http_server_request_duration_seconds',unit='s')
        _CACHE_LOOKUPS=meter.create_counter('itclub_public_cache_lookups',unit='1')
        _BACKUP_TASKS=meter.create_counter('itclub_backup_task_runs',unit='1')
        meter.create_observable_gauge('itclub_backup_queue_depth',callbacks=[lambda _: _metric_callback(lambda:_BACKUP_QUEUE_DEPTH,'queue','backups')],unit='1')
        meter.create_observable_gauge('itclub_backup_queue_oldest_age_seconds',callbacks=[lambda _: _metric_callback(lambda:_BACKUP_QUEUE_AGE_SECONDS,'queue','backups')],unit='s')
        meter.create_observable_gauge('itclub_backup_last_success_timestamp_seconds',callbacks=[_backup_success_observations],unit='s')
        _INITIALIZED=True


def _backup_success_observations(_):
    with _BACKUP_STATE_LOCK: values=tuple(_BACKUP_SUCCESS_TIMESTAMPS.items())
    return [Observation(timestamp,{'kind':kind}) for kind,timestamp in values]


def instrument_database(engine):
    global _DATABASE_ENGINE
    from opentelemetry.instrumentation.redis import RedisInstrumentor
    from opentelemetry.instrumentation.sqlalchemy import SQLAlchemyInstrumentor
    SQLAlchemyInstrumentor().instrument(engine=engine,enable_commenter=False)
    RedisInstrumentor().instrument()
    _DATABASE_ENGINE=engine
    meter=metrics.get_meter('itclub.application','1.0.0')
    meter.create_observable_gauge('itclub_db_pool_checked_out',callbacks=[_pool_checked_out],unit='1')
    meter.create_observable_gauge('itclub_db_pool_capacity',callbacks=[_pool_capacity],unit='1')


def _pool_checked_out(_):
    if _DATABASE_ENGINE is None: return []
    pool=_DATABASE_ENGINE.pool
    checked_out=getattr(pool,'checkedout',None)
    return [Observation(float(checked_out() if callable(checked_out) else 0),{'pool':'primary'})]


def _pool_capacity(_):
    if _DATABASE_ENGINE is None: return []
    pool=_DATABASE_ENGINE.pool
    size=getattr(pool,'size',None)
    capacity=size() if callable(size) else 0
    overflow=getattr(pool,'_max_overflow',0)
    return [Observation(float(max(0,capacity+overflow)),{'pool':'primary'})]


def instrument_fastapi(app):
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
    FastAPIInstrumentor.instrument_app(app)


def instrument_celery():
    global _CELERY_INSTRUMENTED
    if _CELERY_INSTRUMENTED: return
    from opentelemetry.instrumentation.celery import CeleryInstrumentor
    CeleryInstrumentor().instrument()
    _CELERY_INSTRUMENTED=True


def set_request_id(request_id):
    return _REQUEST_ID.set(request_id)


def reset_request_id(token):
    _REQUEST_ID.reset(token)


def log_event(event,level=logging.INFO,**fields):
    safe={key:value for key,value in fields.items() if key in _LOG_FIELDS and isinstance(value,(str,int,float,bool))}
    _LOGGER.log(level,event,extra=safe)


def record_http_request(method,route,status_code,duration_seconds):
    attributes={'method':method,'route':route,'status_code':str(status_code)}
    if _HTTP_REQUESTS is not None:
        _HTTP_REQUESTS.add(1,attributes)
        _HTTP_DURATION.record(max(0.0,float(duration_seconds)),attributes)
    log_event('http_request',logging.WARNING if status_code>=500 else logging.INFO,
              method=method,route=route,status_code=status_code,duration_ms=round(duration_seconds*1000,3))


def record_cache_lookup(resource,result):
    if _CACHE_LOOKUPS is not None:
        _CACHE_LOOKUPS.add(1,{'resource':resource,'result':result})


def record_backup_task(kind,outcome,duration_seconds=None,exception_type=None):
    if _BACKUP_TASKS is not None:
        _BACKUP_TASKS.add(1,{'kind':kind,'outcome':outcome})
    log_event('backup_task',logging.ERROR if outcome=='failed' else logging.INFO,
              kind=kind,outcome=outcome,duration_ms=round(duration_seconds*1000,3) if duration_seconds is not None else None,
              exception_type=exception_type)


def update_backup_health(queue_depth,queue_age_seconds,latest_success):
    global _BACKUP_QUEUE_DEPTH,_BACKUP_QUEUE_AGE_SECONDS
    with _BACKUP_STATE_LOCK:
        _BACKUP_QUEUE_DEPTH=max(0,int(queue_depth))
        _BACKUP_QUEUE_AGE_SECONDS=max(0.0,float(queue_age_seconds))
        _BACKUP_SUCCESS_TIMESTAMPS.clear()
        _BACKUP_SUCCESS_TIMESTAMPS.update({kind:float(timestamp) for kind,timestamp in latest_success.items() if timestamp is not None})
    log_event('backup_queue_health',queue_depth=_BACKUP_QUEUE_DEPTH,queue_age_seconds=round(_BACKUP_QUEUE_AGE_SECONDS,3))