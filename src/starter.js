// Opt-in import of the exact user-provided HarnessFX 0.4.0 HTML. Never execute it.
export const STARTER_HTML_SHA256 = '489734fdd9256dfa3c95b9ded47683feb49c51fea01cd1e6e2d4dcf16e73ec1c';
const MAX_INPUT = 8 * 1024 * 1024;
const MAX_TAR = 2 * 1024 * 1024;
const MAX_HTML = 1024 * 1024;
const MAX_ASSET = 512 * 1024;
const MAX_TOTAL = 1024 * 1024;
const EXPECTED = Object.freeze(['executing', 'waiting', 'scan', 'write', 'agent', 'approval', 'thinking', 'tool', 'complete', 'error', 'cancel']);
const decoder = new TextDecoder('utf-8', { fatal: true });

function octal(bytes, label) {
  const text = String.fromCharCode(...bytes).replace(/\0.*$/, '').trim();
  if (!/^[0-7]*$/.test(text)) throw new Error(`Invalid tar ${label}`);
  const n = text ? parseInt(text, 8) : 0;
  if (!Number.isSafeInteger(n)) throw new Error(`Invalid tar ${label}`);
  return n;
}
function text(bytes) {
  const end = bytes.indexOf(0);
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
}
function parseTar(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_TAR || bytes.length % 512) throw new Error('Invalid or oversized tar');
  let offset = 0, target = null, zeros = 0, count = 0;
  const names = new Set();
  while (offset < bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    offset += 512;
    if (header.every(byte => byte === 0)) { zeros++; continue; }
    if (zeros) throw new Error('Unexpected content after tar end');
    if (++count > 128) throw new Error('Too many tar entries');
    const expected = octal(header.subarray(148, 156), 'checksum');
    let actual = 0;
    for (let i = 0; i < 512; i++) actual += i >= 148 && i < 156 ? 32 : header[i];
    if (actual !== expected) throw new Error('Tar checksum mismatch');
    const name = text(header.subarray(0, 100));
    const prefix = text(header.subarray(345, 500));
    const path = prefix ? `${prefix}/${name}` : name;
    if (!path || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\\') || path.split('/').some(part => !part || part === '..' || part === '.')) throw new Error('Invalid tar path');
    if (names.has(path)) throw new Error('Duplicate tar path');
    names.add(path);
    const size = octal(header.subarray(124, 136), 'size');
    const padded = Math.ceil(size / 512) * 512;
    if (offset + padded > bytes.length) throw new Error('Truncated tar entry');
    const type = header[156];
    // Reject links and tar extensions throughout the archive: their alternate
    // path semantics must not influence our fixed-name extraction.
    if (type !== 0 && type !== 48) throw new Error('Unsupported tar entry type');
    if (path === 'package/web/index.html') {
      if (size > MAX_HTML) throw new Error('Invalid starter HTML entry');
      target = bytes.subarray(offset, offset + size);
    }
    offset += padded;
  }
  if (zeros < 2 || !target) throw new Error('Incomplete tar or missing starter HTML');
  return target;
}

async function decompress(input) {
  if (typeof DecompressionStream !== 'function') throw new Error('Gzip decompression unavailable');
  const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_TAR) throw new Error('Decompressed archive too large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}
async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 unavailable');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/** Extract data in memory only; the decompressor is injectable for tests. */
export async function importStarter(input, { decompress: unzip = decompress } = {}) {
  if (!(input instanceof Uint8Array) || input.byteLength === 0 || input.byteLength > MAX_INPUT) throw new Error('Invalid or oversized starter archive');
  const tar = await unzip(input);
  const html = parseTar(tar);
  if (await sha256(html) !== STARTER_HTML_SHA256) throw new Error('Unrecognized starter HTML');
  const source = decoder.decode(html);
  const marker = 'globalThis.HFXAssets=';
  const start = source.indexOf(marker);
  if (start < 0 || source.indexOf(marker, start + marker.length) !== -1) throw new Error('Invalid starter asset declaration');
  const end = source.indexOf(';', start + marker.length);
  if (end < 0 || end - start > MAX_HTML) throw new Error('Invalid starter asset declaration');
  const assets = JSON.parse(source.slice(start + marker.length, end));
  if (!assets || typeof assets !== 'object' || Array.isArray(assets) || Object.keys(assets).length !== EXPECTED.length || EXPECTED.some(id => !Object.hasOwn(assets, id))) throw new Error('Unexpected starter asset IDs');
  const result = Object.create(null);
  let total = 0;
  for (const id of EXPECTED) {
    const data = assets[id];
    if (typeof data !== 'string' || !data || data.length % 4 || data.length > Math.ceil(MAX_ASSET / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('Invalid starter asset');
    const size = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    total += size;
    if (size > MAX_ASSET || total > MAX_TOTAL) throw new Error('Starter assets too large');
    result[id] = data;
  }
  return result;
}
