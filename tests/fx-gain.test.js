import assert from 'node:assert/strict';
import { createPackPlayer } from '../src/player.js';
import { BUILTINS } from '../src/pack.js';

const voices = [];
const player = createPackPlayer({ now: () => 0, makeAudio() {
  const audio = { play() {}, pause() {}, removeAttribute() {}, load() {} };
  voices.push(audio);
  return audio;
} });
try {
  player.loadVerifiedStarter(Object.fromEntries(BUILTINS.map(key => [key, 'AAAA'])));
  player.setVolume(1);
  player.setBus('sfx', 1);
  assert.equal((await player.play('read', 0)).status, 'muted');
  assert.equal(voices.length, 0);
  assert.equal((await player.play('read', 0.5)).status, 'played');
  assert.equal((await player.play('read')).status, 'cooldown');
  assert.equal((await player.play('write')).status, 'played');
  const preview = await player.playPreview('read', 0.25);
  assert.equal(preview.status, 'played');
  const check = factor => assert.deepEqual(voices.map(v => v.volume), [0.5, 1, 0.25].map(level => 0.45 * factor * level));
  check(1);
  player.setVolume(0.5); check(0.5);
  player.setBus('sfx', 0.5); check(0.25);
  player.setProfile('minimal'); check(0.25 * 0.6);
  preview.stop();
  assert.equal((await player.playPreview('read', { signal: AbortSignal.abort() })).status, 'aborted');
  assert.equal((await player.play('read')).status, 'cooldown');
  console.log('PASS: independent gains, legacy calls, cooldown, preview, master, bus, profile');
} finally { player.dispose(); }
