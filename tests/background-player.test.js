import test from 'node:test';
import assert from 'node:assert/strict';
import { createPackPlayer } from '../src/player.js';
import { createBackgroundController } from '../src/background.js';

const cues = ['bgm.thinking', 'bgm.executing', 'bgm.waiting', 'bgm.responding', 'start', 'read'];
const pack = () => ({ format: 'harnessfx.soundpack', formatVersion: 1, basePack: 'harnessfx.starter@1',
  assets: { a_x: { data: 'YWJj' } }, rules: Object.fromEntries(cues.map(cue => [cue, { mode: 'custom', selection: 'first', cooldownMs: 0, variants: [{ asset: 'a_x', gain: .5 }] }])) });
const file = p => { const text = JSON.stringify(p); return { size: Buffer.byteLength(text), text: async () => text }; };
function setup(play = () => Promise.resolve()) {
  const audios = [], revoked = [], errors = [];
  let clock = 0, pendingRestore = null;
  const player = createPackPlayer({ now: () => clock,
    setTimer: (fn, ms) => { pendingRestore = { fn, at: clock + ms }; return 1; }, clearTimer: () => { pendingRestore = null; },
    decode: () => [], makeBlob: () => ({}), createUrl: () => `blob:${audios.length}`, revokeUrl: url => revoked.push(url), onError: e => errors.push(e), makeAudio: () => {
    const audio = { play, pauseCount: 0, pause() { this.pauseCount++; }, removeAttribute() {}, load() {} }; audios.push(audio); return audio;
  } });
  const settleDuck = () => { if (pendingRestore) { clock = pendingRestore.at; const fn = pendingRestore.fn; pendingRestore = null; fn(); } };
  return { player, audios, revoked, errors, settleDuck };
}

test('loop returns an idempotent track and releases immediately even with fade request', async () => {
  const { player, audios, revoked } = setup(); await player.load(file(pack()));
  const t = await player.startLoop('bgm.thinking');
  // bgm bus: master .75 × bgm .36 × variant gain .5.
  assert.equal(audios[0].loop, true); assert.equal(audios[0].volume, .75 * .36 * .5);
  t.stop({ fadeOutMs: 500 }); t.stop();
  assert.equal(audios[0].pauseCount, 1); assert.deepEqual(revoked, ['blob:0']);
  player.dispose();
});

test('master volume updates pending loops and effects and applies to subsequent loops', async () => {
  const finishes = []; const { player, audios, settleDuck } = setup(() => new Promise(resolve => finishes.push(resolve)));
  const p = pack(); p.rules['bgm.thinking'].variants[0].gain = .8;
  await player.load(file(p));
  const loop = player.startLoop('bgm.thinking');
  const effect = player.play('start');
  player.setVolume(.25);
  settleDuck(); // the sfx cue ducked bgm to 0.68; restore before asserting bus math
  assert.equal(audios[0].volume, .25 * .36 * .8); assert.equal(audios[1].volume, .25 * .75 * .5);
  finishes.splice(0).forEach(resolve => resolve());
  const track = await loop; await effect;
  const next = player.startLoop('bgm.executing');
  assert.equal(audios[2].volume, .25 * .36 * .5); finishes.splice(0).forEach(resolve => resolve()); await next;
  track.stop(); player.setVolume(.5);
  assert.equal(audios[0].volume, .25 * .36 * .8); assert.equal(audios[1].volume, .5 * .75 * .5); assert.equal(audios[2].volume, .5 * .36 * .5);
  player.dispose();
});

test('bus levels are retained for background and effects across master volume changes', async () => {
  const { player, audios, settleDuck } = setup(); await player.load(file(pack()));
  player.setVolume(.8);
  player.setBus('bgm', .36); player.setBus('sfx', .25);
  await player.startLoop('bgm.thinking');
  await player.play('start');
  settleDuck();
  assert.equal(audios[0].volume, .8 * .36 * .5);
  assert.equal(audios[1].volume, .8 * .25 * .5);
  player.setVolume(.4);
  settleDuck();
  assert.equal(audios[0].volume, .4 * .36 * .5);
  assert.equal(audios[1].volume, .4 * .25 * .5);
  await player.startLoop('bgm.executing');
  settleDuck();
  assert.equal(audios[2].volume, .4 * .36 * .5);
  player.dispose();
});

test('bus levels are bounded for current and future volume updates', async () => {
  const { player, audios } = setup(); await player.load(file(pack()));
  // Each level is applied *after* the previous loop started, so it governs
  // the next loop and re-levels the ones still playing.
  player.setBus('bgm', -1); await player.startLoop('bgm.thinking');
  assert.equal(audios[0].volume, 0, 'clamped below to silence');
  player.setBus('bgm', 5); await player.startLoop('bgm.executing');
  player.setBus('bgm', NaN); await player.startLoop('bgm.waiting');
  assert.deepEqual(audios.map(audio => audio.volume), [.75 * .5, .75 * .5, .75 * .5], 'clamped above / non-finite both resolve to 1');
  player.dispose();
});

test('unsupported, muted, empty and missing cues return null without errors', async () => {
  const { player, audios, errors } = setup(); const p = pack();
  p.rules['bgm.thinking'] = { mode: 'mute' };
  p.rules['bgm.executing'] = { mode: 'custom', variants: [] };
  p.rules['bgm.waiting'] = { mode: 'custom', variants: [{ asset: 'waiting' }] };
  delete p.rules['bgm.responding'];
  await player.load(file(p));
  for (const cue of [...cues.slice(0, 4), 'invalid']) assert.equal(await player.startLoop(cue), null);
  assert.equal(audios.length, 0); assert.deepEqual(errors, []);
});

