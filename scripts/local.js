import { readFile, stat, rename, open, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importStarter } from '../src/starter.js';
import { isProfile } from '../src/profiles.js';
import { BUS_NAMES } from '../src/mixer.js';
import { BUILTINS } from '../src/pack.js';

// Original, deterministic PCM effects. Build once, never synthesize per event.
function builtInSounds() {
  const hz = [120, 160, 100, 530, 880, 245, 320, 720, 465, 660, 985];
  return Object.fromEntries(BUILTINS.map((id, i) => {
    const loop = i < 3, rate = 12000, count = loop ? rate : 2160;
    const wav = Buffer.alloc(44 + count * 2);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(count * 2, 40);
    for (let n = 0; n < count; n++) {
      const t = n / rate, phase = 2 * Math.PI * hz[i] * t;
      const envelope = loop ? 0.035 * Math.sin(Math.PI * t) ** 2
        : 0.44 * Math.min(1,t * 250) * (1 - n / count) ** 4;
      const sample = Math.sin(phase) + 0.25 * Math.sin(phase * (loop ? 2 : 2.03));
      wav.writeInt16LE(Math.round(32767 * envelope * sample), 44 + n * 2);
    }
    return [id, wav.toString('base64')];
  }));
}

export const localPath = fileURLToPath(new URL('../.hfx-local.json', import.meta.url));
export async function readLocal() {
  try { return JSON.parse(await readFile(localPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return {}; }
}
export async function atomicWrite(path, data) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  // Only clean up a file we created, including when the write itself fails.
  const file = await open(tmp, 'wx', 0o600);
  try {
    try { await file.writeFile(data); }
    finally { await file.close(); }
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(e => { if (e.code !== 'ENOENT') throw e; });
    throw error;
  }
}

// Never put an arbitrary file, a filesystem path, or archive scripts into the client.
export async function deployment({ archive, defaults = {}, versions = {}, thinking }) {
  const prefs = { enabled: true, ...Object.fromEntries(BUS_NAMES.map(bus => [bus, 1])) }, keys = {};
  for (const [name, value] of Object.entries(defaults)) {
    const valid = BUS_NAMES.includes(name) ? Number.isFinite(value) && value >= 0 && value <= 1
      : name === 'profile' ? isProfile(value) : ['enabled', 'muted'].includes(name) && typeof value === 'boolean';
    if (!valid || !/^[a-f0-9-]{36}$/.test(versions[name])) throw Error(`Invalid preference: ${name}`);
    prefs[name] = value; keys[name] = versions[name];
  }
  const local = { prefs, keys };
  if (thinking) {
    if (!isAbsolute(thinking) || !/\.mp3$/i.test(thinking)) throw Error('Expected local MP3');
    const info = await stat(thinking);
    if (!info.isFile() || info.size < 4 || info.size > 8 * 1024 * 1024) throw Error('Invalid thinking audio size');
    const bytes = await readFile(thinking);
    if (bytes.toString('ascii', 0, 3) !== 'ID3' && (bytes.readUInt16BE() & 0xffe0) !== 0xffe0) throw Error('Invalid MP3 header');
    local.thinking = bytes.toString('base64');
  }
  if (!archive) return { ...local, builtIn: true, assets: builtInSounds() };
  if (!isAbsolute(archive)) throw Error('Expected absolute archive path');
  const info = await stat(archive);
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error('Invalid starter archive');
  return { ...local, assets: await importStarter(await readFile(archive)) };
}
