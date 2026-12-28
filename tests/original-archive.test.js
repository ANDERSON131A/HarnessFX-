import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPackPlayer } from '../src/player.js';

// Optional local integration: set HFX_ORIGINAL_ARCHIVE to the user-supplied
// archive. HFX_SAMPLE_PACK can optionally name an already-extracted JSON pack.
// No archive contents are written to disk, printed, or played by this test.
test('loads a user-supplied original archive with silent playback mocks', {
  skip: !process.env.HFX_ORIGINAL_ARCHIVE && 'Set HFX_ORIGINAL_ARCHIVE to run this optional local test',
}, async () => {
  const bytes = await readFile(process.env.HFX_ORIGINAL_ARCHIVE);
  const file = {
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
  let starts = 0, releases = 0;
  const player = createPackPlayer({
    rng: () => 0,
    decode: () => new Uint8Array([0]),
    makeBlob: () => ({}),
    createUrl: () => 'blob:silent-test',
    revokeUrl: () => { releases++; },
    makeAudio: () => ({
      play() { starts++; return Promise.resolve(); },
      pause() {}, removeAttribute() {}, load() {},
    }),
  });
  try {
    const result = await player.loadStarter(file);
    assert.equal(result.status, 'loaded');
    assert.equal(result.starterLoaded, true);
    assert.deepEqual(result.inheritedCues, []);
    assert.deepEqual(result.unsupportedBuiltins, []);
    assert.equal((await player.play('start')).status, 'played');
    const loop = await player.startLoop('bgm.executing');
    assert.ok(loop);
    loop.stop();
    if (process.env.HFX_SAMPLE_PACK) {
      const text = await readFile(process.env.HFX_SAMPLE_PACK, 'utf8');
      const loaded = await player.load({ size: Buffer.byteLength(text), text: async () => text });
      assert.equal(loaded.status, 'loaded');
      assert.equal(loaded.starterLoaded, true);
      assert.equal((await player.play('search')).status, 'played');
      assert.equal((await player.play('approval')).status, 'played');
    }
    assert.ok(starts >= 2);
  } finally {
    player.dispose();
  }
  assert.equal(releases, starts);
});
