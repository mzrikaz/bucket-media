const rp = require('rustpress')();
const jobs = require('./lib/jobs.js');
const store = require('./lib/store.js');
const { page } = require('./lib/page.js');

rp.onActivate(async () => { await store.install(rp); await jobs.onActivate(rp); });

// Updates deactivate and reactivate the plugin, so deactivation keeps the media address and the
// copy status (switching back here would undo the switch on every update); it notes the time,
// and activation copies what was uploaded meanwhile. Readme: switch back before removing it.
rp.onDeactivate(async () => { await jobs.onDeactivate(rp); });

// The live-progress script, only on this plugin's admin page.
rp.addAction('admin_enqueue_scripts', () => {
  const q = (rp.request() || {}).get || {};
  if (q.page === 'bucket-media') rp.enqueueScript('bucket-media-live', 'assets/admin-live.js', { where: 'admin', version: '1.1.0', strategy: 'defer' });
});

// Media library events (admin and REST uploads only; nothing runs on visitor pages).
rp.addAction('add_attachment', (id, f) => jobs.onAdd(rp, id, f), 10, 2);
rp.addAction('delete_attachment', (id, f) => jobs.onDelete(rp, id, f), 10, 2);
rp.addAction('rp_attachment_files_changed', (id, ch) => jobs.onChanged(rp, id, ch), 10, 2);

// Queue workers.
// Failures are logged (Tools > Logs) and rethrown so the queue retries.
const logged = (what, fn) => async (...a) => {
  try { return await fn(...a); } catch (e) { await rp.log(what + ' failed: ' + String((e && e.message) || e).slice(0, 300), 'warning'); throw e; }
};
rp.addAction(jobs.COPY, logged('Copying a media item', (id) => jobs.copyJob(rp, id)));
rp.addAction(jobs.DELETE, logged('Deleting from the bucket', (files) => jobs.deleteJob(rp, files)));
rp.addAction(jobs.IMPORT, (pageNo, start) => jobs.importJob(rp, pageNo, start), 10, 2);
rp.addAction(jobs.CATCHUP, logged('Checking the library after being off', (pageNo, queued) => jobs.catchupJob(rp, pageNo, queued)), 10, 2);

require('./lib/ai-tools.js').register(rp);

rp.addSubmenuPage('settings', 'bucket-media', 'Bucket Media', (req) => page(rp, req), { capability: 'manage_options' });

rp.run();
