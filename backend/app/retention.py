from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import Audit, ContentVersion, IdempotencyRecord, MembershipEmailGuard, MessageReply, Record, RecycleBinItem, RegistrationEmailGuard


PUBLIC_SUBMISSION_KINDS=('membership','registration','contact')


def purge_expired_idempotency_records(session:Session,now:datetime|None=None):
    cutoff=now or datetime.now(timezone.utc)
    result=session.execute(delete(IdempotencyRecord).where(IdempotencyRecord.expires_at<=cutoff))
    session.commit()
    return int(result.rowcount or 0)


def purge_expired_page_views(session:Session,retention_days:int,now:datetime|None=None):
    if retention_days<1: raise ValueError('Page-view retention must be at least one day.')
    cutoff=(now or datetime.now(timezone.utc))-timedelta(days=retention_days)
    result=session.execute(delete(Audit).where(Audit.action=='page_view',Audit.created_at<cutoff))
    session.commit()
    return int(result.rowcount or 0)


def purge_expired_public_submissions(session:Session,retention_days:int,now:datetime|None=None,batch_size:int=5000):
    if retention_days<1: raise ValueError('Personal-data retention must be at least one day.')
    if batch_size<1: raise ValueError('Retention batch size must be positive.')
    cutoff=(now or datetime.now(timezone.utc))-timedelta(days=retention_days)
    expired=session.scalars(
        select(Record).where(Record.kind.in_(PUBLIC_SUBMISSION_KINDS),Record.created_at<cutoff)
        .order_by(Record.created_at,Record.id).limit(batch_size)
    ).all()
    if not expired: return {'records_deleted':0,'recycle_items_deleted':0,'content_versions_deleted':0}

    record_ids=[record.id for record in expired]
    public_ids=[record.public_id for record in expired]
    session.execute(delete(MessageReply).where(MessageReply.record_id.in_(record_ids)))
    membership_emails={record.email.strip().casefold() for record in expired if record.kind=='membership' and record.email}
    registration_event_ids=set()
    for record in expired:
        if record.kind!='registration' or not record.email or not isinstance(record.payload,dict): continue
        event_id=record.payload.get('event_id')
        if not isinstance(event_id,str) or not event_id:
            event_name=record.payload.get('event')
            if isinstance(event_name,str) and event_name:
                event_id=session.scalar(select(Record.public_id).where(Record.kind=='event',Record.name==event_name))
        if event_id: registration_event_ids.add((record.email.strip().casefold(),event_id))

    recycle_result=session.execute(delete(RecycleBinItem).where(
        RecycleBinItem.item_type=='record',RecycleBinItem.item_id.in_([str(record_id) for record_id in record_ids]),
    ))
    version_result=session.execute(delete(ContentVersion).where(
        ContentVersion.item_type=='record',ContentVersion.item_id.in_(public_ids),
    ))
    session.execute(delete(Record).where(Record.id.in_(record_ids)))
    session.flush()

    for email in membership_emails:
        remaining=session.scalar(select(Record.id).where(
            Record.kind=='membership',Record.deleted_at.is_(None),func.lower(Record.email)==email,
        ).limit(1))
        if remaining is None:
            session.execute(delete(MembershipEmailGuard).where(MembershipEmailGuard.email_normalized==email))

    for email,event_id in registration_event_ids:
        event_name=session.scalar(select(Record.name).where(Record.kind=='event',Record.public_id==event_id))
        remaining=session.scalars(select(Record).where(
            Record.kind=='registration',Record.deleted_at.is_(None),func.lower(Record.email)==email,
        )).all()
        has_registration=any(
            isinstance(record.payload,dict)
            and (record.payload.get('event_id')==event_id
                 or (not record.payload.get('event_id') and event_name and record.payload.get('event')==event_name))
            for record in remaining
        )
        if not has_registration:
            session.execute(delete(RegistrationEmailGuard).where(
                RegistrationEmailGuard.email_normalized==email,
                RegistrationEmailGuard.event_public_id==event_id,
            ))

    session.commit()
    return {
        'records_deleted':len(record_ids),
        'recycle_items_deleted':int(recycle_result.rowcount or 0),
        'content_versions_deleted':int(version_result.rowcount or 0),
    }