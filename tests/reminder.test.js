import test from 'node:test';
import assert from 'node:assert/strict';
import { createReminder } from '../src/reminder.js';

function fakeScheduler() {
  let now = 0, next = 0;
  const jobs = new Map(), cancelled = [];
  return {
    setTimeout(fn, delay) { const id = ++next; jobs.set(id, { fn, at: now + delay }); return id; },
    clearTimeout(id) { const job = jobs.get(id); if (job) cancelled.push(job.fn); jobs.delete(id); },
    advance(ms) {
      const end = now + ms;
      while (true) {
        const due = [...jobs].filter(([, job]) => job.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at; jobs.delete(due[0]); due[1].fn();
      }
      now = end;
    },
    get size() { return jobs.size; },
    cancelled,
  };
}

test('deduplicates IDs, supports parallel pending and one periodic timer', () => {
  const scheduler = fakeScheduler(), calls = [];
  const r = createReminder({ scheduler, interval: 100, onReminder: kind => calls.push(kind) });
  assert.equal(r.asked('a'), true);
  assert.equal(r.asked('a'), false);
  assert.equal(r.asked('b'), true);
  assert.equal(r.asked(''), false);
  assert.equal(r.pendingCount, 2);
  assert.equal(scheduler.size, 1);
  assert.deepEqual(calls, ['asked']);
  scheduler.advance(99); assert.equal(calls.length, 1);
  scheduler.advance(1); scheduler.advance(200);
  assert.deepEqual(calls, ['asked', 'reminder', 'reminder', 'reminder']);
  assert.equal(scheduler.size, 1);
  assert.equal(r.decided('a'), true);
  assert.equal(r.decided('a'), false);
  assert.equal(r.decided('unknown'), false);
  scheduler.advance(100); assert.equal(calls.length, 5);
  assert.equal(r.decided('b'), true);
  assert.equal(r.pendingCount, 0); assert.equal(scheduler.size, 0);
  scheduler.advance(500); assert.equal(calls.length, 5);
  assert.equal(r.asked('a'), true); assert.equal(calls.at(-1), 'asked');
  r.dispose(); assert.equal(scheduler.size, 0);
});

test('clear, disconnect and stop cancel timers and allow reuse; stale callbacks are harmless', () => {
  const scheduler = fakeScheduler(), calls = [];
  const r = createReminder({ scheduler, interval: 5, onReminder: kind => calls.push(kind) });
  for (const method of ['clear', 'disconnect', 'stop']) {
    r.asked('a'); r.asked('b'); r[method]();
    assert.equal(r.pendingCount, 0); assert.equal(scheduler.size, 0);
    const count = calls.length;
    scheduler.cancelled.at(-1)(); scheduler.advance(100);
    assert.equal(calls.length, count); assert.equal(scheduler.size, 0);
  }
  r.asked('new');
  scheduler.cancelled[0](); assert.equal(scheduler.size, 1);
  r.dispose(); r.dispose();
  assert.equal(r.asked('later'), false); assert.equal(r.decided('new'), false);
  scheduler.advance(100); assert.equal(scheduler.size, 0);
});

test('callback can synchronously stop or dispose without leaving a timer', () => {
  const scheduler = fakeScheduler(); let r;
  r = createReminder({ scheduler, interval: 5, onReminder: kind => { if (kind === 'reminder') r.dispose(); } });
  r.asked('a'); scheduler.advance(5);
  assert.equal(scheduler.size, 0); assert.equal(r.pendingCount, 0);
});

test('validates options', () => {
  assert.throws(() => createReminder({ interval: 0 }), RangeError);
  assert.throws(() => createReminder({ interval: Infinity }), RangeError);
  assert.throws(() => createReminder({ scheduler: {} }), TypeError);
  assert.throws(() => createReminder({ onReminder: null }), TypeError);
});

test('disabled repeat still alerts once without scheduling', () => {
  const scheduler = fakeScheduler(), calls = [];
  const r = createReminder({ scheduler, repeat: false, onReminder: kind => calls.push(kind) });
  r.asked('a'); r.asked('b'); scheduler.advance(100000);
  assert.deepEqual(calls, ['asked']);
  assert.equal(scheduler.size, 0);
  r.dispose();
});

test('identical IDs in different scopes stay independent and clear per scope', () => {
  const scheduler = fakeScheduler(), calls = [];
  const r = createReminder({ scheduler, onReminder: kind => calls.push(kind) });
  assert.equal(r.asked('a', 's1'), true);
  assert.equal(r.asked('a', 's2'), true);
  assert.equal(r.asked('a', 's1'), false);
  assert.equal(r.pendingCount, 2);
  assert.equal(scheduler.size, 1);
  assert.equal(r.decided('a', 's1'), true);
  assert.equal(r.pendingCount, 1, 'the other session still holds the same ID');
  assert.equal(scheduler.size, 1);
  assert.equal(r.asked('b', 's2'), true);
  assert.equal(r.clearScope('s2'), 2);
  assert.equal(r.pendingCount, 0);
  assert.equal(scheduler.size, 0);
  assert.equal(r.clearScope('s2'), 0);
  assert.equal(r.asked('a', 's1'), true, 'cleared scope accepts new asks');
  assert.equal(r.asked('a\0x'), false, 'null bytes cannot forge keys');
  assert.equal(r.asked('a', 's\0x'), false);
  r.dispose();
});
