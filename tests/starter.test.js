import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, gunzipSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { importStarter, STARTER_HTML_SHA256 } from '../src/starter.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const encoder = new TextEncoder();
function tar(entries) {
  const chunks = [];
  for (const [name, content] of entries) {
    const data = encoder.encode(content), h = new Uint8Array(512);
    const set = (offset, text) => h.set(encoder.encode(text), offset);
    const oct = (n, width) => n.toString(8).padStart(width - 1, '0') + '\0';
    set(0, name); set(100, oct(0o644, 8)); set(108, oct(0, 8)); set(116, oct(0, 8));
    set(124, oct(data.length, 12)); set(136, oct(0, 12)); h.fill(32, 148, 156); h[156] = 48;
    const sum = h.reduce((a, b) => a + b, 0); set(148, oct(sum, 8));
    chunks.push(h, data, new Uint8Array((512 - data.length % 512) % 512));
  }
  chunks.push(new Uint8Array(1024));
  const size = chunks.reduce((n, x) => n + x.length, 0), out = new Uint8Array(size);
  let pos = 0; for (const part of chunks) { out.set(part, pos); pos += part.length; }
  return out;
}
const zip = entries => new Uint8Array(gzipSync(tar(entries)));

test('rejects invalid input and a modified starter HTML before parsing', async () => {
  await assert.rejects(importStarter(new Uint8Array()), /archive/);
  await assert.rejects(importStarter(new Uint8Array(8 * 1024 * 1024 + 1)), /archive/);
  const input = zip([['package/web/index.html', 'globalThis.HFXAssets={};']]);
  await assert.rejects(importStarter(input), /Unrecognized starter HTML/);
  assert.match(STARTER_HTML_SHA256, /^[a-f0-9]{64}$/);
});

test('rejects malformed and duplicate tar entries before inspecting assets', async () => {
  const path = 'package/web/index.html';
  const duplicate = zip([[path, 'one'], [path, 'two']]);
  await assert.rejects(importStarter(duplicate), /Duplicate/);
  await assert.rejects(importStarter(zip([['../index.html', 'bad']])), /path/);
  await assert.rejects(importStarter(zip([['C:/Windows/test', 'bad']])), /path/);
  await assert.rejects(importStarter(zip([['package//index.html', 'bad']])), /path/);
  const broken = tar([[path, 'x']]); broken[20] ^= 1;
  await assert.rejects(importStarter(new Uint8Array([1]), { decompress: async () => broken }), /checksum/);
  await assert.rejects(importStarter(new Uint8Array([1]), { decompress: async () => new Uint8Array(2 * 1024 * 1024 + 512) }), /oversized/);
  const truncated = tar([[path, 'x']]).subarray(0, 512);
  await assert.rejects(importStarter(new Uint8Array([1]), { decompress: async () => truncated }), /Truncated/);
});

test('rejects non-regular archive entries even when they are not the target', async () => {
  for (const type of [50, 53, 120]) {
    const bytes = tar([['not-the-target', '']]);
    bytes[156] = type; bytes.fill(32, 148, 156);
    const sum = bytes.subarray(0, 512).reduce((a, b) => a + b, 0);
    bytes.set(encoder.encode(sum.toString(8).padStart(7, '0') + '\0'), 148);
    await assert.rejects(importStarter(new Uint8Array([1]), { decompress: async () => bytes }), /entry type/);
  }
});

test('accepts injected bounded gzip decompressor but still verifies HTML digest', async () => {
  const input = zip([['package/web/index.html', 'untrusted']]);
  await assert.rejects(importStarter(input, { decompress: async data => new Uint8Array(gunzipSync(data)) }), /Unrecognized/);
});

test('rejects truncated gzip and corrupted checksum', async () => {
  const bytes = zip([['package/web/index.html', 'not-trusted']]);
  await assert.rejects(importStarter(bytes.subarray(0, bytes.length - 4)));
  const corrupted = bytes.slice(); corrupted[corrupted.length - 8] ^= 1;
  await assert.rejects(importStarter(corrupted));
});
