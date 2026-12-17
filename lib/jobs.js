// Background work: copy, delete and the copy-all sweep. Runs in queue workers, never on page views.
const cfgLib = require('./settings.js');
const store = require('./store.js');
const s3 = require('./s3.js');
const notify = require('./notify.js');

const COPY = 'bucket_media_copy';
const DELETE = 'bucket_media_delete';
const IMPORT = 'bucket_media_import';
const CATCHUP = 'bucket_media_catchup';
const PER_PAGE = 50;
const STALE = 900; // an import with no progress for 15 min may be restarted

// Config re-validated on every use: hosts are built from it.
async function ready(rp) {
  const { config, errors } = cfgLib.validate(await cfgLib.getConfig(rp));
  const secret = await cfgLib.getSecret(rp);
  return !errors.length && cfgLib.isComplete(config, !!secret) ? { c: config, secret } : null;
}

// No unique key: a running job must not swallow a newer push; copied files are skipped anyway.
const queueCopy = (rp, id) => rp.queue.push(COPY, [id], { attempts: 5, backoff: [60, 300, 1800, 7200], timeout: 1800 });
const queueDelete = (rp, files, delay) => files.length ? rp.queue.push(DELETE, [files], { attempts: 5, backoff: [60, 300, 1800], delay: delay || 0 }) : null;
const fileList = (list) => (Array.isArray(list) ? list : []).map((x) => (x && typeof x === 'object' ? x.file : x)).filter(cfgLib.safeFile);

// add_attachment: [id, {files: [{file, path}]}]
// Not set up while media change: the copy list is incomplete, so a full copy is needed before switching on.
const untracked = async (rp) => { if ((await cfgLib.getState(rp)).import !== 'none') await cfgLib.setState(rp, { import: 'none' }); };

async function onAdd(rp, id, f) {
  if (!(await ready(rp))) { await untracked(rp); return; }
  const files = fileList(f && f.files);
  if (!files.length) return;
  for (const n of await store.sync(rp, [{ id: Number(id), files }])) await queueCopy(rp, n);
}

// delete_attachment: same arguments, before the local files go.
async function onDelete(rp, id, f) {
  await store.removeAttachment(rp, Number(id));
  // Paging by offset may skip an item when one is deleted mid-import: run one more pass.
  const st = await cfgLib.getState(rp);
  if (st.import === 'running' && !st.importDirty) await cfgLib.setState(rp, { importDirty: true });
  if (await ready(rp)) await queueDelete(rp, fileList(f && f.files));
}

// rp_attachment_files_changed: [id, {old, new}] (e.g. converted to WebP).
async function onChanged(rp, id, ch) {
  id = Number(id);
  const oldFiles = fileList(ch && ch.old);
  const newFiles = fileList(ch && ch.new);
  const r = await ready(rp);
  const keep = (await store.rowsFor(rp, id)).map((x) => x.file).filter((x) => !oldFiles.includes(x));
  const files = Array.from(new Set(keep.concat(r ? newFiles : [])));
  if (!files.length) { await store.removeAttachment(rp, id); if (!r) await untracked(rp); return; }
  const need = await store.sync(rp, [{ id, files }]);
  if (!r) { await untracked(rp); return; }
  for (const n of need) await queueCopy(rp, n);
  // Late, so cached pages still linking the old files keep working for a while.
  await queueDelete(rp, oldFiles.filter((x) => !newFiles.includes(x)), STALE);
}

async function copyJob(rp, id) {
  id = Number(id);
  const r = await ready(rp);
  if (!r) return;
  let failed = 0;
  let reason = '';
  let connection = false;
  const seen = new Set();
  for (const row of await store.rowsFor(rp, id)) {
    seen.add(row.id);
    if (row.status === 'copied' || row.status === 'missing' || !cfgLib.safeFile(row.file)) continue;
    try {
      const info = await rp.uploads.info(row.file);
      if (!info) { await store.mark(rp, row.id, 'missing', 'Not found on this server, so it cannot be copied.'); continue; }
      const res = await s3.send(rp, r.c, r.secret, 'PUT', row.file, { upload: row.file, contentType: info.mime });
      if (s3.ok(res)) await store.mark(rp, row.id, 'copied', '');
      else {
        failed++;
        reason = s3.why(res);
        connection = connection || s3.isConnection(res);
        await store.mark(rp, row.id, 'failed', reason);
      }
    } catch (e) {
      failed++;
      reason = String((e && e.message) || e).slice(0, 200);
      connection = true; // thrown by the http call: the service did not answer
      await store.mark(rp, row.id, 'failed', reason);
    }
  }
  if (failed) await notify.copyFailed(rp, failed, reason, connection);
  await notify.finishedCheck(rp);
  // Rows added while this ran (files replaced meanwhile) get their own job.
  if ((await store.rowsFor(rp, id)).some((x) => x.status === 'pending' && !seen.has(x.id))) await queueCopy(rp, id);
  // Throwing makes the queue retry later; copied files are skipped next time.
  if (failed) throw new Error(failed + ' file(s) of attachment ' + id + ' could not be copied.');
}