test('shared voice limit covers loops and effects and releases slots', async () => {
  const { player, revoked } = setup(); await player.load(file(pack()));
  const tracks = [];
  for (const cue of cues.slice(0, 4)) tracks.push(await player.startLoop(cue));
  assert.equal((await player.play('start')).status, 'played');
  assert.equal(await player.startLoop('read'), null);
  tracks[0].stop(); assert.ok(await player.startLoop('read'));
  player.dispose(); assert.equal(revoked.length, 6);
});

test('pending loop is cancelled and released on pack replacement or disposal', async () => {
  for (const action of ['replace', 'dispose']) {
    let finish; const { player, revoked } = setup(() => new Promise(resolve => { finish = resolve; }));
    await player.load(file(pack())); const pending = player.startLoop('bgm.thinking');
    if (action === 'replace') await player.load(file(pack())); else player.dispose();
    finish(); assert.equal(await pending, null); assert.deepEqual(revoked, ['blob:0']);
    player.dispose();
  }
});

test('aborting pending loop promptly releases its URL and voice slot', async () => {
  const { player, audios, revoked } = setup(() => new Promise(() => {}));
  await player.load(file(pack())); const controller = new AbortController();
  const pending = player.startLoop('bgm.thinking', { signal: controller.signal });
  assert.equal(audios.length, 1); controller.abort();
  assert.equal(await pending, null); assert.deepEqual(revoked, ['blob:0']);
  assert.equal(audios[0].pauseCount, 1);
  const tracks = cues.slice(0, 5).map(cue => player.startLoop(cue));
  assert.equal(audios.length, 6); player.dispose();
  // The pending starts above intentionally never settle; disposal releases their resources.
  assert.equal(revoked.length, 6);
});

test('an already aborted loop never creates audio', async () => {
  const { player, audios } = setup(); await player.load(file(pack()));
  const controller = new AbortController(); controller.abort();
  assert.equal(await player.startLoop('bgm.thinking', { signal: controller.signal }), null);
  assert.equal(audios.length, 0); player.dispose();
});

test('play rejection and media error release resources', async () => {
  const a = setup(() => Promise.reject(new Error('blocked'))); await a.player.load(file(pack()));
  assert.equal(await a.player.startLoop('bgm.thinking'), null); assert.deepEqual(a.revoked, ['blob:0']);
  assert.equal(a.errors.length, 1); assert.equal(a.errors[0].message, 'blocked');
  const b = setup(); await b.player.load(file(pack())); const t = await b.player.startLoop('bgm.thinking');
  b.audios[0].onerror(); assert.equal(b.errors.length, 1); t.stop(); assert.deepEqual(b.revoked, ['blob:0']);
});

test('media error followed by play rejection notifies only once', async () => {
  let reject;
  const h = setup(() => new Promise((_, fail) => { reject = fail; }));
  await h.player.load(file(pack()));
  const pending = h.player.startLoop('bgm.thinking');
  h.audios[0].onerror(); reject(new Error('media failure'));
  assert.equal(await pending, null); assert.equal(h.errors.length, 1);
  assert.deepEqual(h.revoked, ['blob:0']);
});

test('a background cue can restart before its cooldown or pending predecessor settles', async () => {
  let finishes = [];
  const h = setup(() => new Promise(resolve => finishes.push(resolve)));
  const p = pack(); p.rules['bgm.thinking'].cooldownMs = 10000;
  await h.player.load(file(p));
  const first = h.player.startLoop('bgm.thinking');
  const second = h.player.startLoop('bgm.thinking');
  assert.equal(h.audios.length, 2);
  finishes.forEach(resolve => resolve());
  const [a, b] = await Promise.all([first, second]);
  a.stop(); b.stop();
  const third = h.player.startLoop('bgm.thinking');
  finishes.at(-1)(); assert.ok(await third);
  h.player.dispose();
});

test('preempted background waits for an actual free slot and then resumes once', async () => {
  const h = setup(); const p = pack();
  for (const cue of ['approval', 'grant', 'complete', 'error', 'cancel']) p.rules[cue] = { mode: 'custom', selection: 'first', cooldownMs: 0, variants: [{ asset: 'a_x' }] };
  await h.player.load(file(p));
  const bg = createBackgroundController({ start: (cue, { signal }) => h.player.startLoop(cue, { signal }) });
  await bg.setPhase('thinking');
  for (const cue of ['approval', 'grant', 'complete', 'error']) await h.player.play(cue);
  await h.player.play('cancel'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.audios.length, 6); // five voices still full; no busy retry
  assert.equal(h.audios[0].pauseCount, 1);
  h.audios[1].onended(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.audios.length, 7);
  assert.equal(h.audios[6].loop, true);
  bg.dispose(); h.player.dispose();
});

test('stopping background cancels recovery and ordinary stop never restarts it', async () => {
  const h = setup(); const p = pack();
  for (const cue of ['approval', 'grant', 'complete', 'error', 'cancel']) p.rules[cue] = { mode: 'custom', selection: 'first', cooldownMs: 0, variants: [{ asset: 'a_x' }] };
  await h.player.load(file(p));
  const bg = createBackgroundController({ start: (cue, { signal }) => h.player.startLoop(cue, { signal }) });
  await bg.setPhase('thinking'); await bg.stop();
  await new Promise(resolve => setImmediate(resolve)); assert.equal(h.audios.length, 1);
  await bg.setPhase('thinking');
  for (const cue of ['approval', 'grant', 'complete', 'error', 'cancel']) await h.player.play(cue);
  await bg.stop();
  h.audios[2].onended(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.audios.length, 7);
  bg.dispose(); h.player.dispose();
});
