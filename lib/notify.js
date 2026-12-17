// Bell notifications for administrators. One group per kind, so a newer one replaces the older.
const cfgLib = require('./settings.js');
const store = require('./store.js');

const PAGE = 'page?page=bucket-media';

// throttle: seconds during which the same group is not sent again (failure storms during an outage).
async function send(rp, group, title, body, throttle) {
  try {
    if (throttle) {
      if (await rp.cache.get('sent-' + group, 'notify')) return;
      await rp.cache.set('sent-' + group, 1, { group: 'notify', ttl: throttle });
    } await rp.notifyAdmins(title, body, rp.adminUrl(PAGE), 'bucket-media-' + group); } catch (e) {
    await rp.log('Notification failed: ' + String((e && e.message) || e).slice(0, 200), 'warning');
  }
}

// After a copy job or the last import page: once per copy run, say it has finished.
async function finishedCheck(rp) {
  const state = await cfgLib.getState(rp);
  if (state.import !== 'done' || !state.importStart || Number(state.notifiedRun) === Number(state.importStart)) return;
  const n = await store.counts(rp);
  if (n.pending) return;
  await cfgLib.setState(rp, { notifiedRun: state.importStart });
  const live = !!(await cfgLib.liveBase(rp));
  if (n.failed) {
    await send(rp, 'copy', 'Bucket Media: copying finished with problems', n.copied + ' files copied, ' + n.failed + ' failed. Failed files are tried again by themselves a few times; open Bucket Media to see why.');
  } else {
    await send(rp, 'copy', 'Bucket Media: all media copied', n.copied + ' files are in the bucket.' + (live ? '' : ' Check the preview image, then switch media to the bucket.'));
  }
}

// A file that could not be copied; connection problems get their own notification.
async function copyFailed(rp, count, reason, connection) {
  if (connection) await send(rp, 'connection', 'Bucket Media cannot reach the bucket', reason + ' New uploads are not copied until this is fixed. Use Test connection on the Bucket Media page.', 3600);
  else await send(rp, 'failed', 'Bucket Media: files could not be copied', reason + ' They are tried again by themselves; the Bucket Media page lists them.', 3600);
}

async function catchUp(rp, count) {
  if (count) await send(rp, 'catchup', 'Bucket Media: copying media after being off', count + ' media item(s) still needed copying when the plugin came back on; they are being copied now.');
}

module.exports = { finishedCheck, copyFailed, catchUp };
