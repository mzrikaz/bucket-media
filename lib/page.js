// Settings > Bucket Media screen: WordPress admin classes only, every value escaped.
// #bm-live (status and lists, no forms) is reloaded by assets/admin-live.js while data-busy="1".
const cfgLib = require('./settings.js');
const store = require('./store.js');
const actions = require('./actions.js');
const jobs = require('./jobs.js');

function render(rp, d) {
  const e = rp.esc;
  const { c, hasSecret, state, n, base, sample, failed, missing, notice, url } = d;
  const complete = cfgLib.isComplete(c, hasSecret);
  const live = !!base;
  const importing = jobs.importBusy(state);
  const busy = importing || n.pending > 0;
  const canSwitch = complete && state.import === 'done' && !n.pending && !n.failed && n.copied > 0;

  const pill = live ? ['success', 'Live from the bucket'] : !complete ? ['', 'Not set up'] : busy ? ['warning', 'Copying'] : canSwitch ? ['info', 'Ready to switch on'] : ['', 'Set up, not copied yet'];
  const opt = (v, label, cur) => '<option value="' + e(v) + '"' + (v === cur ? ' selected' : '') + '>' + e(label) + '</option>';
  const field = (id, label, value, help, extra = '') =>
    '<tr><th scope="row"><label for="bm-' + id + '">' + e(label) + '</label></th><td><input id="bm-' + id + '" name="' + id + '" class="regular-text" value="' + e(value) + '" ' + extra + '>' +
    (help ? '<p class="description" id="bm-' + id + '-help">' + e(help) + '</p>' : '') + '</td></tr>';
  const lock = live ? ' disabled' : '';
  const actionForm = (action, label, cls, disabled) =>
    '<form method="post" style="display:inline-block;margin-block-end:var(--rp-space-2)"><input type="hidden" name="bucket_media_action" value="' + action + '">' +
    '<button type="submit" class="button ' + cls + '"' + (disabled ? ' disabled' : '') + '>' + e(label) + '</button></form> ';
  const box = (title, inner) => '<div class="postbox"><div class="postbox-header"><h2 class="hndle">' + e(title) + '</h2></div><div class="inside">' + inner + '</div></div>';

  // Status
  let st = '<p><span class="rp-pill' + (pill[0] ? ' rp-pill-' + pill[0] : '') + '">' + e(pill[1]) + '</span></p>';
  if (busy && n.total) st += '<p><label for="bm-progress">' + e('Copied ' + n.copied + ' of ' + n.total + ' files') + '</label><br><progress id="bm-progress" max="' + n.total + '" value="' + n.copied + '" style="inline-size:min(100%,320px)"></progress></p>';
  st += '<p>' + e(n.copied + ' files copied, ' + n.pending + ' waiting, ' + n.failed + ' failed' + (n.missing ? ', ' + n.missing + ' missing on this server' : '') + '.') + '</p>';
  if (busy) st += '<p class="description">This page updates by itself. You can leave it: a notification in the bell says when copying has finished.</p>';
  if (complete && !n.total && state.import !== 'running') st += '<p class="description">Nothing copied yet. Use Copy existing media below.</p>';
  if (state.importError) st += '<div class="notice notice-error"><p>' + e('Copying the existing media stopped: ' + state.importError) + '</p></div>';
  if (state.import === 'running' && !importing) st += '<p class="description">Copying the library has stopped making progress. Use Copy existing media to start it again.</p>';
  if (importing) st += '<p>' + e('Going through the media library: ' + (state.page * jobs.PER_PAGE) + ' items listed so far.') + '</p>';
  if (state.test) st += '<p class="description">' + e('Last connection test: ' + state.test.msg) + '</p>';
  if (base) st += '<p>' + e('Media address in use: ' + base) + '</p>';
  st += '<noscript><p><a class="button" href="' + e(url) + '">Refresh</a></p></noscript>';

  // Actions
  let ac = '<p>New uploads are copied by themselves. Copy the existing library once; when it has finished, check the preview image and switch on.</p><p>';
  ac += actionForm('test', 'Test connection', '', !complete);
  ac += actionForm('copy_all', 'Copy existing media', '', !complete || importing);
  if (n.failed) ac += actionForm('retry', 'Try failed files again', '', !complete);
  ac += '</p><p>';
  ac += live ? actionForm('switch_off', 'Serve media from this server again', '', false) : actionForm('switch_on', 'Switch media to the bucket', 'button-primary', !canSwitch);
  ac += '</p>';
  if (sample && complete) {
    const src = cfgLib.publicBase(c) + '/' + sample.file.split('/').map(encodeURIComponent).join('/');
    ac += '<p>Check before switching: this copied image should show below, loaded from the public media address. If it does not, the address is not connected to the bucket yet.</p>' +
      '<p><img src="' + e(src) + '" alt="A copied image, loaded from the public media address" width="320" height="168" style="max-width:min(100%,320px);height:auto"></p>';
  }

  // Failures and missing files
  const list = (title, intro, rows) => {
    if (!rows.length) return '';
    let t = '<p>' + e(intro) + '</p><table class="wp-list-table widefat"><thead><tr><th scope="col" class="column-primary">File</th><th scope="col">Reason</th></tr></thead><tbody>';
    for (const r of rows) t += '<tr><td class="column-primary" style="overflow-wrap:anywhere">' + e(r.file) + '</td><td data-colname="Reason">' + e(r.error) + '</td></tr>';
    return box(title, t + '</tbody></table>');
  };

  // Settings
  let se = '';
  if (live) se += '<p class="description">Switch media back to this server before changing the service, bucket, folder or public address.</p>';
  se += '<form method="post"><input type="hidden" name="bucket_media_action" value="save"><table class="form-table" role="presentation">';
  se += '<tr><th scope="row"><label for="bm-provider">Service</label></th><td><select id="bm-provider" name="provider"' + lock + '>' +
    Object.keys(cfgLib.PROVIDERS).map((k) => opt(k, cfgLib.PROVIDERS[k].label, c.provider)).join('') + '</select></td></tr>';
  se += field('account', 'Cloudflare account ID', c.account, 'R2 only: the 32-character ID in your Cloudflare dashboard.', 'autocomplete="off" spellcheck="false" aria-describedby="bm-account-help"' + lock);
  se += field('region', 'Region', c.region, 'Not for R2. S3 e.g. eu-west-1, B2 e.g. us-west-004, Spaces e.g. nyc3.', 'autocomplete="off" spellcheck="false" aria-describedby="bm-region-help"' + lock);
  se += field('bucket', 'Bucket name', c.bucket, '', 'autocomplete="off" spellcheck="false" required' + lock);
  se += field('prefix', 'Folder in the bucket', c.prefix, 'Optional, e.g. uploads. Leave empty to use the bucket root.', 'autocomplete="off" spellcheck="false" aria-describedby="bm-prefix-help"' + lock);
  se += field('access_key', 'Access key ID', c.accessKey, '', 'autocomplete="off" spellcheck="false" required');
  se += '<tr><th scope="row"><label for="bm-secret">Secret access key</label></th><td><input id="bm-secret" name="secret_key" type="password" class="regular-text" autocomplete="new-password" value="" aria-describedby="bm-secret-help">' +
    '<p class="description" id="bm-secret-help">' + e(hasSecret ? 'Saved. Leave empty to keep it; it is never shown again.' : 'Not set yet.') + '</p>' +
    (hasSecret && !live ? '<p><label><input type="checkbox" name="remove_secret" value="1"> Remove the saved secret access key</label></p>' : '') + '</td></tr>';
  se += field('public_url', 'Public media address', c.publicUrl, 'Where visitors get files, e.g. https://media.example.com. Connect this address to the bucket at your storage service.', 'type="url" inputmode="url" autocomplete="off" spellcheck="false" required aria-describedby="bm-public_url-help"' + lock);
  se += '</table><p><button type="submit" class="button button-primary">Save settings</button></p></form>';

  let h = '<div class="wrap"><h1 class="wp-heading-inline">Bucket Media</h1><hr class="wp-header-end">';
  if (notice) h += '<div class="notice notice-' + e(notice.type) + '">' + notice.lines.map((l) => '<p>' + e(l) + '</p>').join('') + '</div>';
  h += '<p id="bm-announce" class="screen-reader-text" role="status"></p>';
  h += '<div id="bm-live" data-busy="' + (busy ? '1' : '0') + '">' + box('Status', st) + '</div>';
  if (complete) h += box('Copy and switch', ac);
  h += list('Failed files', 'These are tried again by themselves a few times. Fix the reason, then use Try failed files again.', failed) +
    list('Missing on this server', 'These files are listed in the media library but are not on this server, so they cannot be copied. They do not block switching.', missing);
  h += box('Storage', se);
  return h + '</div>';
}

async function page(rp, req) {
  if (!(await rp.currentUserCan('manage_options'))) return '<div class="wrap"><p>Sorry, you are not allowed to manage this.</p></div>';
  let notice = null;
  // Forms post back to this same address (no action attribute), as the core expects.
  if (req && String(req.method || '').toUpperCase() === 'POST') notice = await actions.run(rp, req.post || {});
  const [c, secret, state, n, base, sample, failed, missing] = await Promise.all([
    cfgLib.getConfig(rp), cfgLib.getSecret(rp), cfgLib.getState(rp), store.counts(rp),
    cfgLib.liveBase(rp), store.sampleCopied(rp), store.rowsWith(rp, 'failed', 20), store.rowsWith(rp, 'missing', 20),
  ]);
  return render(rp, { c, hasSecret: !!secret, state, n, base, sample, failed, missing, notice, url: '?page=bucket-media' });
}

module.exports = { page };