async function deleteJob(rp, files) {
  const r = await ready(rp);
  if (!r) return;
  let failed = 0;
  for (const file of fileList(files)) {
    try {
      if (await store.isTracked(rp, file)) continue;
      const res = await s3.send(rp, r.c, r.secret, 'DELETE', file);
      if (!s3.ok(res) && res.status !== 404) failed++;
    } catch (e) { failed++; }
  }
  if (failed) throw new Error(failed + ' file(s) could not be deleted from the bucket.');
}

// Every file of an attachment from its meta (object, or PHP-serialized from a WordPress import).
function filesFromMeta(post) {
  const main = post._wp_attached_file || (post.meta && post.meta._wp_attached_file);
  if (!cfgLib.safeFile(main)) return [];
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/') + 1) : '';
  const out = [main];
  const m = post._wp_attachment_metadata || (post.meta && post.meta._wp_attachment_metadata);
  if (m && typeof m === 'object') {
    for (const s of Object.values(m.sizes || {})) if (s && typeof s.file === 'string') out.push(dir + s.file);
    if (typeof m.original_image === 'string') out.push(dir + m.original_image);
  } else if (typeof m === 'string') {
    const re = /s:\d+:"(?:file|original_image)";s:\d+:"([^"]{1,255})"/g;
    let x;
    while ((x = re.exec(m))) if (!x[1].includes('/')) out.push(dir + x[1]);
  }
  return Array.from(new Set(out)).filter(cfgLib.safeFile);
}

const nowS = () => Math.floor(Date.now() / 1000);

// REST media item: media_details.file is the full relative path, sizes[].file are names in its folder.
function filesFromRest(m) {
  const d = (m && m.media_details) || {};
  const sizes = {};
  // The 'full' entry repeats the main file with its folder; the others are bare names.
  for (const [k, s] of Object.entries(d.sizes || {})) if (k !== 'full' && s && typeof s.file === 'string' && !s.file.includes('/')) sizes[k] = s;
  return filesFromMeta({ _wp_attached_file: d.file, _wp_attachment_metadata: { sizes, original_image: d.original_image } });
}

// One page of attachments: queryPosts first, the REST media list as a fallback.
async function fetchPage(rp, page) {
  try {
    const res = await rp.queryPosts(
      { post_type: 'attachment', post_status: 'inherit', posts_per_page: PER_PAGE, paged: page, orderby: 'ID', order: 'ASC' },
      { metaKeys: ['_wp_attached_file', '_wp_attachment_metadata'], content: false }
    );
    const posts = (res && res.posts) || [];
    const items = posts.map((p) => ({ id: Number(p.id), files: filesFromMeta(p) })).filter((x) => x.id > 0 && x.files.length);
    if (items.length || (page > 1 && !posts.length)) return { count: posts.length, items, via: 'query' };
    await rp.log('Copy existing media: the content query gave ' + posts.length + ' items with no file names on page ' + page + '; trying the media list.', 'info');
  } catch (e) {
    await rp.log('Copy existing media: the content query failed (' + String((e && e.message) || e).slice(0, 200) + '); trying the media list.', 'warning');
  }
  const list = await rp.api('GET', '/wp/v2/media?per_page=' + PER_PAGE + '&page=' + page + '&orderby=id&order=asc&_fields=id,media_details');
  if (!Array.isArray(list)) throw new Error('the media list was refused: ' + String((list && (list.message || list.code)) || 'no answer').slice(0, 200));
  const rows = list;
  return { count: rows.length, items: rows.map((m) => ({ id: Number(m.id), files: filesFromRest(m) })).filter((x) => x.id > 0 && x.files.length), via: 'rest' };
}

async function importJob(rp, page, start) {
  try { return await importPage(rp, page, start); } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 300);
    await rp.log('Copy existing media failed on page ' + page + ': ' + msg, 'error');
    // Only for the current run: a replaced chain must not mark the new one as failed.
    if (Number((await cfgLib.getState(rp)).importStart) === Number(start)) await cfgLib.setState(rp, { importError: msg, importErrorAt: nowS() });
    throw e;
  }
}

