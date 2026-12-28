import test from 'node:test';
import assert from 'node:assert/strict';
import { createMixer, BUS_NAMES } from '../src/mixer.js';

function setup() {
  let clock = 0, nextId = 0;
  const timers = new Map();
  const mixer = createMixer({
    now: () => clock,
    setTimer: (fn, ms) => { const id = ++nextId; timers.set(id, { fn, at: clock + ms }); return id; },
    clearTimer: (id) => timers.delete(id),
  });
  const advance = (ms) => {
    clock += ms;
    for (const [id, t] of [...timers]) if (t.at <= clock) { timers.delete(id); t.fn(); }
  };
  return { mixer, timers, advance, clock: () => clock };
}

test('gain is master × bus with the original default levels', () => {
  const { mixer } = setup();
  assert.equal(mixer.gainFor('shell'), 0.75 * 0.75);
  assert.equal(mixer.gainFor('bgm.thinking'), 0.75 * 0.36);
  assert.equal(mixer.gainFor('approval'), 0.75 * 0.75);
  assert.equal(mixer.gainFor('ambient'), 0.75 * 0.26);
});

test('cue routing follows alert / ambient / bgm / sfx split', () => {
  const { mixer } = setup();
  for (const cue of ['approval', 'grant', 'complete', 'error', 'cancel', 'offline']) assert.equal(mixer.busFor(cue), 'alert', cue);
  assert.equal(mixer.busFor('ambient'), 'ambience');
  for (const cue of ['bgm.thinking', 'bgm.executing', 'bgm.waiting', 'bgm.responding']) assert.equal(mixer.busFor(cue), 'bgm', cue);
  for (const cue of ['start', 'search', 'read', 'write', 'shell', 'result', 'agent', 'response']) assert.equal(mixer.busFor(cue), 'sfx', cue);
});

test('sfx ducks bgm to 0.68 for 320 ms then restores', () => {
  const { mixer, advance } = setup();
  const base = mixer.gainFor('bgm.thinking');
  mixer.duck('sfx');
  assert.equal(mixer.isDucked(), true);
  assert.ok(Math.abs(mixer.gainFor('bgm.thinking') - base * 0.68) < 1e-12);
  assert.equal(mixer.gainFor('shell'), 0.75 * 0.75, 'sfx bus itself is not ducked');
  advance(319); assert.equal(mixer.isDucked(), true);
  advance(1); assert.equal(mixer.isDucked(), false);
  assert.equal(mixer.gainFor('bgm.thinking'), base);
});

test('alert ducks bgm to 0.48 for 700 ms and overrides a shorter sfx duck', () => {
  const { mixer, advance } = setup();
  mixer.duck('sfx');
  mixer.duck('alert');
  assert.ok(Math.abs(mixer.gainFor('bgm.thinking') - 0.75 * 0.36 * 0.48) < 1e-12);
  advance(320); assert.equal(mixer.isDucked(), true, 'alert window outlasts the sfx window');
  assert.ok(Math.abs(mixer.gainFor('bgm.thinking') - 0.75 * 0.36 * 0.48) < 1e-12);
  advance(380); assert.equal(mixer.isDucked(), false);
});

test('a later duck replaces the pending restore timer instead of stacking', () => {
  const { mixer, timers } = setup();
  mixer.duck('sfx'); mixer.duck('alert'); mixer.duck('sfx');
  assert.equal(timers.size, 1);
});

test('bus levels clamp and reject unknown names', () => {
  const { mixer } = setup();
  mixer.set('bgm', 2); assert.equal(mixer.get('bgm'), 1);
  mixer.set('bgm', -1); assert.equal(mixer.get('bgm'), 0);
  mixer.set('bgm', NaN); assert.equal(mixer.get('bgm'), 1);
  for (const bus of BUS_NAMES) mixer.set(bus, 0.5);
  assert.throws(() => mixer.set('other', 0.5), RangeError);
});

test('bus changes notify once per set and unsubscribing stops them', () => {
  const { mixer } = setup();
  const changed = [];
  const off = mixer.onBusChange((bus) => changed.push(bus));
  mixer.set('sfx', 0.4); mixer.duck('sfx');
  assert.deepEqual(changed, ['sfx', 'bgm']);
  off();
  mixer.set('sfx', 0.6);
  assert.deepEqual(changed, ['sfx', 'bgm']);
});

test('dispose clears a pending restore timer', () => {
  const { mixer, timers } = setup();
  mixer.duck('alert'); assert.equal(timers.size, 1);
  mixer.dispose(); assert.equal(timers.size, 0);
});
