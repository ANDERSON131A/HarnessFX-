import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionState } from '../src/session-state.js';

const event = (seq, type, data = {}) => ({ seq, type, data });

test('projects ordered turn, tools, approval, and compaction events', () => {
  const s = createSessionState();
  assert.deepEqual(s.accept(event(0, 'turn/start', { turn: 1 })), { accepted: true, cue: 'start', phase: 'thinking', approval: { action: 'clear' } });
  assert.equal(s.accept(event(1, 'tool/call', { turn: 1, callId: 't', name: 'read_file', arguments: 'private' })).cue, 'read');
  assert.equal(s.snapshot().phase, 'executing');
  assert.deepEqual(s.accept(event(2, 'approval/asked', { id: 'a', reason: 'private' })).approval, { action: 'asked', id: 'a' });
  assert.equal(s.snapshot().phase, 'waiting');
  assert.equal(s.accept(event(3, 'approval/decided', { id: 'a', outcome: 'allowed-once' })).cue, 'grant');
  assert.equal(s.accept(event(4, 'tool/result', { turn: 1, message: { toolCallId: 't', content: 'private' } })).cue, 'result');
  assert.equal(s.accept(event(5, 'compaction/start', { compactionId: 'c' })).phase, 'waiting');
  assert.equal(s.accept(event(6, 'compaction/end', { compactionId: 'c', error: true })).cue, 'error');
  assert.equal(s.accept(event(7, 'turn/end', { turn: 1, reason: { kind: 'completed' } })).cue, 'complete');
  assert.deepEqual(s.snapshot(), { phase: null, active: false, tools: 0, approvals: 0, compactions: 0, fault: null, degraded: false });
  assert.doesNotMatch(JSON.stringify(s.snapshot()), /private|"a"|"t"/);
});

test('ignores invalid sequence, stale turn, duplicates and orphan events', () => {
  const s = createSessionState();
  assert.equal(s.accept(event(-1, 'turn/start', { turn: 1 })).accepted, false);
  assert.equal(s.accept(event(1.5, 'turn/start', { turn: 1 })).accepted, false);
  s.accept(event(1, 'turn/start', { turn: 1 }));
  s.accept(event(2, 'tool/call', { turn: 1, callId: 'x', name: 'write' }));
  assert.equal(s.accept(event(2, 'turn/end', { turn: 1 })).accepted, false);
  assert.equal(s.accept(event(3, 'tool/call', { turn: 1, callId: 'x' })).accepted, false);
  assert.equal(s.accept(event(4, 'tool/result', { turn: 2, message: { toolCallId: 'x' } })).accepted, false);
  assert.equal(s.accept(event(5, 'approval/decided', { id: 'orphan' })).accepted, false);
  assert.equal(s.snapshot().tools, 1);
  s.accept(event(6, 'turn/end', { turn: 1, reason: { kind: 'aborted' } }));
  s.accept(event(7, 'turn/start', { turn: 2 }));
  assert.equal(s.accept(event(8, 'turn/end', { turn: 1 })).accepted, false);
  assert.equal(s.accept(event(9, 'turn/start', { turn: 2 })).accepted, false);
  assert.equal(s.snapshot().phase, 'thinking');
});

test('joining mid-turn degrades tool cues until the next turn, approvals still work', () => {
  const s = createSessionState();
  assert.equal(s.accept(event(1, 'tool/call', { turn: 4, callId: 'x', name: 'read' })).accepted, false);
  assert.equal(s.snapshot().degraded, true);
  assert.equal(s.accept(event(2, 'tool/result', { turn: 4, message: { toolCallId: 'x' } })).accepted, false);
  assert.equal(s.accept(event(3, 'approval/asked', { id: 'a' })).approval.action, 'asked');
  assert.equal(s.accept(event(4, 'approval/decided', { id: 'a', outcome: 'allowed-once' })).cue, 'grant');
  assert.equal(s.accept(event(5, 'turn/end', { turn: 4, reason: { kind: 'completed' } })).accepted, false);
  assert.deepEqual(s.accept(event(6, 'turn/start', { turn: 5 })), { accepted: true, cue: 'start', phase: 'thinking', approval: { action: 'clear' } });
  assert.equal(s.snapshot().degraded, false);
  assert.equal(s.accept(event(7, 'tool/call', { turn: 5, callId: 'y', name: 'write' })).cue, 'write');
});