async function importPage(rp, page, start) {
  page = Math.max(1, Number(page) || 1);
  const state = await cfgLib.getState(rp);
  // A restarted import gets a new start token; an older chain stops here.
  if (state.import !== 'running' || Number(start) !== Number(state.importStart)) {
    await rp.log('Copy existing media: an older run (page ' + page + ') stopped.', 'info');
    return;
  }
  if (!(await ready(rp))) { await cfgLib.setState(rp, { import: 'none' }); return; }
  const { count, items, via } = await fetchPage(rp, page);
  // An empty first page means the library could not be read, not that it is empty.
  if (page === 1 && !items.length) throw new Error('no media with files were found (' + via + ', ' + count + ' items).');
  const need = await store.sync(rp, items);
  for (const id of need) await queueCopy(rp, id);
  await rp.log('Copy existing media, page ' + page + ' (' + via + '): ' + count + ' items, ' + items.length + ' with files, ' + need.length + ' queued.', 'info');

  // Re-read: a restart may have happened while this page ran.
  const now = await cfgLib.getState(rp);
  if (now.import !== 'running' || Number(now.importStart) !== Number(start)) return;
  if (count === PER_PAGE) {
    await cfgLib.setState(rp, { page, importAt: nowS(), importError: '' });
    await rp.queue.push(IMPORT, [page + 1, state.importStart], { attempts: 3, backoff: [60, 300], unique: 'import-' + state.importStart + '-' + (page + 1) });
  } else if (now.importDirty) {
    await startImport(rp);
  } else {
    await cfgLib.setState(rp, { import: 'done', page, importAt: nowS(), importError: '' });
    await notify.finishedCheck(rp);
  }
}

// After the plugin was off (an update, or a real deactivation): check the whole library, page by
// page, for uploads and changed files made meanwhile. sync skips copied files, so a short update
// costs only database reads. Does not touch the import state or its notifications.
async function catchupJob(rp, page, queued) {
  page = Math.max(1, Number(page) || 1);
  queued = Math.max(0, Number(queued) || 0);
  if (!(await ready(rp))) return;
  const { count, items } = await fetchPage(rp, page);
  // Only attachments whose files differ from what is tracked: failed and missing rows keep their status.
  const changed = [];
  for (const it of items) {
    const have = new Set((await store.rowsFor(rp, it.id)).map((r) => r.file));
    if (have.size !== it.files.length || it.files.some((f) => !have.has(f))) changed.push(it);
  }
  const need = await store.sync(rp, changed);
  for (const id of need) await queueCopy(rp, id);
  queued += need.length;
  if (count === PER_PAGE) {
    await rp.queue.push(CATCHUP, [page + 1, queued], { attempts: 3, backoff: [60, 300] });
    return;
  }
  await rp.log('Back on: checked the media library, ' + queued + ' media item(s) needed copying.', 'info');
  await notify.catchUp(rp, queued);
}

// Deactivation (updates do it too) only notes the time; activation queues the catch-up.
async function onDeactivate(rp) {
  await cfgLib.setState(rp, { offSince: nowS() });
}
async function onActivate(rp) {
  const st = await cfgLib.getState(rp);
  if (!st.offSince) return;
  if (await ready(rp)) await rp.queue.push(CATCHUP, [1, 0], { attempts: 3, backoff: [60, 300], delay: 5, unique: 'catchup-' + st.offSince });
  await cfgLib.setState(rp, { offSince: 0 });
}

// Running and moved within 2 minutes (a page takes seconds): leave it alone.
const importBusy = (state) => state.import === 'running' && nowS() - (Number(state.importAt) || 0) < 120;

async function startImport(rp) {
  // Strictly newer than the last token, so its unique key never collides.
  const t = Math.max(nowS(), (Number((await cfgLib.getState(rp)).importStart) || 0) + 1);
  await cfgLib.setState(rp, { import: 'running', page: 0, importAt: t, importStart: t, importDirty: false, importError: '' });
  await rp.queue.push(IMPORT, [1, t], { attempts: 3, backoff: [60, 300], unique: 'import-' + t + '-1' });
}

// Re-queues attachments with failed files (up to 500 files a click).
async function retryFailed(rp) {
  const rows = await store.rowsWith(rp, 'failed', 500);
  const ids = Array.from(new Set(rows.map((r) => Number(r.attachment_id))));
  for (const id of ids) {
    await store.resetFailed(rp, id);
    await queueCopy(rp, id);
  }
  return ids.length;
}

module.exports = { PER_PAGE, CATCHUP, catchupJob, onDeactivate, onActivate, untracked, COPY, DELETE, IMPORT, ready, importBusy, onAdd, onDelete, onChanged, copyJob, deleteJob, importJob, startImport, retryFailed, filesFromMeta };
