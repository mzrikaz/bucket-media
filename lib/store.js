// One row per file to keep in the bucket: status pending | copied | failed | missing.
// missing = not on this server (e.g. a thumbnail lost in a migration); shown, never blocks switching.
const T = 'files';
const quiet = { affectsPages: false };
const STATUSES = ['pending', 'copied', 'failed', 'missing'];

async function install(rp) {
  await rp.db.createTable(T, { attachment_id: 'int', file: 'string', status: 'string', error: 'string', updated: 'int' }, ['attachment_id', 'status', 'file']);
}

const now = () => Math.floor(Date.now() / 1000);
const rowsOf = (r) => (Array.isArray(r) ? r : (r && r.rows) || []);

async function rowsFor(rp, id) {
  return rowsOf(await rp.db.select(T, { attachment_id: id }, { limit: 500 }));
}

// Makes each attachment's rows match its file list: copied files stay copied, the rest become
// pending, files no longer listed go. Returns the ids that need a copy job.
// items: [{id, files: ['2026/12/a.jpg', ...]}]
async function sync(rp, items) {
  const need = [];
  for (const it of items) {
    // One transaction per attachment: the core allows at most 100 operations in one.
    const ops = [];
    const want = new Set(it.files);
    const copied = new Set();
    for (const r of await rowsFor(rp, it.id)) {
      if (r.status === 'copied' && want.has(r.file) && !copied.has(r.file)) { copied.add(r.file); continue; }
      ops.push({ op: 'db_delete', table: T, where: { id: r.id }, affects_pages: false });
    }
    let todo = 0;
    for (const f of want) {
      if (copied.has(f)) continue;
      todo++;
      ops.push({ op: 'db_insert', table: T, row: { attachment_id: it.id, file: f, status: 'pending', error: '', updated: now() }, affects_pages: false });
    }
    if (todo) need.push(it.id);
    for (let i = 0; i < ops.length; i += 100) {
      const r = await rp.db.transaction(ops.slice(i, i + 100));
      if (r && r.error) throw new Error('Saving the file list failed: ' + r.error);
    }
  }
  return need;
}

async function mark(rp, rowId, status, error) {
  await rp.db.update(T, { id: rowId }, { status, error: String(error || '').slice(0, 300), updated: now() }, quiet);
}

async function resetFailed(rp, id) {
  await rp.db.update(T, { attachment_id: id, status: 'failed' }, { status: 'pending', error: '', updated: now() }, quiet);
}

// A path in use again (same name re-uploaded) must not be deleted from the bucket.
async function isTracked(rp, file) {
  return rowsOf(await rp.db.select(T, { file }, { limit: 1 })).length > 0;
}

async function removeAttachment(rp, id) {
  await rp.db.delete(T, { attachment_id: id }, quiet);
}

async function counts(rp) {
  // The core replies {value: n} to db_count.
  const n = async (status) => { const r = await rp.db.count(T, { status }); return Number(r && typeof r === 'object' ? r.value : r) || 0; };
  const [pending, copied, failed, missing] = await Promise.all(STATUSES.map(n));
  return { pending, copied, failed, missing, total: pending + copied + failed + missing };
}

async function rowsWith(rp, status, limit) {
  return rowsOf(await rp.db.select(T, { status }, { orderBy: 'id', order: 'desc', limit }));
}

// One copied image, to show a preview from the public address.
async function sampleCopied(rp) {
  return (await rowsWith(rp, 'copied', 20)).find((x) => /\.(jpe?g|png|webp|gif|avif)$/i.test(x.file)) || null;
}

async function clearAll(rp) {
  for (const status of STATUSES) await rp.db.delete(T, { status }, quiet);
}

module.exports = { install, sync, rowsFor, mark, resetFailed, isTracked, removeAttachment, counts, rowsWith, sampleCopied, clearAll };
