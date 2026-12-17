# bucket-media (agents)
Reusable media offload to S3-compatible storage. Sandboxed JS. MIT, author Takkufy.

## Files
- plugin.js: wiring only (activation creates table + catch-up, deactivation notes offSince, attachment hooks, queue workers, AI tools, admin page, admin script only on ?page=bucket-media).
- lib/notify.js: bell notifications (finishedCheck once per import run via state.notifiedRun, copyFailed, catchUp).
- assets/admin-live.js: polls the admin page (GET, same origin) every 4 s while #bm-live data-busy=1, swaps #bm-live (status only, no forms: their nonce comes from the core) via DOMParser + replaceWith; reloads once (GET) when busy ends; announces pill changes in #bm-announce; gives up after ~30 min without change.
- Failure and connection notifications are throttled to one per hour per group (rp.cache).
- lib/settings.js (never name a file config.*: the core treats it as private): options, validation (`validate`, `safeFile`), `objectKey`, `publicBase`, state, `liveBase` (live = rp_media_url_base set).
- lib/s3.js: SigV4 `send(rp, cfg, secret, method, file, {text|upload, contentType})`, `ok`, `why` (plain error, never keys), `endpoint`.
- lib/store.js: table `files` {attachment_id, file, status pending|copied|failed|missing, error, updated}; `sync` keeps copied rows.
- lib/jobs.js: hook handlers and queue jobs (copy per attachment, delete list, import sweep 50 per page via queryPosts + attachment meta).
- lib/actions.js: actions save, test, copy_all, retry, switch_on, switch_off (admin form and AI tools).
- lib/ai-tools.js: status (read), test_connection (draft), copy_existing, retry_failed, switch {to: on|off} (ask); ability site.
- lib/page.js: Settings > Bucket Media screen (admin classes, rp.esc everywhere).

## Permissions
network (provider hosts only, plugin.json), uploads (stream files), site (rp_media_url_base), content:read (list attachments), admin (the live-progress script on its own admin page).

## Invariants
- db_count replies {value}; db_select replies {rows}.
- rp.db.transaction takes 1 to 100 ops: store.sync writes one transaction per attachment (chunked by 100).
- bucket_media_config and bucket_media_state are stored as JSON text (putConfig/setState) and read with readObj: object option values did not read back on this core.
- Secret key: option bucket_media_secret_key, never rendered, logged or returned by tools.
- Config re-validated in `jobs.ready` before building hosts.
- Switch on only when import done, copied > 0, no pending/failed rows (missing rows don't block). While live: location locked, every field required, key can't be removed.
- Location change resets the table and import state.
- Live state is rp_media_url_base, never STATE (jobs rewrite STATE).
- Copy jobs have no unique key (a running job must not swallow a newer push); copied files are skipped. Old files after WebP conversion are deleted from the bucket 15 min later.
- Import lists attachments with queryPosts (post_status inherit), falling back to rp.api GET /wp/v2/media (context=edit) when it throws or finds no files; each page logs an info line. Job failures are logged.
- Import counts as stuck after 2 min without progress (copy_all restarts it); each run has a start token (importStart) passed to its page jobs, older chains stop.
- Media changes while not set up reset import to none. Deactivation does NOT reset or switch back (updates deactivate too); activation queues bucket_media_catchup [page, queued] which sweeps the whole library (50 a page) without touching import state.
- Public address locked while live too.
- Deletes while not set up leave objects in the bucket; a PUT finishing after its DELETE may leave an orphan (storage cost only).
- deleteJob skips paths still tracked in the table (name reused by a new upload).
- A delete during import sets importDirty; the last page then restarts the import (copied files skipped).
- Concurrent syncs of one attachment may leave duplicate rows briefly; the next sync removes them.
- PUT timeout 600 s (as in the offload guide).
- Nothing runs on visitor pages: only media-event actions and queue jobs, so no scope (uploads come through admin and REST; queue workers must not be scoped out).
- page.js preview <img> points at the owner's public media address on purpose (check before switching).
- Known gap: right after switching on, a new upload's URLs point at the bucket until its copy job finishes (seconds).
