// Settings: one config option + the secret key in its own option (never sent to the browser).
const OPT = 'bucket_media_config';
// Option name (the value is typed by the owner on the settings screen).
const KEY_OPTION = 'bucket_media_secret_key';
const STATE = 'bucket_media_state';

const PROVIDERS = {
  r2: { label: 'Cloudflare R2', regionHelp: 'Not needed for R2.' },
  s3: { label: 'Amazon S3', regionHelp: 'For example eu-west-1.' },
  b2: { label: 'Backblaze B2', regionHelp: 'For example us-west-004.' },
  wasabi: { label: 'Wasabi', regionHelp: 'For example eu-central-1.' },
  do: { label: 'DigitalOcean Spaces', regionHelp: 'For example nyc3.' },
};

const EMPTY = { provider: 'r2', account: '', region: '', bucket: '', accessKey: '', prefix: '', publicUrl: '' };

async function getConfig(rp) {
  return Object.assign({}, EMPTY, readObj(await rp.getOption(OPT)));
}

// Objects are stored as JSON text: the core may hand option values back as strings.
function readObj(v) {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
const putConfig = (rp, c) => rp.updateOption(OPT, JSON.stringify(c));

async function getSecret(rp) {
  const s = await rp.getOption(KEY_OPTION);
  return typeof s === 'string' ? s : '';
}

function isComplete(c, hasSecret) {
  if (!PROVIDERS[c.provider] || !c.bucket || !c.accessKey || !c.publicUrl || !hasSecret) return false;
  if (c.provider === 'r2') return !!c.account;
  return !!c.region;
}

// Checks typed values; returns {config, errors}. Unknown keys are dropped.
function validate(input) {
  const s = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const c = {
    provider: s(input.provider, 10),
    account: s(input.account, 64).toLowerCase(),
    region: s(input.region, 40).toLowerCase(),
    bucket: s(input.bucket, 63).toLowerCase(),
    accessKey: s(input.accessKey, 128),
    prefix: s(input.prefix, 100).replace(/^\/+|\/+$/g, ''),
    publicUrl: s(input.publicUrl, 200).replace(/\/+$/, ''),
  };
  const errors = [];
  if (!PROVIDERS[c.provider]) errors.push('Choose a storage service.');
  if (c.provider === 'r2') {
    c.region = '';
    if (c.account && !/^[a-f0-9]{32}$/.test(c.account)) errors.push('The Cloudflare account ID is 32 letters and digits (a-f, 0-9).');
  } else {
    c.account = '';
    if (c.region && !/^[a-z0-9-]{2,30}$/.test(c.region)) errors.push('The region may only contain letters, digits and dashes.');
  }
  if (c.bucket && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(c.bucket)) errors.push('The bucket name has 3 to 63 lowercase letters, digits, dots or dashes.');
  if (c.accessKey && !/^[A-Za-z0-9+/=._-]{8,128}$/.test(c.accessKey)) errors.push('The access key ID has unexpected characters.');
  if (c.prefix && !/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(c.prefix)) errors.push('The folder may only contain letters, digits, dots, dashes and slashes.');
  if (c.prefix.split('/').some((p) => p === '..' || p === '.')) errors.push('The folder may not contain . or .. parts.');
  if (c.publicUrl && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[A-Za-z0-9._~\/-]*)?$/i.test(c.publicUrl)) errors.push('The public media address must start with https:// and have no query or spaces.');
  return { config: c, errors };
}

// A path inside the uploads folder, as the core lists it ('2026/12/photo.jpg').
function safeFile(f) {
  if (typeof f !== 'string' || !f || f.length > 191) return false;
  if (f[0] === '/' || f.includes('\\') || /[\u0000-\u001f\u007f]/.test(f)) return false;
  return !f.split('/').some((p) => p === '' || p === '.' || p === '..');
}

function objectKey(c, file) {
  return (c.prefix ? c.prefix + '/' : '') + file;
}

// Address of the uploads root on the public side, for rp_media_url_base.
function publicBase(c) {
  return c.publicUrl + (c.prefix ? '/' + c.prefix : '');
}

async function getState(rp) {
  return Object.assign({ import: 'none', page: 0, test: null }, readObj(await rp.getOption(STATE)));
}

// Live = the core's media address is set. Kept out of STATE so jobs writing STATE can't undo a switch.
const BASE = 'rp_media_url_base';
async function liveBase(rp) {
  const b = await rp.getOption(BASE);
  return typeof b === 'string' ? b : '';
}

async function setState(rp, patch) {
  const s = Object.assign(await getState(rp), patch);
  await rp.updateOption(STATE, JSON.stringify(s));
  return s;
}

module.exports = { putConfig, BASE, liveBase, OPT, KEY_OPTION, STATE, PROVIDERS, getConfig, getSecret, isComplete, validate, safeFile, objectKey, publicBase, getState, setState };
