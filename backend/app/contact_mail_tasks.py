import os
from datetime import datetime, timezone

from celery.exceptions import Retry

from app.celery_app import celery_app
from app.contact_reply_mail import send_contact_reply
from app.main import MessageReply, Record, SessionLocal
from app.telemetry import log_event


@celery_app.task(bind=True, name='app.contact_mail_tasks.deliver_contact_reply',
                 max_retries=3, acks_late=True, reject_on_worker_lost=True, ignore_result=True)
def deliver_contact_reply(self, reply_id):
    with SessionLocal() as session:
        reply = session.get(MessageReply, reply_id)
        if reply is None or reply.delivery_status == 'sent':
            return
        record = session.get(Record, reply.record_id)
        if record is None or record.kind != 'contact' or record.deleted_at is not None:
            reply.delivery_status = 'failed'
            reply.delivery_error = 'ContactUnavailable'
            session.commit()
            return

        try:
            subject = (record.payload or {}).get('subject', 'Your message')
            subject = 'Re: ' + str(subject).replace('\r', ' ').replace('\n', ' ')[:160]
            send_contact_reply(
                record.email, subject, reply.body,
                os.getenv('SMTP_HOST', '').strip(),
                int(os.getenv('SMTP_PORT', '587')),
                os.getenv('SMTP_USERNAME', '').strip(),
                os.getenv('SMTP_PASSWORD', ''),
                os.getenv('SMTP_FROM', '').strip(),
                int(os.getenv('SMTP_TIMEOUT_SECONDS', '10')),
            )
        except Exception as error:
            reply.delivery_attempts += 1
            reply.delivery_error = type(error).__name__[:64]
            if self.request.retries < self.max_retries:
                reply.delivery_status = 'retrying'
                session.commit()
                try:
                    raise self.retry(exc=error, countdown=min(60, 2 ** (self.request.retries + 1)))
                except Retry:
                    raise
            reply.delivery_status = 'failed'
            session.commit()
            log_event('contact_reply_delivery_failed', level=40, reply_id=reply.public_id,
                      error_type=type(error).__name__)
            return

        reply.delivery_attempts += 1
        reply.delivery_status = 'sent'
        reply.delivery_error = None
        reply.delivered_at = datetime.now(timezone.utc)
        record.status = 'replied'
        session.commit()
        log_event('contact_reply_delivery_accepted', reply_id=reply.public_id)
