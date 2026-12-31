// In-memory, per-session state derived only from live DSH event envelopes.
// It never retains prompts, tool arguments, response content, or raw events.
export function createSessionState({ maxPending = 256 } = {}) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 4096) throw new RangeError('Invalid pending limit');
  let watermark = -1, latestTurn = -1, turn = null, active = false, fault = null, degraded = false, respondedStep = null;
  const tools = new Set(), approvals = new Set(), compactions = new Set(), subagentCalls = new Set();
  const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
  const phase = () => approvals.size || compactions.size ? 'waiting' : tools.size ? 'executing' : active ? 'thinking' : null;
  const snapshot = () => ({ phase: phase(), active, tools: tools.size, approvals: approvals.size, compactions: compactions.size, fault, degraded });
  const result = (accepted = false, cue = null, approval) => ({ accepted, cue, phase: phase(), ...(approval ? { approval } : {}), ...(fault ? { fault } : {}) });
  const reset = () => { watermark = -1; latestTurn = -1; turn = null; active = false; fault = null; degraded = false; respondedStep = null; tools.clear(); approvals.clear(); compactions.clear(); subagentCalls.clear(); };
  const category = name => /search|browse|fetch|^(?:functions\.)?(?:glob|grep)$/i.test(name) ? 'search' : /read|list|glob|scan/i.test(name) ? 'read' : /write|edit|patch/i.test(name) ? 'write' : 'shell';
  // The original HarnessFX derived these cues from Host-only transient events
  // (assistant stream chunks, subagent lifecycle). Those never reach the
  // Client, so the durable equivalents stand in: a finalized assistant
  // message for the first reply, a subagent-shaped tool call for a child
  // launch, and a resumed request header for a retry.
  const isSubagentTool = name => typeof name === 'string' && /subagent|spawn|delegate|agent[-_]?run/i.test(name);
  function accept(event) {
    if (fault || !event || typeof event.type !== 'string' || !Number.isSafeInteger(event.seq) || event.seq < 0 || event.seq <= watermark) return result();
    watermark = event.seq;
    const data = event.data && typeof event.data === 'object' && !Array.isArray(event.data) ? event.data : {};
    const type = event.type;
    if (type === 'turn/start') {
      if (!Number.isSafeInteger(data.turn) || data.turn < 0 || data.turn <= latestTurn) return result();
      latestTurn = turn = data.turn; active = true;
      degraded = false;
      tools.clear(); approvals.clear(); compactions.clear(); subagentCalls.clear(); respondedStep = null;
      return result(true, 'start', { action: 'clear' });
    }
    // Session-scoped durable cues that carry no turn identity of their own.
    if (type === 'request/header') {
      if (data.reason !== 'resume' || !active) return result();
      return result(true, 'retry');
    }
    if (!active && latestTurn < 0 && ['tool/call', 'tool/result', 'turn/end'].includes(type) && Number.isSafeInteger(data.turn) && data.turn >= 0) {
      // Joined mid-turn over a live-only stream: turn-scoped tool cues are
      // unreliable until the next turn, but session-scoped approvals and
      // compactions still work, so monitoring continues in degraded mode.
      degraded = true; return result();
    }
    if (degraded && (type === 'tool/call' || type === 'tool/result')) return result();
    if (data.turn != null && (!Number.isSafeInteger(data.turn) || !active || data.turn !== turn)) return result();
    if (type === 'turn/end') {
      if (!active || data.turn !== turn) return result();
      active = false; tools.clear(); approvals.clear(); compactions.clear(); subagentCalls.clear(); respondedStep = null;
      const kind = data.reason?.kind;
      return result(true, kind === 'completed' ? 'complete' : ['aborted', 'interrupted', 'forked'].includes(kind) ? 'cancel' : 'error', { action: 'clear' });
    }
    if ((type === 'tool/call' || type === 'tool/result') && active && data.turn !== turn) return result();
    const additions = { 'tool/call': [tools, data.callId], 'approval/asked': [approvals, data.id], 'compaction/start': [compactions, data.compactionId] };
    const item = additions[type];
    if (item) {
      const [set, id] = item;
      if (!validId(id) || set.has(id)) return result();
      if (set.size >= maxPending) { fault = 'overflow'; return result(); }
      set.add(id);
      if (type === 'approval/asked') return result(true, null, { action: 'asked', id });
      if (type === 'tool/call' && isSubagentTool(data.name)) { subagentCalls.add(id); return result(true, 'agent'); }
      return result(true, type === 'tool/call' ? category(typeof data.name === 'string' ? data.name : '') : 'compact');
    }
    if (type === 'assistant/message') {
      // One cue per step, only when the reply actually carries text. Tool-only
      // or reasoning-only messages stay silent so a reply never double-beeps.
      const blocks = Array.isArray(data.message?.content) ? data.message.content : [];
      const hasText = blocks.some(block => block && block.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0);
      if (!active || !hasText || respondedStep === data.step) return result();
      respondedStep = data.step;
      return result(true, 'response');
    }
    if (type === 'approval/decided') {
      if (!validId(data.id) || !approvals.delete(data.id)) return result();
      return result(true, data.outcome === 'allowed-once' ? 'grant' : data.outcome === 'cancelled' ? 'cancel' : 'error', { action: 'decided', id: data.id });
    }
    if (type === 'tool/result') {
      if (!validId(data.message?.toolCallId) || !tools.delete(data.message.toolCallId)) return result();
      if (subagentCalls.has(data.message.toolCallId)) { subagentCalls.delete(data.message.toolCallId); return result(true, 'agent_return'); }
      return result(true, data.error || data.message?.isError ? 'error' : 'result');
    }
    if (type === 'compaction/end') {
      if (!validId(data.compactionId) || !compactions.delete(data.compactionId)) return result();
      return result(true, data.error ? 'error' : 'result');
    }
    return result();
  }
  return { accept, snapshot, reset };
}
