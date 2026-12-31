// Emit only stable cue IDs. Never forward stream text, tool arguments, answers or errors.
export const liveIds = [
  'agent_created','agent_disposed','agent_running','agent_idle','turn_stopping','agent_paused','agent_resumed','agent_error',
  'model_request','model_waiting','first_token','thinking_start','thinking_tick','thinking_end',
  'response_start','typing','response_block_end','tool_prepare','tool_stream','tool_ready','model_finish',
  'question','question_answered','question_skipped','subagent_start','subagent_end','subagent_complete','subagent_error','subagent_cancel',
];

const blocks = new Map([
  ['text',['response_start','typing','response_block_end']],
  ['reasoning',['thinking_start','thinking_tick','thinking_end']],
  ['tool-call',['tool_prepare','tool_stream','tool_ready']],
]);

export function listenLive(ctx,emit) {
  const off = [], streams = new WeakMap(), pauses = new WeakMap(), ticks = new WeakMap();
  let active = true;
  function send(id,...ids) {
    if (!active || typeof id !== 'string' || !id || !ids.length) return;
    try { emit(id,ids)?.catch?.(()=>{}); } catch { /* observation must never interrupt an agent */ }
  }
  function on(name,handler,options) { off.push(ctx.on(name,handler,options)); }
  function dispose() {
    active = false;
    for (const stop of off.splice(0)) stop?.();
  }
  function frameReceived({agent,frame}) {
    if (frame.type === 'start') {
      streams.set(agent,{attempt:frame.attemptId,index:-1,token:false});
      send(agent.id,'model_request','model_waiting');
      return;
    }
    const s = streams.get(agent);
    if (!s || s.attempt !== frame.attemptId) return;
    if (frame.type === 'end') {
      streams.delete(agent);
      send(agent.id,'model_finish');
      return;
    }
    if (frame.type !== 'chunk' || frame.index <= s.index) return;
    s.index = frame.index;
    const c = frame.chunk;
    if (c.type === 'block-start' || c.type === 'block-end') {
      const start = c.type === 'block-start';
      const ids = blocks.get(start ? c.blockType : c.block?.type);
      if (ids) send(agent.id,ids[start ? 0 : 2]);
      return;
    }
    if (!c.type.endsWith('-delta')) return;
    const ids = blocks.get(c.type.slice(0,-6));
    if (!ids || !(c.type === 'tool-call-delta' ? c.argumentsDelta || c.name : c.text)) return;
    const now = performance.now(), cues = [];
    if (!s.token) { s.token = true; cues.push('first_token'); }
    if (now - (ticks.get(agent) ?? -Infinity) >= 150) { ticks.set(agent,now); cues.push(ids[1]); }
    send(agent.id,...cues);
  }
  try {
    on('agent/assistant-stream',frameReceived);
    on('agent/created',({agent})=>{ send(agent.id,'agent_created'); });
    on('agent/disposed',({agent})=>{
      streams.delete(agent); pauses.delete(agent); ticks.delete(agent); send(agent.id,'agent_disposed');
    });
    on('agent/status',({agent,status})=>{
      if (status === 'idle') { streams.delete(agent); send(agent.id,'agent_idle'); }
      else if (status === 'running') send(agent.id,'agent_running');
    });
    on('agent/error',({agent})=>send(agent.id,'agent_error'));
    on('agent/turn-stopping',({agent})=>send(agent.id,'turn_stopping'));
    on('subagent/start',info=>send(info.parentSessionId,'subagent_start'));
    on('subagent/end',info=>{
      const outcome = info.stopReason === 'completed' ? 'subagent_complete' : info.stopReason === 'aborted' ? 'subagent_cancel' : 'subagent_error';
      send(info.parentSessionId,outcome,'subagent_end');
    });

    // DSH 0.4 withPause emits paused synchronously immediately before dispatch.
    // Delay generic pause one microtask to combine it with a matching question.
    on('agent/paused',({agent,id})=>{
      const waits = pauses.get(agent) ?? new Map();
      if (waits.has(id)) return;
      pauses.set(agent,waits);
      const wait = {announced:false}; waits.set(id,wait);
      queueMicrotask(()=>{
        if (!wait.announced && pauses.get(agent)?.get(id) === wait) {
          wait.announced = true; send(agent.id,'agent_paused');
        }
      });
    });
    on('agent/resumed',({agent,id,cancelled})=>{
      const waits = pauses.get(agent), wait = waits?.get(id);
      waits?.delete(id);
      if (wait && !wait.announced) send(agent.id,'agent_paused');
      send(agent.id,...(!cancelled && wait?.answer ? [wait.answer] : []),'agent_resumed');
    });
    on('user-questions/request',(request,next)=>{
      const agent = request.agent;
      if (!agent || request.questions?.some(q=>q.intent?.kind === 'approval')) return next();
      const wait = [...(pauses.get(agent)?.values() ?? [])].reverse().find(w=>!w.announced);
      if (wait) wait.announced = true;
      send(agent.id,'question',...(wait ? ['agent_paused'] : []));
      // Return the original promise unchanged, including rejection/cancellation.
      const pending = next();
      Promise.resolve(pending).then(answer=>{
        if (!active || request.signal?.aborted || !Array.isArray(answer?.answers)) return;
        const cue = answer.answers.some(x=>x.selected?.length || x.custom) ? 'question_answered' : 'question_skipped';
        if (wait) wait.answer = cue;
        else send(agent.id,cue);
      },()=>{}).catch(()=>{});
      return pending;
    },{prepend:true});
  } catch (error) { dispose(); throw error; }
  return dispose;
}
