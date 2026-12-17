// S3 API calls signed with AWS Signature Version 4 (works for R2, S3, B2, Wasabi, Spaces).
const { objectKey } = require('./settings.js');

const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// Host and path-style flag per provider; hosts must match plugin.json "network".
function endpoint(c) {
  switch (c.provider) {
    case 'r2': return { host: c.account + '.r2.cloudflarestorage.com', region: 'auto', pathStyle: true };
    case 's3': {
      // Dotted bucket names break TLS on virtual hosts, so they use path style.
      const virtual = !c.bucket.includes('.');
      return { host: (virtual ? c.bucket + '.' : '') + 's3.' + c.region + '.amazonaws.com', region: c.region, pathStyle: !virtual };
    }
    case 'b2': return { host: 's3.' + c.region + '.backblazeb2.com', region: c.region, pathStyle: true };
    case 'wasabi': return { host: 's3.' + c.region + '.wasabisys.com', region: c.region, pathStyle: true };
    case 'do': return { host: c.region + '.digitaloceanspaces.com', region: c.region, pathStyle: true };
    default: throw new Error('Unknown storage service.');
  }
}

function objectPath(c, ep, file) {
  const key = objectKey(c, file).split('/').map(enc).join('/');
  return '/' + (ep.pathStyle ? c.bucket + '/' : '') + key;
}

// One signed request. o: {text} a small text body, {upload} a file from the uploads folder, {contentType}.
async function send(rp, c, secret, method, file, o = {}) {
  const ep = endpoint(c);
  const path = objectPath(c, ep, file);
  const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const payload = o.upload ? await rp.hash('sha256', null, { upload: o.upload }) : await rp.hash('sha256', o.text || '');
  const signed = 'host;x-amz-content-sha256;x-amz-date';
  const canonical = [method, path, '', 'host:' + ep.host, 'x-amz-content-sha256:' + payload, 'x-amz-date:' + amzDate, '', signed, payload].join('\n');
  const scope = day + '/' + ep.region + '/s3/aws4_request';
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await rp.hash('sha256', canonical)].join('\n');
  let k = await rp.hmac('sha256', 'AWS4' + secret, day);
  for (const part of [ep.region, 's3', 'aws4_request']) k = await rp.hmac('sha256', k, part, { keyEncoding: 'hex' });
  const signature = await rp.hmac('sha256', k, toSign, { keyEncoding: 'hex' });
  const headers = {
    Authorization: 'AWS4-HMAC-SHA256 Credential=' + c.accessKey + '/' + scope + ', SignedHeaders=' + signed + ', Signature=' + signature,
    'x-amz-content-sha256': payload,
    'x-amz-date': amzDate,
  };
  const opts = { headers, timeout: o.upload ? 600 : 15 }; // large files: the offload guide uses 600 s
  if (method === 'PUT') {
    headers['Content-Type'] = o.contentType || 'application/octet-stream';
    headers['Cache-Control'] = 'public, max-age=31536000';
    if (o.upload) opts.bodyUpload = o.upload; else opts.body = o.text || '';
  }
  const r = await rp.http(method, 'https://' + ep.host + path, opts);
  return r || { status: 0, body: '' };
}

const ok = (r) => r.status >= 200 && r.status < 300;

// Plain words from an S3 error answer (its XML Code), never the request or keys.
function why(r) {
  if (!r || !r.status) return (r && r.error) || 'The storage service did not answer.';
  const code = /<Code>([^<]{1,80})<\/Code>/.exec(String(r.body || ''));
  const known = {
    AccessDenied: 'Access denied: check the keys have read and write access to this bucket.',
    InvalidAccessKeyId: 'The access key ID is not recognised.',
    SignatureDoesNotMatch: 'The secret access key does not match the access key ID.',
    NoSuchBucket: 'No bucket with this name at this service and region.',
  };
  if (code && known[code[1]]) return known[code[1]];
  return 'The storage service answered ' + r.status + (code ? ' (' + code[1] + ')' : '') + '.';
}

// Problems with the bucket as a whole (keys, bucket, network), not with one file.
function isConnection(r) {
  if (!r || !r.status || r.status === 401 || r.status === 403) return true;
  return /<Code>(AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|NoSuchBucket)<\/Code>/.test(String(r.body || ''));
}

module.exports = { send, ok, why, isConnection, endpoint };
