import secrets
from datetime import date, datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Record(Base):
    __tablename__ = 'records'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    public_id: Mapped[str] = mapped_column(String(40), unique=True, index=True, default=lambda: secrets.token_hex(16).upper())
    kind: Mapped[str] = mapped_column(String(32), index=True)
    status: Mapped[str] = mapped_column(String(32), default='new', index=True)
    name: Mapped[str] = mapped_column(String(160), default='')
    email: Mapped[str] = mapped_column(String(254), default='')
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    personal_data_ciphertext: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True, default=None)
    email_lookup_hmac: Mapped[Optional[str]] = mapped_column(String(254), nullable=True, default=None, index=True)
    linked_member_id: Mapped[Optional[int]] = mapped_column(ForeignKey('records.id'), nullable=True, unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=None, index=True)
    deleted_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default=None)


class MessageReply(Base):
    __tablename__ = 'message_replies'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    public_id: Mapped[str] = mapped_column(String(40), unique=True, index=True, default=lambda: secrets.token_hex(16).upper())
    record_id: Mapped[int] = mapped_column(ForeignKey('records.id'), index=True)
    author: Mapped[str] = mapped_column(String(120))
    body: Mapped[str] = mapped_column(Text, default='')
    body_ciphertext: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True, default=None)
    delivery_status: Mapped[str] = mapped_column(String(16), default='pending', index=True)
    delivery_attempts: Mapped[int] = mapped_column(Integer, default=0)
    delivery_error: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, default=None)
    delivered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class MembershipEmailGuard(Base):
    __tablename__ = 'membership_email_guards'
    email_normalized: Mapped[str] = mapped_column(String(254), primary_key=True)


class MemberEmailGuard(Base):
    __tablename__ = 'member_email_guards'
    email_key: Mapped[str] = mapped_column(String(254), primary_key=True)


class RegistrationEmailGuard(Base):
    __tablename__ = 'registration_email_guards'
    email_normalized: Mapped[str] = mapped_column(String(254), primary_key=True)
    event_public_id: Mapped[str] = mapped_column(String(40), primary_key=True)


class SiteSettings(Base):
    __tablename__ = 'site_settings'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    facebook_url: Mapped[str] = mapped_column(String(2048), default='', server_default='')
    instagram_url: Mapped[str] = mapped_column(String(2048), default='', server_default='')
    discord_url: Mapped[str] = mapped_column(String(2048), default='', server_default='')
    newsletter_url: Mapped[str] = mapped_column(String(2048), default='', server_default='')
    site_content: Mapped[dict] = mapped_column(JSON, default=dict)


class ContentVersion(Base):
    __tablename__ = 'content_versions'
    __table_args__ = (UniqueConstraint('item_type','item_id','version',name='uq_content_versions_item_version'),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    item_type: Mapped[str] = mapped_column(String(32), index=True)
    item_id: Mapped[str] = mapped_column(String(80), index=True)
    version: Mapped[int] = mapped_column(Integer)
    snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    edited_by: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class BackupRun(Base):
    __tablename__ = 'backup_runs'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    task_id: Mapped[str] = mapped_column(String(36), unique=True, index=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    kind: Mapped[str] = mapped_column(String(16), index=True)
    status: Mapped[str] = mapped_column(String(16), index=True)
    artifact_path: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    size_bytes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    error_code: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class IdempotencyRecord(Base):
    __tablename__ = 'idempotency_records'
    __table_args__ = (UniqueConstraint('principal_scope','operation','key_digest',name='uq_idempotency_scope_operation_key'),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    principal_scope: Mapped[str] = mapped_column(String(120))
    operation: Mapped[str] = mapped_column(String(120))
    key_digest: Mapped[str] = mapped_column(String(64))
    request_digest: Mapped[str] = mapped_column(String(64))
    result_type: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    result_reference: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    response_status: Mapped[int] = mapped_column(Integer, default=200, server_default='200')
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class Audit(Base):
    __tablename__ = 'audit_logs'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor: Mapped[str] = mapped_column(String(120))
    action: Mapped[str] = mapped_column(String(80))
    resource: Mapped[str] = mapped_column(String(80))
    resource_id: Mapped[str] = mapped_column(String(80), default='')
    detail: Mapped[str] = mapped_column(Text, default='')
    role: Mapped[str] = mapped_column(String(16), default='unknown', server_default='unknown')
    page: Mapped[str] = mapped_column(String(256), default='', server_default='')
    source: Mapped[str] = mapped_column(String(64), default='', server_default='')
    result: Mapped[str] = mapped_column(String(16), default='success', server_default='success')
    previous_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    entry_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class AuditChainHead(Base):
    __tablename__ = 'audit_chain_heads'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    entry_hash: Mapped[str] = mapped_column(String(64))


class RecycleBinItem(Base):
    __tablename__ = 'recycle_bin_items'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    item_type: Mapped[str] = mapped_column(String(32), index=True)
    item_id: Mapped[str] = mapped_column(String(80), index=True)
    label: Mapped[str] = mapped_column(String(200), default='')
    snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    deleted_by: Mapped[str] = mapped_column(String(120))
    deleted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class AdminSession(Base):
    __tablename__ = 'admin_sessions'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    family_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True, unique=True, index=True)
    generation: Mapped[int] = mapped_column(Integer, default=0, server_default='0')
    previous_token_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    rotated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    account_id: Mapped[Optional[int]] = mapped_column(ForeignKey('rbac_accounts.id'), nullable=True, index=True)
    device_label: Mapped[str] = mapped_column(String(120), default='', server_default='')
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    last_active_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class PasswordResetToken(Base):
    __tablename__ = 'password_reset_tokens'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey('rbac_accounts.id'), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    consumed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    invalidated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class RbacAccount(Base):
    __tablename__ = 'rbac_accounts'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    role: Mapped[str] = mapped_column(String(16), index=True)
    password_salt: Mapped[str] = mapped_column(String(32))
    password_digest: Mapped[str] = mapped_column(String(255))
    active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    permissions: Mapped[list] = mapped_column(JSON, default=list)
    mfa_nonce: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, default=None)
    created_by: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=None, index=True)
    deleted_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default=None)


class MemberDraft(Base):
    __tablename__ = 'member_drafts'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey('rbac_accounts.id'), index=True)
    title: Mapped[str] = mapped_column(String(160))
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=None, index=True)
    deleted_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default=None)


class GalleryAlbum(Base):
    __tablename__ = 'gallery_albums'
    __table_args__ = (UniqueConstraint('slug', name='uq_gallery_albums_slug'),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    slug: Mapped[str] = mapped_column(String(180))
    category: Mapped[str] = mapped_column(String(32), default='event')
    description: Mapped[str] = mapped_column(Text, default='')
    album_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    cover_photo_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    published: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=None, index=True)
    deleted_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default=None)


class GalleryPhoto(Base):
    __tablename__ = 'gallery_photos'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    album_id: Mapped[int] = mapped_column(ForeignKey('gallery_albums.id'), index=True)
    filename: Mapped[str] = mapped_column(String(37), unique=True)
    thumbnail_filename: Mapped[str] = mapped_column(String(37), unique=True)
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    caption: Mapped[str] = mapped_column(String(500), default='')
    photo_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    published: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=None, index=True)
    deleted_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default=None)