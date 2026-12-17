// Admin form and AI tool actions. The core checks manage_options and the form nonce for the admin
// page; page.js checks the capability again.
const cfgLib = require('./settings.js');
const store = require('./store.js');
const jobs = require('./jobs.js');
const s3 = require('./s3.js');

const LOCATION = ['provider', 'account', 'region', 'bucket', 'prefix'];
// The SDK returns the core's reply instead of throwing: a refused write must not look saved.
const refused = (w) => (w && w.error ? String(w.error).slice(0, 200) : '');

async function save(rp, post) {
  const old = await cfgLib.getConfig(rp);
  const live = !!(await cfgLib.liveBase(rp));
  // While live the location and address fields are disabled in the form (not sent): keep the saved ones.
  const src = live ? old : { provider: post.provider, account: post.account, region: post.region, bucket: post.bucket, prefix: post.prefix, publicUrl: post.public_url };
  const { config, errors } = cfgLib.validate({
    provider: src.provider, account: src.account, region: src.region, bucket: src.bucket,
    accessKey: post.access_key, prefix: src.prefix, publicUrl: src.publicUrl,
  });
  const secret = typeof post.secret_key === 'string' ? post.secret_key.trim() : '';
  const removeKey = post.remove_secret === '1' && !secret;
  if (secret && !/^[A-Za-z0-9+/=._-]{16,128}$/.test(secret)) errors.push('The secret access key has unexpected characters or length.');
  const hasSecret = removeKey ? false : !!(secret || (await cfgLib.getSecret(rp)));
  if (live && removeKey) errors.push('Switch media back to this server before removing the secret access key.');
  else if (live && !cfgLib.isComplete(config, hasSecret)) errors.push('While media load from the bucket, every field must stay filled in.');
  const moved = LOCATION.some((k) => old[k] !== config[k]);
  if (errors.length) return { type: 'error', lines: errors };
  // Key first: a refused key write stops before the location changes. Fixed text, never the core's (could echo the key).
  if ((secret && refused(await rp.updateOption(cfgLib.KEY_OPTION, secret))) || (removeKey && refused(await rp.deleteOption(cfgLib.KEY_OPTION)))) {
    await rp.log('Saving settings failed: the secret access key could not be stored.', 'error');
    return { type: 'error', lines: ['Saving failed: the secret access key could not be stored. Nothing else was changed.'] };
  }
  const fail = refused(await cfgLib.putConfig(rp, config));
  const back = await cfgLib.getConfig(rp);
  if (fail || back.bucket !== config.bucket || back.publicUrl !== config.publicUrl || back.accessKey !== config.accessKey) {
    // Only the type of what came back, never its contents.
    const why = fail || 'the setting did not stick (read back as ' + typeof (await rp.getOption(cfgLib.OPT)) + ')';
    await rp.log('Saving settings failed: ' + why, 'error');
    return { type: 'error', lines: ['Saving the storage settings failed: ' + why + '.'] };
  }
  if (moved) {
    // A new bucket starts empty: forget what was copied to the old one.
    await store.clearAll(rp);
    await cfgLib.setState(rp, { import: 'none', page: 0, test: null });
  }
  const lines = ['Settings saved.'];
  if (removeKey) lines.push('The secret access key was removed.');
  if (moved && old.bucket) lines.push('The copy list was reset for the new location; copy the existing media again.');
  return { type: 'success', lines };
}

async function test(rp) {
  const r = await jobs.ready(rp);
  if (!r) return { type: 'error', lines: ['Fill in every setting, including the secret access key, then test.'] };
  const file = 'bucket-media-test-' + (await rp.randomBytes(6)) + '.txt';
  const text = 'Bucket Media connection test';
  let result;
  try {
    const put = await s3.send(rp, r.c, r.secret, 'PUT', file, { text, contentType: 'text/plain' });
    if (!s3.ok(put)) result = { ok: false, msg: 'Upload failed. ' + s3.why(put) };
    else {
      const get = await s3.send(rp, r.c, r.secret, 'GET', file);
      const del = await s3.send(rp, r.c, r.secret, 'DELETE', file);
      if (!s3.ok(get) || String(get.body) !== text) result = { ok: false, msg: 'The test file was uploaded but could not be read back. ' + s3.why(get) };
      else if (!s3.ok(del)) result = { ok: false, msg: 'Upload and read work, but deleting failed. ' + s3.why(del) };
      else result = { ok: true, msg: 'Connection works: upload, read and delete succeeded.' };
    }
  } catch (e) {
    result = { ok: false, msg: 'Could not reach the storage service: ' + String((e && e.message) || e).slice(0, 200) };
  }
  if (!result.ok) await rp.log('Connection test failed: ' + result.msg, 'warning');
  await cfgLib.setState(rp, { test: Object.assign(result, { at: Math.floor(Date.now() / 1000) }) });
  return { type: result.ok ? 'success' : 'error', lines: [result.msg] };
}

async function copyAll(rp) {
  if (!(await jobs.ready(rp))) return { type: 'error', lines: ['Save every setting first.'] };
  if (jobs.importBusy(await cfgLib.getState(rp))) return { type: 'info', lines: ['Copying is already running.'] };
  await jobs.startImport(rp);
  return { type: 'success', lines: ['Copying started. It runs in the background; refresh this page to see progress.'] };
}

async function retry(rp) {
  const n = await jobs.retryFailed(rp);
  return { type: n ? 'success' : 'info', lines: [n ? 'Trying ' + n + ' media item(s) again.' : 'Nothing has failed.'] };
}

async function switchOn(rp) {
  const r = await jobs.ready(rp);
  if (!r) return { type: 'error', lines: ['Save every setting first.'] };
  const state = await cfgLib.getState(rp);
  const n = await store.counts(rp);
  if (state.import !== 'done') return { type: 'error', lines: ['Copy the existing media first, and wait until it has finished.'] };
  if (!n.copied) return { type: 'error', lines: ['Nothing has been copied yet: the media library may be empty.'] };
  if (n.pending || n.failed) return { type: 'error', lines: ['Every file must be copied first (' + n.pending + ' waiting, ' + n.failed + ' failed).'] };
  const w = refused(await rp.updateOption(cfgLib.BASE, cfgLib.publicBase(r.c)));
  if (w) { await rp.log('Switching on failed: ' + w, 'error'); return { type: 'error', lines: ['Switching failed: ' + w] }; }
  return { type: 'success', lines: ['Media now load from ' + cfgLib.publicBase(r.c) + '. Check a few pages.'] };
}

async function switchOff(rp) {
  const w = refused(await rp.updateOption(cfgLib.BASE, ''));
  if (w) { await rp.log('Switching off failed: ' + w, 'error'); return { type: 'error', lines: ['Switching back failed: ' + w] }; }
  return { type: 'success', lines: ['Media load from this server again. Copies stay in the bucket.'] };
}

const ACTIONS = { save, test, copy_all: copyAll, retry, switch_on: switchOn, switch_off: switchOff };

async function run(rp, post) {
  const a = typeof post.bucket_media_action === 'string' ? post.bucket_media_action : '';
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, a)) return { type: 'error', lines: ['Unknown action.'] };
  return ACTIONS[a](rp, post);
}

module.exports = { run, switchOff };
