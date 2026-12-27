# Gallery operations and deployment

The canonical public page is `/gallery.html`. It contains no seeded/demo club photos: new installations show an empty state until an authorized administrator uploads actual club photos. The existing site-content model enforces a visible Gallery link in navigation/footer for both defaults and saved content. The API sitemap and local static server sitemap include Gallery.

## Admin workflow and permissions

- `gallery:read` lists active albums and photos and enables admin previews.
- `gallery:upload` permits bulk uploads (at most 10 files per request).
- `gallery:edit` creates and edits albums/photos, selects covers, and changes their order.
- `gallery:publish` publishes/unpublishes albums or individual photos; it does not grant edit access.
- `gallery:delete` moves albums/photos to the existing Super Admin Recycle Bin. Restore and permanent purge follow the existing Recycle Bin policy.
- Super Admin has every Gallery permission. Grant Admin permissions explicitly in Users & Roles; every create, upload, update, reorder, publish, delete, and restore action is written to the existing audit log.

## Upload and publication behavior

The server decodes the uploaded content with Pillow; the filename and browser MIME type are not trusted. It accepts only complete JPEG, PNG, and WebP files up to 5 MiB, dimensions up to 8192 × 8192 and 16 megapixels. Each accepted source is orientation-corrected, re-encoded as random-name WebP without EXIF/GPS metadata, and accompanied by a WebP thumbnail. Uploads are limited to 10 files per batch, bounded by the API request limit, and rate-limited.

Uploads and new albums remain drafts. Both the public list and the individual image endpoint require an active, published album and an active, published photo; drafts, recycled photos, and photos in recycled albums return 404 publicly. Photo bytes are stored in the existing `MEDIA_DIR`; database rows hold only identifiers, captions, dates, ordering, dimensions, and publication state.

## Deployment checklist

1. Set `PUBLIC_SITE_URL` to the real canonical HTTPS origin. It is used by the API-generated `/sitemap.xml`; the optional Next.js sitemap uses its existing `NEXT_PUBLIC_SITE_URL` setting.
2. Set `MEDIA_DIR` to persistent storage mounted read/write by every API replica and read-only by backup workers. In local Compose, the API stores uploads under `/app/media` on the `media_data` named volume; production must use a shared durable volume/object-storage integration appropriate to the provider.
3. Before applying `0012_gallery` to any existing database, create and verify both a PostgreSQL backup and a media backup with the existing encrypted scripts in [`DEPLOYMENT.md`](DEPLOYMENT.md). Pause uploads or use a consistent snapshot so database rows and image files correspond, store backups in a separate restricted persistent destination, and record the ciphertext checksums. Then run the normal controlled `alembic upgrade head` step. No production database was migrated for this code change.
4. Configure the reverse proxy body limit to allow at least 10 × (5 MiB + multipart overhead) on `/api/admin/gallery/albums/{id}/photos`, while retaining the smaller limits on unrelated APIs. Configure request/read timeouts for image decoding and the database.
5. Grant the appropriate `gallery:*` permissions, review consent/retention policies for real student photos, and verify a staging backup/restore drill before production uploads.

The repository does not identify a production hostname, persistent media provider, or backup destination. Those values must be supplied by the deployment owner; no real photos or production configuration were added.