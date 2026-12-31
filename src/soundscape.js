// Derive alternative cue IDs, never extra voices. No timers, event bodies or text
// are retained: the client polls deadlines on its existing Pulse clock.
export const soundscapeIds = [
  'agent_long_running','agent_stalled','agent_recovered','complete_all','model_slow',
  'question_reminder','tool_long_running','job_long_running',
  'bgm.idle','bgm.thinking','bgm.executing','bgm.waiting','bgm.responding','bgm.loading',
  'bgm.searching','bgm.reading','bgm.writing','bgm.terminal','bgm.compacting','bgm.retrying',
  'bgm.approval','bgm.question','bgm.multiagent','bgm.team','bgm.image','bgm.video',
  'bgm.computer','bgm.job','bgm.goal','bgm.offline','bgm.error',
  'ambient','ambient.random','ambient.activity','global_start','global_join',
  'background_complete','background_error','background_approval','background_question',
  'global_idle','global_complete','global_busy','notification_group','notification_repeat',
];

export function createSoundscape({now=Date.now,rng=Math.random}={}) {
  const rows = new Map();
  const toolModes = {
    searching:['search','web_fetch','x_search','file_glob','file_grep'],
    reading:['read','image_read'], writing:['write','file_patch','file_edit'],
    image:['image_start'], video:['video_start'], computer:['cua_submit','cua_prepare'],
    multiagent:['agent','subagent_wait'], terminal:['powershell','bash','code_run','shell'],
  };
  const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= 512;
  const add = (map,key,value) => {
    if (validKey(key) && !map.has(key) && map.size < 256) map.set(key,value);
  };
  const turn = () => ({started:null, last:0, long:false, stalled:false, paused:false,
    question:null, model:null, stream:null, retry:false, computer:false,
    tools:new Map(), approvals:new Set(), compact:new Set()});
  let offline = false, failed = false, accent = Infinity, lastAlert = -Infinity;
  const active = () => [...rows.values()].filter(row=>row.started !== null).length;
  const schedule = time => { accent = time + 30000 + Math.floor(rng()*30000); };
  function rowFor(id) {
    if (!validKey(id)) return null;
    if (!rows.has(id)) rows.set(id,{...turn(), jobs:new Map(), children:0, team:false, goal:false, running:false});
    return rows.get(id);
  }
  function sync(id,running) {
    const row = rowFor(id);
    if (!row) return;
    // A roster can be observed before turn/start or just before turn/end.
    // Do not infer successful completion, elapsed time or new work from it.
    row.running = !!running;
  }
  function event(id,ids,{event:frame,base,focused,accepted}={}) {
    const keys = new Set(ids), time = now(), type = frame?.type, data = frame?.data;
    // The session state machine owns pairing, turn and duplicate validation.
    if (accepted === false && ['turn/start','turn/end','tool/call','tool/result','approval/asked',
      'approval/decided','compaction/start','compaction/end'].includes(type)) return [];
    const has = key => keys.has(key) || base === key;
    if (has('network_offline') || has('offline')) offline = true;
    if (has('network_online') || has('online')) offline = false;
    if (has('approval_reminder') || has('question_reminder')) {
      keys.add('notification_repeat');
      return [...keys];
    }
    const row = rowFor(id);
    if (!row) return [...keys];
    const other = focused && focused !== id;
    const start = has('start'), end = type === 'turn/end' && ['complete','error','cancel'].includes(base);
    const ask = has('approval') || type === 'approval/asked';
    if (ask || has('question') || (end && base !== 'cancel')) {
      if (time-lastAlert < 2500) keys.add('notification_group');
      lastAlert = time;
      if (other) keys.add('background_'+(ask ? 'approval' : has('question') ? 'question' : base));
    }
    if (start) {
      if (row.started !== null) failed = true; // missing terminal frame
      Object.assign(row,turn());
      const count = active();
      if (!count) { failed = false; schedule(time); }
      row.running = true; row.started = row.last = time;
      const peers = [...rows.values()].filter(r=>r !== row && (r.started !== null || r.running)).length;
      keys.add(peers ? 'global_join' : 'global_start');
      if (peers === 2) keys.add('global_busy');
      if (!count) keys.add('ambient');
      keys.add('ambient.activity');
    } else if (end) {
      const known = row.started !== null;
      Object.assign(row,turn()); row.running = false;
      if (base !== 'complete') failed = true;
      if (known) {
        keys.add('ambient.activity');
        if (!active()) {
          accent = Infinity;
          if (![...rows.values()].some(r=>r.running)) {
            keys.add('global_idle');
            if (!failed) { keys.add('global_complete'); keys.add('complete_all'); }
          }
        }
      }
    } else if (row.started !== null && (type || ids.length)) {
      if (row.stalled) keys.add('agent_recovered');
      row.last = time; row.stalled = false;
    }
    if (has('agent_error')) row.stream = 'error';
    if (has('agent_paused')) row.paused = true;
    if (has('question') && row.question === null) row.question = time;
    if (has('agent_resumed') || has('waiting_cleared')) row.paused = false;
    if (has('question_answered') || has('question_skipped') || has('waiting_cleared') || has('agent_resumed')) row.question = null;
    if (type === 'approval/asked' && validKey(data?.id) && row.approvals.size < 256) row.approvals.add(data.id);
    if (type === 'approval/decided') row.approvals.delete(data?.id);
    if (type === 'compaction/start' && validKey(data?.compactionId) && row.compact.size < 256) row.compact.add(data.compactionId);
    if (type === 'compaction/end') row.compact.delete(data?.compactionId);
    if (has('retry') || has('retry_start')) row.retry = true;
    if (has('model_request') || has('model_waiting')) {
      row.model = time; row.stream = 'loading'; row.retry = false;
    }
    if (has('thinking_start') || has('thinking_tick')) row.stream = 'thinking';
    if (has('typing') || has('response_start')) row.stream = 'responding';
    if (has('model_finish') || has('response_block_end') || has('thinking_end') || has('tool_prepare')) row.stream = null;
    if (has('first_token') || has('model_finish') || has('typing') || has('thinking_tick') || has('tool_stream')) {
      row.model = null;
      if (row.stream === 'loading') row.stream = null;
    }
    if (type === 'tool/call') {
      const mode = has('question') ? 'question' : data?.name === 'cua_run_code' ? 'computer' : Object.keys(toolModes).find(k=>toolModes[k].some(has));
      add(row.tools,data?.callId,{mode,time});
      row.stream = row.model = null; row.retry = false;
    }
    if (has('cua_submit')) row.computer = true;
    if (type === 'tool/result') {
      const callId = data?.message?.toolCallId;
      const answered = row.tools.get(callId)?.mode === 'question';
      row.tools.delete(callId);
      if (answered && ![...row.tools.values()].some(t=>t.mode === 'question')) row.question = null;
      if (!row.tools.size || has('cua_result') || has('cua_error')) row.computer = false;
    }
    if (type === 'team/mode') row.team = data?.enabled === true;
    if (has('goal_start') || has('goal_resume') || has('goal_next_round')) row.goal = true;
    if (['goal_complete','goal_pause','goal_blocked','goal_limit'].some(has)) row.goal = false;
    if (has('subagent_start')) row.children++;
    if (has('subagent_end')) row.children = Math.max(0,row.children-1);
    if (has('subagent_all_done')) row.children = 0;
    if (type === 'job/registered') add(row.jobs,data?.jobId,{time});
    if (type === 'job/settled') row.jobs.delete(data?.jobId);
    return [...keys];
  }
  function detail(id,phase) {
    if (offline) return 'bgm.offline';
    const row = rows.get(id);
    if (row && phase) {
      if (row.approvals.size) return 'bgm.approval';
      if (row.question !== null) return 'bgm.question';
      if (row.compact.size) return 'bgm.compacting';
      if (row.paused || phase === 'waiting') return 'bgm.waiting';
      if (row.computer) return 'bgm.computer';
      if (row.tools.size) {
        const {mode} = [...row.tools.values()].at(-1);
        return 'bgm.'+(!mode || mode === 'question' ? 'executing' : mode);
      }
      if (row.retry) return 'bgm.retrying';
      if (row.stream) return 'bgm.'+row.stream;
      if (row.children) return 'bgm.multiagent';
      if (row.team) return 'bgm.team';
      if (row.jobs.size) return 'bgm.job';
      if (row.goal) return 'bgm.goal';
    }
    return 'bgm.'+(['thinking','executing','waiting','responding'].includes(phase) ? phase : 'idle');
  }
  function tick({focused,mode='active',otherCues=false}={}) {
    const keys = new Set(), time = now();
    let audible = false;
    for (const [id,row] of rows) {
      const other = focused && focused !== id && mode !== 'all';
      if (other && mode === 'focused') continue;
      if (row.question !== null && time-row.question >= 30000) {
        row.question = time; keys.add('question_reminder'); keys.add('notification_repeat');
      }
      if (other && !otherCues) continue;
      const waiting = row.approvals.size || row.question !== null || row.paused;
      if (row.started !== null && !waiting) {
        audible = true;
        if (!row.long && time-row.started >= 120000) { row.long = true; keys.add('agent_long_running'); }
        if (!row.stalled && time-row.last >= 45000) { row.stalled = true; keys.add('agent_stalled'); }
      }
      if (!waiting && row.model !== null && time-row.model >= 15000) { row.model = null; keys.add('model_slow'); }
      if (!waiting) for (const tool of row.tools.values()) {
        if (time-tool.time >= 30000) { tool.time = Infinity; keys.add('tool_long_running'); }
      }
      for (const job of row.jobs.values()) {
        if (time-job.time >= 120000) { job.time = Infinity; keys.add('job_long_running'); }
      }
    }
    if (audible && time >= accent) { schedule(time); if (!keys.size) keys.add('ambient.random'); }
    return [...keys];
  }
  return {event, detail, tick, sync,
    pending: () => [...rows.values()].some(row=>row.started !== null || row.question !== null || row.model !== null || row.tools.size || row.jobs.size),
    forget(id) {
      if (rows.get(id)?.started != null) failed = true;
      rows.delete(id);
      if (!active()) accent = Infinity;
    },
    reset() { rows.clear(); accent = Infinity; offline = failed = false; lastAlert = -Infinity; },
  };
}
