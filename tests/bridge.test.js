import test from 'node:test';
import assert from 'node:assert/strict';
import { Bridge } from '../src/bridge.js';

const event = (type, data, seq) => ({ type, data, ...(seq === undefined ? {} : { seq }) });

test('current session event shape, parallel approvals and privacy', () => {
  const sent = []; const b = new Bridge(value => sent.push(value));
  b.created('PRIVATE_SESSION');
  b.event('PRIVATE_SESSION', event('turn/start', { turn: 1 }, 0));
  b.event('PRIVATE_SESSION', event('tool/call', { turn: 1, callId: 'SECRET_ID', name: 'read', arguments: 'SECRET_ARGUMENT' }, 1));
  b.event('PRIVATE_SESSION', event('approval/asked', { id: 'a', reason: 'SECRET_REASON' }, 2));
  b.event('PRIVATE_SESSION', event('approval/asked', { id: 'b' }, 3));
  assert.equal(b.snapshot().pending, 2);
  assert.equal(b.snapshot().sessions[0].phase, 'waiting');
  b.event('PRIVATE_SESSION', event('approval/decided', { id: 'a', outcome: 'allowed-once' }, 4));
  b.event('PRIVATE_SESSION', event('approval/decided', { id: 'b', outcome: 'rejected' }, 5));
  assert.equal(b.snapshot().sessions[0].phase, 'executing');
  b.event('PRIVATE_SESSION', event('tool/result', { turn: 1, message: { toolCallId: 'SECRET_ID', content: 'SECRET_RESULT' } }, 6));
  b.stream('PRIVATE_SESSION', { type: 'start', attemptId: 'SECRET_ATTEMPT', turn: 1 });
  b.stream('PRIVATE_SESSION', { type: 'chunk', attemptId: 'SECRET_ATTEMPT', chunk: { type: 'text-delta', text: 'SECRET_TEXT' } });
  assert.equal(b.snapshot().sessions[0].phase, 'responding');
  b.event('PRIVATE_SESSION', event('turn/end', { turn: 1, reason: { kind: 'completed' } }, 7));
  b.status('PRIVATE_SESSION', 'idle');
  assert.equal(b.snapshot().sessions[0].phase, 'completed');
  assert.doesNotMatch(JSON.stringify(sent), /SECRET|PRIVATE_SESSION/);
});

test('rejects duplicates, stale turns, orphan events and stale attempts', () => {
  const b = new Bridge();
  b.event('a', event('turn/start', { turn: 1 }, 1));
  b.event('a', event('turn/end', { turn: 1, reason: { kind: 'completed' } }, 2));
  b.event('a', event('turn/start', { turn: 2 }, 3));
  b.event('a', event('tool/call', { turn: 2, callId: 'same', name: 'write' }, 4));
  const seq = b.snapshot().seq;
  b.event('a', event('tool/result', { turn: 1, message: { toolCallId: 'same' } }, 5));
  b.event('a', event('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 6));
  b.event('a', event('tool/call', { turn: 2, callId: 'same' }, 7));
  b.event('a', event('approval/decided', { id: 'orphan' }, 8));
  b.event('a', event('turn/end', { turn: 2, reason: { kind: 'completed' } }, 3));
  assert.equal(b.snapshot().seq, seq);
  assert.equal(b.snapshot().sessions[0].tools, 1);
  b.event('a', event('tool/result', { turn: 2, message: { toolCallId: 'same' } }, 9));
  b.stream('a', { type: 'start', attemptId: 'new', turn: 2 });
  b.stream('a', { type: 'chunk', attemptId: 'old', chunk: { type: 'text-delta' } });
  assert.equal(b.snapshot().sessions[0].phase, 'thinking');
  b.stream('a', { type: 'chunk', attemptId: 'new', chunk: { type: 'text-delta' } });
  assert.equal(b.snapshot().sessions[0].phase, 'responding');
});

test('subagents survive turn boundaries; compaction and pause are independent', () => {
  const b = new Bridge();
  b.subagent({ parentSessionId: 'parent', runId: 'child' });
  b.event('parent', event('turn/start', { turn: 1 }));
  b.event('parent', event('turn/end', { turn: 1, reason: { kind: 'aborted' } }));
  assert.equal(b.snapshot().sessions[0].agents, 1);
  b.event('parent', event('compaction/start', { compactionId: 'compact' }));
  b.paused('parent', 'pause'); b.paused('parent', 'pause');
  assert.equal(b.snapshot().sessions[0].phase, 'waiting');
  assert.equal(b.snapshot().pending, 0);
  b.event('parent', event('compaction/end', { compactionId: 'compact' }));
  assert.equal(b.snapshot().sessions[0].phase, 'waiting');
  b.resumed('parent', 'pause');
  assert.equal(b.snapshot().sessions[0].phase, 'executing');
  b.subagent({ parentSessionId: 'parent', runId: 'child' }, true);
  assert.equal(b.snapshot().sessions[0].phase, 'cancelled');
  b.disposed('parent'); assert.equal(b.snapshot().sessions.length, 0);
});

test('multiple sessions, malformed identifiers, idle cleanup and terminal errors', () => {
  const b = new Bridge(); b.status('a', 'running'); b.status('b', 'running');
  b.event('a', event('approval/asked', {}));
  b.event('a', event('approval/asked', { id: 'p' }));
  b.event('b', event('approval/asked', { id: 'p' }));
  assert.equal(b.snapshot().pending, 2);
  b.status('a', 'idle'); assert.equal(b.snapshot().pending, 1);
  b.event('b', event('turn/start', { turn: 3 }));
  b.event('b', event('turn/end', { turn: 3, reason: { kind: 'error' } }));
  assert.equal(b.snapshot().pending, 0);
  assert.equal(b.snapshot().sessions[1].phase, 'failed');
});

test('retains pauses across turn boundaries and rejects orphan stream chunks', () => {
  const b = new Bridge();
  b.paused('a', 'p');
  b.event('a', event('turn/start', { turn: 1 }));
  assert.equal(b.snapshot().sessions[0].phase, 'waiting');
  b.resumed('a', 'p');
  b.stream('a', { type: 'chunk', chunk: { type: 'text-delta' } });
  assert.equal(b.snapshot().sessions[0].phase, 'thinking');
  b.stream('a', { type: 'start', attemptId: 'x', turn: 1 });
  b.stream('a', { type: 'end', attemptId: 'x' });
  b.stream('a', { type: 'chunk', attemptId: 'x', chunk: { type: 'text-delta' } });
  assert.equal(b.snapshot().sessions[0].phase, 'thinking');
});
