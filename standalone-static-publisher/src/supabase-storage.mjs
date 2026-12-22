// Supabase Storage adapter for ChatGPT Static Publisher.
//
// - Uses an independent, private bucket (default: static-publisher-sites).
// - Runs only on the server side (Cloudflare Worker). The service key is never
//   returned to the browser, never put in URLs and never included in errors.
// - Storage keys are validated strictly before they reach the Storage API.

export const DEFAULT_BUCKET = 'static-publisher-sites';
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const KEY_RE = /^(?:sites|meta)\/[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])\.(?:html|json)$/;
const REQUEST_TIMEOUT_MS = 15_000;

export class StorageError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'StorageError';
    this.status = status;
  }
}

function normalizeUrl(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) throw new StorageError('supabase_url_missing');
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new StorageError('supabase_url_invalid');
  }
  const local = parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !local) throw new StorageError('supabase_url_invalid');
  return value;
}

function validateKey(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw new StorageError('invalid_storage_key');
  }
}

function encodeKey(key) {
  return key.split('/').map(encodeURIComponent).join('/');
}

async function sha256Hex(bytes, cryptoImpl = crypto) {
  const digest = await cryptoImpl.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function createSupabaseStorage({
  env = {},
  fetchImpl = fetch,
  bucket = env.SUPABASE_BUCKET || DEFAULT_BUCKET,
  cryptoImpl = crypto,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const baseUrl = normalizeUrl(env.SUPABASE_URL);
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!serviceKey) throw new StorageError('supabase_service_key_missing');
  if (!BUCKET_RE.test(String(bucket))) throw new StorageError('supabase_bucket_invalid');

  const bucketPath = `/storage/v1/object/${encodeURIComponent(bucket)}`;

  async function request(method, path, { headers = {}, body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
          ...headers,
        },
        body,
        signal: controller.signal,
      });
    } catch {
      // Network error or timeout; never include the key or URL credentials.
      throw new StorageError('storage_unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    bucket,

    async head(key) {
      validateKey(key);
      const res = await request('HEAD', `${bucketPath}/${encodeKey(key)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new StorageError('storage_unavailable', res.status);
      const length = Number(res.headers.get('content-length'));
      const etag = res.headers.get('etag') || undefined;
      return {
        size: Number.isFinite(length) && length >= 0 ? length : undefined,
        etag,
      };
    },

    async get(key) {
      validateKey(key);
      const res = await request('GET', `${bucketPath}/${encodeKey(key)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new StorageError('storage_unavailable', res.status);
      const bytes = new Uint8Array(await res.arrayBuffer());
      let etag = res.headers.get('etag');
      if (!etag) etag = `"${(await sha256Hex(bytes, cryptoImpl)).slice(0, 32)}"`;
      return { bytes, size: bytes.byteLength, etag };
    },

    async put(key, value, { upsert = false, contentType = 'application/octet-stream' } = {}) {
      validateKey(key);
      const bytes =
        typeof value === 'string'
          ? new TextEncoder().encode(value)
          : value instanceof Uint8Array
            ? value
            : new Uint8Array(value);
      const res = await request(upsert ? 'PUT' : 'POST', `${bucketPath}/${encodeKey(key)}`, {
        headers: {
          'Content-Type': contentType,
          'x-upsert': upsert ? 'true' : 'false',
          'cache-control': 'max-age=300',
        },
        body: bytes,
      });
      if (res.ok) return { conflict: false };
      if (!upsert && (res.status === 400 || res.status === 409)) {
        const text = await res.text().catch(() => '');
        if (/already exists|duplicate|exists/i.test(text)) return { conflict: true };
      }
      throw new StorageError('storage_unavailable', res.status);
    },

    async delete(key) {
      validateKey(key);
      const res = await request('DELETE', `${bucketPath}/${encodeKey(key)}`);
      if (res.status === 404) return { deleted: false };
      if (!res.ok) throw new StorageError('storage_unavailable', res.status);
      return { deleted: true };
    },
  };
}
