import { hostEventIds, observeHostEvents } from './host-events.js';

// Emit only stable cues and numeric activity. Never forward text, arguments, answers or errors.
export const liveIds = [
  ...hostEventIds, 'waiting_cleared','subagent_all_done','subagent_parallel','subagent_waiting','subagent_resume',
  'quota_exceeded','model_unavailable',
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

export function listenLive(ctx,emit,now=()=>performance.now()) {
  const off = [], streams = new WeakMap(), pauses = new WeakMap(), ticks = new WeakMap();
  const runs = new Map(), parents = new Map(), recentChildren = new Map();
  let active = true;
  function publish(id,ids,metrics) {
    if (!active || (id!==null && (typeof id!=='string' || !id)) || (!ids.length && !metrics)) return;
    try { emit(id,ids,metrics)?.catch?.(()=>{}); } catch { /* observation must never interrupt an agent */ }
  }
  function send(id,...ids) { if(id!==null) publish(id,ids); }
  function on(name,handler,options) { off.push(ctx.on(name,handler,options)); }
  function dispose() {
    active = false;
    runs.clear(); parents.clear(); recentChildren.clear();
    for (const stop of off.splice(0)) stop?.();
  }
  function frameReceived({agent,frame}) {
    if (frame.type === 'start') {
      const start=now();
      streams.set(agent,{attempt:frame.attemptId,index:-1,token:false,start,sampled:start,chars:0,reported:0});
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
    if (c.type==='usage') {
      // DSH updates the cumulative usage for this request, not a token delta.
      // Some providers only send it at the end. Include first-output latency.
      const output=c.usage?.outputTokens, elapsed=now()-s.start;
      if (Number.isSafeInteger(output) && output>s.reported && elapsed>=50) {
        s.reported=output;
        publish(agent.id,[],{tps:Math.min(10000,Math.round(output*100000/elapsed)/100)});
      }
      return;
    }
    if (c.type==='finish') {
      const failure=c.reason?.failure;
      if (failure && c.reason.kind==='error') {
        const code=String(failure.code).toLowerCase();
        if (failure.status===402 || ['insufficient_quota','quota_exceeded','insufficient_balance'].includes(code)) send(agent.id,'quota_exceeded');
        else if (failure.status===503 || ['model_not_found','model_unavailable'].includes(code)) send(agent.id,'model_unavailable');
      }
      return;
    }
    if (c.type === 'block-start' || c.type === 'block-end') {
      const start = c.type === 'block-start';
      const ids = blocks.get(start ? c.blockType : c.block?.type);
      if (ids) send(agent.id,ids[start ? 0 : 2]);
      return;
    }
    if (!c.type.endsWith('-delta')) return;
    const ids = blocks.get(c.type.slice(0,-6));
    if (!ids || !(c.type === 'tool-call-delta' ? c.argumentsDelta || c.name : c.text)) return;
    const time = now(), cues = [];
    if (!s.token) { s.token = true; cues.push('first_token'); }
    if (time - (ticks.get(agent) ?? -Infinity) >= 150) { ticks.set(agent,time); cues.push(ids[1]); }
    // Activity proxy only: ~4 UTF-8 bytes/token, never count chunks as tokens.
    // No string or byte array is retained; the client smooths these samples.
    const delta=c.type==='tool-call-delta'?c.argumentsDelta:c.text;
    if (typeof delta==='string') s.chars+=Buffer.byteLength(delta);
    let metrics;
    if (time-s.sampled>=250) {
      if (s.chars) metrics={estimatedTps:Math.min(10000,Math.round(s.chars*25000/(time-s.sampled))/100)};
      s.sampled=time; s.chars=0;
    }
    publish(agent.id,cues,metrics);
  }
  try {
    observeHostEvents(on,send,(...keys)=>publish(null,keys),id=>parents.get(id)?.parent);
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
    on('subagent/start',info=>{
      const {id,parentSessionId:parent,runId}=info;
      if (!runId || !id || !parent || runs.size>=4096) return send(parent,'subagent_start');
      if (runs.has(runId)) return;
      const siblings=parents.get(parent)?.children ?? new Set();
      siblings.add(runId); runs.set(runId,{id,parent});
      parents.set(parent,{...parents.get(parent),children:siblings});
      parents.set(id,{...parents.get(id),parent});
      const keys=['subagent_start'];
      if(recentChildren.get(id)===parent) keys.push('subagent_resume');
      if(siblings.size===2) keys.push('subagent_parallel');
      publish(parent,keys,{agents:siblings.size});
    });
    on('subagent/end',info=>{
      const outcome = info.stopReason === 'completed' ? 'subagent_complete' : info.stopReason === 'aborted' ? 'subagent_cancel' : 'subagent_error';
      const run=runs.get(info.runId), keys=[outcome,'subagent_end'];
      if (!run || run.parent!==info.parentSessionId || run.id!==info.id) return send(info.parentSessionId,...keys);
      runs.delete(info.runId);
      const {id,parent}=run, siblings=parents.get(parent).children;
      siblings.delete(info.runId);
      if(!siblings.size) {
        keys.push('subagent_all_done');
        if(!parents.get(parent).parent) parents.delete(parent);
      }
      if(!parents.get(id)?.children?.size) parents.delete(id);
      else delete parents.get(id).parent;
      recentChildren.delete(id); recentChildren.set(id,parent);
      if(recentChildren.size>1024) recentChildren.delete(recentChildren.keys().next().value);
      publish(parent,keys,{agents:siblings.size});
    });

    // DSH 0.4 withPause emits paused synchronously immediately before dispatch.
    // Delay generic pause one microtask to combine it with a matching question.
    on('agent/paused',({agent,id})=>{
      const waits = pauses.get(agent) ?? new Map();
      if (waits.has(id)) return;
      pauses.set(agent,waits);
      const wait = {announced:false}; waits.set(id,wait);
      const parent=parents.get(agent.id)?.parent;
      if(parent) send(parent,'subagent_waiting');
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
      send(agent.id,...(!cancelled && wait?.answer ? [wait.answer] : []),'agent_resumed',...(wait && !waits.size ? ['waiting_cleared'] : []));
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
