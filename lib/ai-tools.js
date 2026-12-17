// AI tools: the same actions as the Settings > Bucket Media buttons. Settings themselves stay on
// the screen (the secret key must be typed by a person).
const cfgLib = require('./settings.js');
const store = require('./store.js');
const actions = require('./actions.js');

const none = { type: 'object', properties: {}, additionalProperties: false };
const say = (r) => ({ ok: r.type === 'success' || r.type === 'info', message: r.lines.join(' ') });

function register(rp) {
  rp.registerAiTool('status', { description: 'Bucket Media status: whether it is set up and live, files copied, waiting and failed, last connection test (never keys).', risk: 'read', ability: 'site', inputSchema: none },
    async () => {
      const [c, secret, state, n, failed, base] = await Promise.all([cfgLib.getConfig(rp), cfgLib.getSecret(rp), cfgLib.getState(rp), store.counts(rp), store.rowsWith(rp, 'failed', 10), cfgLib.liveBase(rp)]);
      return {
        configured: cfgLib.isComplete(c, !!secret), service: cfgLib.PROVIDERS[c.provider] ? cfgLib.PROVIDERS[c.provider].label : '',
        bucket: c.bucket, public_address: c.publicUrl, live: !!base, copy_existing: state.import, copy_error: state.importError || '',
        files: n, last_test: state.test, recent_failures: failed.map((r) => ({ file: r.file, reason: r.error })),
      };
    });
  rp.registerAiTool('test_connection', { description: 'Upload, read back and delete a small test file in the bucket.', risk: 'draft', ability: 'site', inputSchema: none },
    async () => say(await actions.run(rp, { bucket_media_action: 'test' })));
  rp.registerAiTool('copy_existing', { description: 'Start copying the whole existing media library to the bucket in the background.', risk: 'ask', ability: 'site', inputSchema: none },
    async () => say(await actions.run(rp, { bucket_media_action: 'copy_all' })));
  rp.registerAiTool('retry_failed', { description: 'Queue the files that failed to copy again.', risk: 'ask', ability: 'site', inputSchema: none },
    async () => say(await actions.run(rp, { bucket_media_action: 'retry' })));
  rp.registerAiTool('switch', {
    description: 'Serve media from the bucket (on: only when every file is copied) or from this server again (off).', risk: 'ask', ability: 'site',
    inputSchema: { type: 'object', properties: { to: { type: 'string', enum: ['on', 'off'] } }, required: ['to'], additionalProperties: false },
  }, async (a) => {
    if (!a || (a.to !== 'on' && a.to !== 'off')) return { ok: false, message: 'to must be on or off.' };
    return say(await actions.run(rp, { bucket_media_action: a.to === 'on' ? 'switch_on' : 'switch_off' }));
  });
}

module.exports = { register };
