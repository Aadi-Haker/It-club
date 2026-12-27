"""Add photo albums and their private image metadata."""
import sqlalchemy as sa
from sqlalchemy import inspect
from alembic import op


revision = '0012_gallery'
down_revision = '0011_full_site_content_versions'
branch_labels = None
depends_on = None


def upgrade():
    tables = set(inspect(op.get_bind()).get_table_names())
    if 'gallery_albums' not in tables:
        op.create_table(
            'gallery_albums',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('title', sa.String(length=160), nullable=False),
            sa.Column('slug', sa.String(length=180), nullable=False),
            sa.Column('category', sa.String(length=32), nullable=False),
            sa.Column('description', sa.Text(), nullable=False),
            sa.Column('album_date', sa.Date(), nullable=True),
            sa.Column('cover_photo_id', sa.Integer(), nullable=True),
            sa.Column('sort_order', sa.Integer(), nullable=False),
            sa.Column('published', sa.Boolean(), nullable=False),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
            sa.Column('deleted_by', sa.String(length=120), nullable=True),
            sa.PrimaryKeyConstraint('id'),
            sa.UniqueConstraint('slug', name='uq_gallery_albums_slug'),
        )
        op.create_index('ix_gallery_albums_published', 'gallery_albums', ['published'], unique=False)
        op.create_index('ix_gallery_albums_deleted_at', 'gallery_albums', ['deleted_at'], unique=False)
    if 'gallery_photos' not in tables:
        op.create_table(
            'gallery_photos',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('album_id', sa.Integer(), nullable=False),
            sa.Column('filename', sa.String(length=37), nullable=False),
            sa.Column('thumbnail_filename', sa.String(length=37), nullable=False),
            sa.Column('width', sa.Integer(), nullable=False),
            sa.Column('height', sa.Integer(), nullable=False),
            sa.Column('caption', sa.String(length=500), nullable=False),
            sa.Column('photo_date', sa.Date(), nullable=True),
            sa.Column('sort_order', sa.Integer(), nullable=False),
            sa.Column('published', sa.Boolean(), nullable=False),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
            sa.Column('deleted_by', sa.String(length=120), nullable=True),
            sa.ForeignKeyConstraint(['album_id'], ['gallery_albums.id']),
            sa.PrimaryKeyConstraint('id'),
            sa.UniqueConstraint('filename'),
            sa.UniqueConstraint('thumbnail_filename'),
        )
        op.create_index('ix_gallery_photos_album_id', 'gallery_photos', ['album_id'], unique=False)
        op.create_index('ix_gallery_photos_published', 'gallery_photos', ['published'], unique=False)
        op.create_index('ix_gallery_photos_deleted_at', 'gallery_photos', ['deleted_at'], unique=False)


def downgrade():
    raise RuntimeError('Automatic downgrade is disabled to protect Gallery and recoverable content.')