// In-memory, read-only projection. Never publish raw identifiers or content.
const validId = id => typeof id === 'string' && id.length > 0;
const category = name => /search|browse|fetch|^(?:functions\.)?(?:glob|grep)$/i.test(name) ? 'search'
  : /read|list|glob|scan/i.test(name) ? 'read'
  : /write|edit|patch/i.test(name) ? 'write' : 'shell';

export class Bridge {
  constructor(publish = () => {}) {
    this.publish = publish;
    this.sessions = new Map();
    this.serial = 0;
    this.sequence = 0;
  }

  get(id) {
    if (!this.sessions.has(id)) this.sessions.set(id, {
      id: `s${++this.serial}`, active: false, phase: 'idle', turn: null,
      lastSeq: -1, tools: new Map(), approvals: new Set(), agents: new Set(),
      compact: new Set(), pauses: new Set(), responding: false, attempt: null,
    });
    return this.sessions.get(id);
  }

  phase(s) {
    if (s.approvals.size || s.compact.size || s.pauses.size) return 'waiting';
    if (s.tools.size || s.agents.size) return 'executing';
    return s.active ? (s.responding ? 'responding' : 'thinking') : s.phase;
  }

  snapshot() {
    const sessions = [...this.sessions.values()].map(s => ({
      id: s.id, phase: this.phase(s), active: s.active, tools: s.tools.size,
      approvals: s.approvals.size, agents: s.agents.size,
    }));
    return { seq: this.sequence, sessions, pending: sessions.reduce((n, s) => n + s.approvals, 0) };
  }

  emit(s, type, cue = null) {
    this.sequence++;
    this.publish({ ...this.snapshot(), event: { session: s.id, type, cue, at: Date.now() } });
  }

  resetTurn(s) {
    s.tools.clear(); s.approvals.clear();
    s.responding = false; s.attempt = null;
  }

  event(id, event) {
    if (!validId(id) || !event || typeof event.type !== 'string') return;
    const s = this.get(id);
    if (Number.isSafeInteger(event.seq) && event.seq >= 0) {
      if (event.seq <= s.lastSeq) return;
      s.lastSeq = event.seq;
    }
    const e = event.data && typeof event.data === 'object' ? event.data : event;
    const sameTurn = () => s.active && (e.turn == null || s.turn == null || e.turn === s.turn);
    let cue = null;
    switch (event.type) {
      case 'turn/start':
        if (s.active && e.turn != null && s.turn === e.turn) return;
        this.resetTurn(s); s.active = true; s.turn = e.turn ?? null;
        s.phase = 'thinking'; cue = 'start'; break;
      case 'step/start':
        if (!sameTurn()) return;
        s.responding = false; s.attempt = null; break;
      case 'tool/call':
        if (!sameTurn() || !validId(e.callId) || s.tools.has(e.callId)) return;
        cue = category(typeof e.name === 'string' ? e.name : '');
        s.tools.set(e.callId, cue); s.responding = false; break;
      case 'tool/result':
        if (!sameTurn() || !validId(e.message?.toolCallId) || !s.tools.delete(e.message.toolCallId)) return;
        cue = e.error || e.message.isError ? 'error' : 'result'; break;
      case 'approval/asked':
        if (!validId(e.id) || s.approvals.has(e.id)) return;
        s.approvals.add(e.id); cue = 'approval'; break;
      case 'approval/decided':
        if (!validId(e.id) || !s.approvals.delete(e.id)) return;
        cue = e.outcome === 'allowed-once' ? 'grant' : e.outcome === 'cancelled' ? 'cancel' : 'error'; break;
      case 'compaction/start':
        if (!validId(e.compactionId) || s.compact.has(e.compactionId)) return;
        s.compact.add(e.compactionId); cue = 'compact'; break;
      case 'compaction/end':
        if (!validId(e.compactionId) || !s.compact.delete(e.compactionId)) return;
        cue = e.error ? 'error' : 'result'; break;
      case 'turn/end': {
        if (!sameTurn()) return;
        this.resetTurn(s); s.active = false;
        const kind = e.reason?.kind;
        s.phase = kind === 'completed' ? 'completed'
          : ['aborted', 'interrupted', 'forked'].includes(kind) ? 'cancelled' : 'failed';
        cue = s.phase === 'completed' ? 'complete' : s.phase === 'cancelled' ? 'cancel' : 'error';
        break;
      }
      default: return;
    }
    this.emit(s, event.type, cue);
  }

  stream(id, frame) {
    const s = this.sessions.get(id);
    if (!s?.active || !frame) return;
    if (frame.type === 'start') {
      if (frame.turn != null && s.turn != null && frame.turn !== s.turn) return;
      if (!validId(frame.attemptId)) return;
      s.attempt = frame.attemptId; return;
    }
    if (!validId(frame.attemptId) || frame.attemptId !== s.attempt) return;
    if (frame.type === 'end') { s.attempt = null; return; }
    if (frame.type === 'chunk' && frame.chunk?.type === 'text-delta' && !s.responding && !s.tools.size) {
      s.responding = true; this.emit(s, 'assistant/response', 'response');
    }
  }

  status(id, status) {
    if (!validId(id) || (status !== 'running' && status !== 'idle')) return;
    const s = this.get(id);
    if (status === 'running' && !s.active) {
      s.active = true; s.turn = null; s.phase = 'thinking'; this.emit(s, 'agent/running');
    } else if (status === 'idle' && s.active) {
      this.resetTurn(s); s.pauses.clear(); s.active = false; s.turn = null; s.phase = 'idle'; this.emit(s, 'agent/idle');
    }
  }

  created(id) { if (validId(id)) this.emit(this.get(id), 'agent/created'); }
  disposed(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id); this.emit(s, 'agent/removed');
  }

  paused(id, pauseId) {
    if (!validId(id) || !validId(pauseId)) return;
    const s = this.get(id);
    if (s.pauses.has(pauseId)) return;
    s.pauses.add(pauseId); this.emit(s, 'agent/paused');
  }

  resumed(id, pauseId) {
    const s = this.sessions.get(id);
    if (!s || !validId(pauseId) || !s.pauses.delete(pauseId)) return;
    this.emit(s, 'agent/resumed');
  }

  subagent(info, end = false) {
    if (!validId(info?.parentSessionId) || !validId(info.runId)) return;
    const s = end ? this.sessions.get(info.parentSessionId) : this.get(info.parentSessionId);
    if (!s) return;
    if (end ? !s.agents.delete(info.runId) : s.agents.has(info.runId)) return;
    if (!end) s.agents.add(info.runId);
    this.emit(s, end ? 'subagent/end' : 'subagent/start', end ? 'agent_return' : 'agent');
  }
}
