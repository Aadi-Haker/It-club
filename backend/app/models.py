import secrets
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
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
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=None, index=True)
    deleted_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, default=None)


class MembershipEmailGuard(Base):
    __tablename__ = 'membership_email_guards'
    email_normalized: Mapped[str] = mapped_column(String(254), primary_key=True)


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
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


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
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    account_id: Mapped[Optional[int]] = mapped_column(ForeignKey('rbac_accounts.id'), nullable=True, index=True)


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