import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackgroundController } from '../src/background.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function track() {
  return { calls: [], stop(options) { this.calls.push(options); } };
}

test('maps phases, avoids duplicate restarts, fades, and stops on terminal state', async () => {
  const calls = [], tracks = [];
  const controller = createBackgroundController({ fadeInMs: 120, fadeOutMs: 80, start(cue, options) {
    calls.push([cue, options]); const t = track(); tracks.push(t); return t;
  } });
  for (const phase of ['thinking', 'executing', 'waiting', 'responding']) {
    assert.equal((await controller.setPhase(phase)).status, 'playing');
    assert.equal((await controller.setPhase(phase)).status, 'unchanged');
  }
  assert.deepEqual(calls.map(c => c[0]), ['bgm.thinking', 'bgm.executing', 'bgm.waiting', 'bgm.responding']);
  assert.equal(calls[0][1].fadeInMs, 120);
  assert.ok(calls[0][1].signal instanceof AbortSignal);
  assert.deepEqual(tracks[0].calls, [{ fadeOutMs: 80 }]);
  assert.equal((await controller.setPhase('completed')).status, 'stopped');
  assert.deepEqual(tracks[3].calls, [{ fadeOutMs: 80 }]);
  await controller.stop(); controller.dispose();
  assert.equal(tracks[3].calls.length, 1);
});

test('duplicate in-flight phase shares work; stale tracks are released immediately', async () => {
  const first = deferred(), second = deferred(), calls = [];
  const c = createBackgroundController({ start(cue) { calls.push(cue); return calls.length === 1 ? first.promise : second.promise; } });
  const a = c.setPhase('thinking'); await Promise.resolve();
  assert.equal(c.setPhase('thinking'), a);
  const b = c.setPhase('executing'); await Promise.resolve();
  const newTrack = track(), oldTrack = track();
  second.resolve(newTrack); assert.equal((await b).status, 'playing');
  first.resolve(oldTrack); assert.equal((await a).status, 'superseded');
  assert.deepEqual(oldTrack.calls, [{ fadeOutMs: 0 }]);
  assert.equal(newTrack.calls.length, 0);
  c.dispose(); assert.deepEqual(newTrack.calls, [{ fadeOutMs: 0 }]);
  assert.equal((await c.setPhase('waiting')).status, 'disposed');
});

test('stop or dispose during pending start releases late track', async () => {
  for (const method of ['stop', 'dispose']) {
    const d = deferred(), t = track();
    const c = createBackgroundController({ start: () => d.promise });
    const p = c.setPhase('waiting'); await Promise.resolve();
    await c[method](); d.resolve(t);
    assert.equal((await p).status, 'superseded');
    assert.deepEqual(t.calls, [{ fadeOutMs: 0 }]);
  }
});

test('phase change, stop and dispose synchronously abort pending start', async () => {
  for (const action of ['change', 'stop', 'dispose']) {
    let signal, released = 0;
    const c = createBackgroundController({ start(cue, options) {
      if (cue !== 'bgm.thinking') return track();
      signal = options.signal;
      return new Promise(resolve => signal.addEventListener('abort', () => { released++; resolve(null); }, { once: true }));
    } });
    const first = c.setPhase('thinking'); await Promise.resolve();
    assert.equal(signal.aborted, false);
    const next = action === 'change' ? c.setPhase('waiting') : c[action]();
    assert.equal(signal.aborted, true);
    assert.equal(released, 1);
    assert.equal((await first).status, 'superseded');
    await next; c.dispose();
    assert.equal(released, 1);
  }
});

test('failed starts permit retry; asynchronous stop failures are reported', async () => {
  const errors = [], error = new Error('start'), stopError = new Error('stop');
  let count = 0;
  const c = createBackgroundController({ onError: e => errors.push(e), start() {
    if (!count++) throw error;
    return { stop() { return Promise.reject(stopError); } };
  } });
  assert.equal((await c.setPhase('thinking')).status, 'error');
  assert.equal((await c.setPhase('thinking')).status, 'playing');
  await c.stop(); await Promise.resolve();
  assert.deepEqual(errors, [error, stopError]);
});

test('rapid change before adapter invocation never starts obsolete cue', async () => {
  const calls = [], c = createBackgroundController({ start(cue) { calls.push(cue); return track(); } });
  const a = c.setPhase('thinking'), b = c.setPhase('waiting');
  assert.equal((await a).status, 'superseded');
  assert.equal((await b).status, 'playing');
  assert.deepEqual(calls, ['bgm.waiting']);
  c.dispose();
});

test('missing background cue is an unavailable state rather than an error', async () => {
  const errors = [];
  let calls = 0;
  const c = createBackgroundController({ start: () => { calls++; return null; }, onError: e => errors.push(e) });
  assert.equal((await c.setPhase('thinking')).status, 'unavailable');
  assert.equal((await c.setPhase('thinking')).status, 'unchanged');
  assert.equal(calls, 1);
  await c.stop();
  assert.equal((await c.setPhase('thinking')).status, 'unavailable');
  assert.equal(calls, 2);
  assert.deepEqual(errors, []);
  c.dispose();
});
