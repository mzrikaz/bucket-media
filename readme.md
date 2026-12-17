# Bucket Media

Serves the media library from an S3-compatible bucket: Cloudflare R2, Amazon S3, Backblaze B2, Wasabi or DigitalOcean Spaces. Local copies stay on the server as a backup.

## Setup
1. Create a bucket and an API key with read and write access to it.
2. Connect a public address (e.g. https://media.example.com) to the bucket at your storage service.
3. Settings > Bucket Media: fill in the service, bucket, keys and public address. Test connection.
4. Copy existing media. Wait until nothing is waiting or failed.
5. Check the preview image shows, then Switch media to the bucket.

New uploads copy by themselves, deleted media are removed from the bucket, and images converted to WebP replace their bucket copies. "Serve media from this server again" switches back at any time.

While copying, the page updates by itself, and the admin bell says when copying has finished, when files fail and when the bucket cannot be reached.

Updating or briefly deactivating the plugin keeps media on the bucket; on reactivation, uploads made meanwhile are copied. Before removing the plugin for good, press "Serve media from this server again".

## What it stores
- Options: `bucket_media_config`, `bucket_media_secret_key`, `bucket_media_state`; sets the core option `rp_media_url_base` while switched on.
- Table `files` (this plugin's own): one row per copied file and its status.
- Queued jobs: `bucket_media_copy`, `bucket_media_delete`, `bucket_media_import`, `bucket_media_catchup`.
- Admin notifications (bell) in groups `bucket-media-copy`, `-failed`, `-connection`, `-catchup`.
- Script `assets/admin-live.js`, loaded only on the Bucket Media admin page.
Removing the plugin offers to delete all of these.

## Licence
MIT (see LICENSE). No third-party code.