test('pending limits are bounded independently and duplicates do not overflow', () => {
  for (const [type, field] of [['tool/call', 'callId'], ['approval/asked', 'id'], ['compaction/start', 'compactionId']]) {
    const s = createSessionState({ maxPending: 2 });
    s.accept(event(1, type, { [field]: 'a' })); s.accept(event(2, type, { [field]: 'b' }));
    assert.equal(s.accept(event(3, type, { [field]: 'a' })).accepted, false);
    assert.equal(s.accept(event(4, type, { [field]: 'c' })).fault, 'overflow');
    assert.equal(s.accept(event(5, 'turn/start', { turn: 1 })).accepted, false);
  }
  assert.throws(() => createSessionState({ maxPending: 0 }), RangeError);
});

test('approval events before a turn are scoped and produce no duplicate reminders', () => {
  const a = createSessionState(), b = createSessionState();
  assert.equal(a.accept(event(1, 'approval/asked', { id: 'same' })).approval.action, 'asked');
  assert.equal(b.accept(event(1, 'approval/asked', { id: 'same' })).approval.action, 'asked');
  assert.equal(a.accept(event(2, 'approval/asked', { id: 'same' })).accepted, false);
  assert.equal(a.accept(event(3, 'approval/decided', { id: 'same', outcome: 'cancelled' })).cue, 'cancel');
  assert.equal(a.snapshot().approvals, 0); assert.equal(b.snapshot().approvals, 1);
  assert.equal(b.accept(event(2, 'turn/start', { turn: 1 })).approval.action, 'clear');
  assert.equal(b.snapshot().approvals, 0);
});

test('reply cue fires once per step for text-bearing assistant messages only', () => {
  const s = createSessionState();
  s.accept(event(1, 'turn/start', { turn: 1 }));
  let seq = 10;
  const text = (step, content) => event(seq++, 'assistant/message', { turn: 1, step, message: { content } });
  assert.equal(s.accept(text(1, [{ type: 'tool-call', id: 't', name: 'read', arguments: '{}' }])).cue, null, 'tool-only reply stays silent');
  assert.equal(s.accept(text(1, [{ type: 'text', text: '   ' }])).cue, null, 'blank text stays silent');
  assert.equal(s.accept(text(1, [{ type: 'text', text: 'Hello' }])).cue, 'response');
  assert.equal(s.accept(text(1, [{ type: 'text', text: 'More' }])).accepted, false, 'same step does not beep twice');
  assert.equal(s.accept(text(2, [{ type: 'text', text: 'Next step' }])).cue, 'response', 'a new step beeps again');
  s.accept(event(20, 'turn/end', { turn: 1, reason: { kind: 'completed' } }));
  s.accept(event(21, 'turn/start', { turn: 2 }));
  assert.equal(s.accept(event(22, 'assistant/message', { turn: 2, step: 1, message: { content: [{ type: 'text', text: 'Fresh' }] } })).cue, 'response', 'step memory resets per turn');
});

test('subagent-shaped tool calls map to agent and agent_return cues', () => {
  const s = createSessionState();
  s.accept(event(1, 'turn/start', { turn: 1 }));
  assert.equal(s.accept(event(2, 'tool/call', { turn: 1, callId: 'c1', name: 'subagent', arguments: '{}' })).cue, 'agent');
  assert.equal(s.accept(event(3, 'tool/call', { turn: 1, callId: 'c2', name: 'spawn_agent', arguments: '{}' })).cue, 'agent');
  assert.equal(s.accept(event(4, 'tool/call', { turn: 1, callId: 'c3', name: 'read_file', arguments: '{}' })).cue, 'read', 'ordinary tools keep their category');
  assert.equal(s.accept(event(5, 'tool/result', { turn: 1, message: { toolCallId: 'c1' } })).cue, 'agent_return');
  assert.equal(s.accept(event(6, 'tool/result', { turn: 1, message: { toolCallId: 'c3' } })).cue, 'result');
  s.accept(event(7, 'turn/end', { turn: 1, reason: { kind: 'completed' } }));
  s.accept(event(8, 'turn/start', { turn: 2 }));
  assert.equal(s.accept(event(9, 'tool/result', { turn: 2, message: { toolCallId: 'c2' } })).accepted, false, 'stale subagent call is forgotten at turn end');
});

test('resumed request headers cue retry only during an active turn', () => {
  const s = createSessionState();
  assert.equal(s.accept(event(1, 'request/header', { reason: 'resume' })).cue, null, 'no cue before a turn');
  s.accept(event(2, 'turn/start', { turn: 1 }));
  assert.equal(s.accept(event(3, 'request/header', { reason: 'initial' })).cue, null);
  assert.equal(s.accept(event(4, 'request/header', { reason: 'resume' })).cue, 'retry');
});
