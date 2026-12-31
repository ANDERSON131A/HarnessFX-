// Session events only. The caller selects ONE configured override, falling back
// to baseCue (not the last candidate) to preserve the original soundscape.
const fxDirectRoutes = {
  'agent-preset/selected':'agent_preset', 'step/start':'step_start', 'step/end':'step_end',
  'model/selection':'model_change', 'llm/retry-started':'retry_start',
  'agent/inbox/spliced':'message_spliced', 'system/message':'system_message',
  'developer/message':'developer_message', 'approval/policy':'approval_policy',
  'permission/preset':'permission_change', 'sandbox/mode':'sandbox_change',
  'tool/ptc-dispatch-start':'ptc_start', 'tool/ptc-dispatch':'ptc_end',
  'workspace/changes':'workspace_changes', 'deliverables/presented':'deliverable',
  'web/deepseek-search-llm-request':'search_model_request',
  'subagent/catalog':'subagent_catalog', 'subagent/descriptor':'subagent_descriptor',
  'subagent/model-selection-policy':'subagent_model_policy', 'team/mode':'team_mode',
  'team/message/queued':'team_message_queued', 'team/message/delivered':'team_message_delivered',
  'todo/write':'todo_update', 'job/registered':'job_start', 'compaction/summary':'compact_summary',
  'compaction/prune':'compact_prune', 'image/offload':'image_offload', 'request/context':'context_change',
  'session/title':'session_title', 'session/title-llm-request':'session_title_generate',
  'working-directory/change':'directory_change', 'workspace-root/change':'workspace_root_change',
  'environment/change':'environment_change', 'command/run':'command_start', 'command/done':'command_end',
  'action-cards/decision':'action_card', 'feedback/record':'feedback',
  'feedback/message-put':'message_feedback', 'feedback/message-delete':'feedback_delete',
};
const fxRouteMaps = {
  tools: { edit:'file_edit', apply_patch:'file_patch', glob:'file_glob', grep:'file_grep',
    read_image:'image_read', pwsh:'powershell', bash:'bash', run_code:'code_run', cua_run_code:'code_run',
    // Optional audio providers only. These names are not built into DSH 0.4.
    audio_generate:'audio_start', generate_audio:'audio_start',
    web_fetch:'web_fetch', x_search:'x_search', image_generate:'image_start', video_generate:'video_start',
    document_render:'document_render', document_convert:'document_convert', document_recalculate:'spreadsheet_recalculate',
    skill:'skill_load', ask_user_question:'question', wait_agent:'subagent_wait', send_message:'subagent_send' },
  goals: { create:'goal_create', edit:'goal_edit', pause:'goal_pause', resume:'goal_resume', block:'goal_blocked', complete:'goal_complete' },
  jobs: { completed:'job_complete', failed:'job_error', killed:'job_cancel' },
  approvals: { rejected:'approval_rejected', unavailable:'approval_unavailable', cancelled:'approval_cancelled' },
  endings: { blocked:'blocked', interrupted:'interrupted', forked:'forked', 'max-tokens':'max_tokens' },
  cancellation: { parent:'cancel_parent', hook:'cancel_hook', disposed:'cancel_disposed' },
  failures: { 429:'rate_limit', 401:'auth_failed', 408:'model_timeout', 504:'model_timeout' },
  schedules: { create:'schedule_create', delete:'schedule_delete', dispatch:'schedule_trigger' },
};
const fxLookup = (table,key) => (typeof key === 'string' || typeof key === 'number') && Object.hasOwn(table,key) ? table[key] : null;

export const supportedEvents = new Set([
  'start','search','read','write','shell','result','agent','agent_return','retry','compact','approval',
  'grant','complete','error','cancel','response', ...Object.values(fxDirectRoutes),
  ...Object.values(fxRouteMaps).flatMap(map => Object.values(map)),
  'message_image','message_file','message_send','response_interrupted','retry_repeated','request_header',
  'goal_next_round','team_task_create','team_task_complete','team_task_delete','plan_enter','plan_exit',
  'job_end','tool_call','tool_error','compact_error','compact_complete',
  'complete_short','complete_long','retry_success','retry_failed','approval_multiple',
  'parallel_start','parallel_end','file_move','test_start','test_pass','test_fail','build_start',
  'build_complete','package_install','git_operation','git_commit','git_push','search_result','search_error',
  'image_complete','image_error','video_complete','video_error','audio_complete','cua_result','cua_error',
  'team_join','team_leave','team_task_claim','team_task_release','team_task_reassign','team_task_reopen',
  'team_task_ready','team_all_complete','todo_add','todo_start','todo_complete','todo_reopen','todo_remove',
  'todo_all_complete','progress_25','progress_50','progress_75','progress_100',
  'job_output','job_all_complete','context_50','context_75','context_90','context_95','token_warning',
  'reasoning_warning','schedule_edit','schedule_pause','schedule_resume','schedule_start','schedule_complete',
  'schedule_error','skill_loaded',
]);

// Only inspect bounded, JSON-encoded tool arguments. Never evaluate commands or
// retain their text. Restrict shell inference to simple executable invocations:
// e.g. `echo npm test`, `npm test || true` and `git log` are not test runs.
function fxObject(text) {
  if (typeof text !== 'string' || text.length > 131072) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

function fxCall(data) {
  const ids = [], name = typeof data.name==='string' ? data.name.replace(/^functions\.(?=glob$|grep$)/,'') : data.name, tool = fxLookup(fxRouteMaps.tools,name);
  let success, failure, shell = false;
  if (tool === 'file_patch') {
    const patch = fxObject(data.arguments)?.input;
    if (typeof patch === 'string' && /^\*\*\* Move to: \S/m.test(patch)) ids.push('file_move');
  } else if (tool === 'powershell' || tool === 'bash') {
    const args = fxObject(data.arguments);
    const cmd = typeof args?.command === 'string' ? args.command.trim() : '';
    shell = true;
    if (cmd && !/[;|&\r\n`]/.test(cmd)) {
      if (/^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd)? (?:run )?(?:test(?::[\w-]+)?|t)|node --test|(?:python(?:3)? -m )?(?:pytest|unittest)|(?:dotnet|cargo|go|bun) test|(?:npx )?(?:vitest|jest))(?=\s|$)/i.test(cmd)) {
        ids.push('test_start'); success = 'test_pass'; failure = 'test_fail';
      } else if (/^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd)? (?:run )?build(?::[\w-]+)?|(?:dotnet|cargo|go|vite) build|cmake --build|node (?:\.\/)?scripts\/build-client\.js)(?=\s|$)/i.test(cmd)) {
        ids.push('build_start'); success = 'build_complete';
      } else if (/^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd)? (?:install|i|ci|add)|(?:python(?:3)? -m )?pip3? install|cargo install)(?=\s|$)/i.test(cmd)) {
        ids.push('package_install');
      } else if (/^git(?:\.exe)?\s/i.test(cmd)) {
        const op = /^git(?:\.exe)?\s+(?:(?:-C|-c)\s+(?:"[^"]*"|'[^']*'|[^\s"']+)\s+)*(commit|push)(?=\s|$)/i.exec(cmd);
        if (op) ids.push(`git_${op[1].toLowerCase()}`);
        ids.push('git_operation');
      }
    }
    if (args?.run_in_background === true) success = failure = undefined;
  } else if (['web_search','x_search','web_fetch'].includes(name)) {
    success = 'search_result'; failure = 'search_error';
  } else if (tool === 'image_start' || tool === 'video_start') {
    success = tool.replace('_start','_complete'); failure = tool.replace('_start','_error');
  } else if (tool === 'audio_start') success = 'audio_complete';
  else if (name === 'cua_run_code') { success = 'cua_result'; failure = 'cua_error'; }
  else if (name === 'job_output') success = 'job_output';
  else if (name === 'skill') success = 'skill_loaded';
  else if (name === 'schedule_create') success = 'schedule_create';
  else if (name === 'schedule_edit') {
    const args = fxObject(data.arguments);
    if (args?.action === 'delete') success = 'schedule_delete';
    if (args?.action === 'update') success = args.active === false ? 'schedule_pause' : args.active === true ? 'schedule_resume' : 'schedule_edit';
  }
  if (tool) ids.push(tool);
  return {ids,success,failure,shell};
}

function fxOutcome(call,data) {
  if (!call || (!call.success && !call.failure)) return;
  if (data.error || data.message?.isError) return call.failure;
  const block = data.message?.content?.[0];
  if (call.shell) {
    // DSH pwsh/bash represent nonzero exit codes in the terminal marker, not
    // isError. A promoted process has not completed yet.
    if (block?.type !== 'text' || typeof block.text !== 'string') return;
    const tail = block.text.slice(-512).trimEnd();
    if (/\[still running after \d+ms; moved to background job [^\n]+\]$/.test(tail)) return;
    if (/\[(?:exit code: -?[1-9]\d*|killed by signal: .+|timed out after \d+ms|stopped: .+)\]$/.test(tail)) return call.failure;
  }
  if (call.success?.startsWith('schedule_')) {
    const value = fxObject(block?.text);
    if (!value?.id || value.code || (call.success === 'schedule_delete' ? value.deleted !== true : !value.scheduledAt)) return;
  }
  return call.success;
}

export function eventCandidates(event, baseCue, call = undefined) {
  const type = event?.type;
  if (type === 'approval/asked') return [];
  const data = event?.data ?? {};
  const ids = [];
  const add = id => { if (id && id !== baseCue && !ids.includes(id)) ids.push(id); };
  add(fxLookup(fxDirectRoutes,type));
  switch (type) {
    case 'user/message': {
      if (data.source?.kind === 'schedule') { add('schedule_trigger'); break; }
      if (data.source?.kind === 'goal') { add('goal_next_round'); break; }
      if (data.source?.kind && data.source.kind !== 'user') break;
      if (Array.isArray(data.content)) {
        if (data.content.some(b => b?.type === 'image')) add('message_image');
        if (data.content.some(b => b?.type === 'file')) add('message_file');
      }
      add('message_send'); break;
    }
    case 'assistant/message': if (data.interrupted === true) add('response_interrupted'); break;
    case 'request/header': if (data.startsSeries || data.reason === 'series') add('request_header'); break;
    case 'llm/retry':
      add(fxLookup(fxRouteMaps.failures,data.failure?.status));
      if (data.retry > 1) add('retry_repeated');
      add('retry'); break;
    case 'plan/mode': if (typeof data.active === 'boolean') add(data.active ? 'plan_enter' : 'plan_exit'); break;
    case 'goal/change': add(fxLookup(fxRouteMaps.goals,data.operation)); break;
    case 'schedule/change': add(fxLookup(fxRouteMaps.schedules,data.operation)); break;
    case 'job/settled': add(fxLookup(fxRouteMaps.jobs,data.status)); add('job_end'); break;
    case 'team/task':
      if (data.task?.status === 'deleted') add('team_task_delete');
      else if (data.task?.status === 'completed') add('team_task_complete');
      else if (data.task?.revision === 1) add('team_task_create');
      break;
    // These events are paired by the original state machine. Ignore rejected,
    // duplicate, out-of-turn and unmatched calls even when an override exists.
    case 'tool/call':
      if (baseCue) { (call ?? fxCall(data)).ids.forEach(add); add('tool_call'); }
      break;
    case 'tool/result': if (baseCue && (data.error || data.message?.isError)) add('tool_error'); break;
    case 'compaction/end': if (baseCue) add(data.error ? 'compact_error' : 'compact_complete'); break;
    case 'approval/decided': if (baseCue) add(fxLookup(fxRouteMaps.approvals,data.outcome)); break;
    case 'turn/end': {
      if (!baseCue) break;
      const reason = data.reason;
      if (reason?.kind === 'aborted') add(fxLookup(fxRouteMaps.cancellation,reason.reason?.kind));
      if (reason?.kind === 'error') add(fxLookup(fxRouteMaps.failures,reason.error?.status));
      add(fxLookup(fxRouteMaps.endings,reason?.kind)); break;
    }
  }
  if (baseCue) ids.push(baseCue);
  return ids;
}

// The source has no todo IDs. Compare aggregate counts rather than keeping
// task text, titles or hashes of the user's data in memory. A replacement of
// equal-sized lists is therefore only a status delta, never a fabricated ID.
function fxTodoDelta(previous,todos,add) {
  if (!Array.isArray(todos)) return previous;
  const next = {size:todos.length, working:0, done:0, pct:0};
  for (const item of todos) {
    if (item?.status === 'completed') next.done++;
    else if (item?.status === 'in_progress') next.working++;
    else if (item?.status !== 'pending') return previous;
  }
  if (next.size) next.pct = Math.floor(100 * next.done / next.size);
  if (next.done > previous.done) {
    if (next.pct === 100 && previous.pct < 100) add('todo_all_complete');
    for (const p of [100,75,50,25]) if (previous.pct < p && next.pct >= p) add(`progress_${p}`);
  }
  if (next.done > previous.done) add('todo_complete');
  if (next.done < previous.done && next.size === previous.size) add('todo_reopen');
  if (next.working > previous.working) add('todo_start');
  if (next.size !== previous.size) add(next.size > previous.size ? 'todo_add' : 'todo_remove');
  return next;
}

// Lead sessions receive whole task snapshots (not a command type). Keep only
// the minimal projection needed for revision, ownership and dependency edges.
function fxTeamBoard() {
  const tasks = new Map();
  const ready = row => row.status === 'pending' && row.blockedBy.every(id => tasks.get(id)?.status === 'completed');
  let incomplete = false;
  return (task,add) => {
    if (!fxFrameId(task?.id) || !Number.isSafeInteger(task.revision) || task.revision < 1) return;
    const old = tasks.get(task.id);
    if (old && task.revision <= old.revision) return;
    if ((!old && tasks.size >= 512) || !Array.isArray(task.blockedBy) || task.blockedBy.length > 128 || !task.blockedBy.every(fxFrameId)) {
      incomplete = true; return;
    }
    const row = {revision:task.revision,status:task.status,owner:fxFrameId(task.ownerId) ? task.ownerId : null,blockedBy:[...task.blockedBy]};
    const before = [...tasks.values()].filter(t => t.status === 'pending' && !ready(t));
    tasks.set(task.id,row);
    if (old?.status === 'completed' && row.status === 'pending') add('team_task_reopen');
    if (old?.status === 'in_progress' && row.status === 'pending') add('team_task_release');
    if (row.status === 'in_progress') {
      if (old?.status === 'pending' || (!old && row.revision === 2)) add('team_task_claim');
      if (old?.status === 'in_progress' && old.owner !== row.owner) add('team_task_reassign');
    }
    if (before.some(t => ready(t === old ? row : t))) add('team_task_ready');
    if (!incomplete && old && old.status !== 'completed' && row.status === 'completed' &&
        [...tasks.values()].every(t => t.status === 'completed' || t.status === 'deleted')) add('team_all_complete');
  };
}

const fxFrameId = id => typeof id === 'string' && id.length > 0 && id.length <= 512;

// One instance per live subscription. Caller rejects old seq and rejected
// paired events (createSessionState); no global state or timers survive unload.
export function createFrameRouter() {
  const calls = new Map(), jobs = new Set(), approvals = new Set(), board = fxTeamBoard();
  let todo = {size:0,working:0,done:0,pct:0}, turnStart, scheduled = false, retrying = false;
  let team = false, hasMember = false, contextWindow = 0, contextPct = 0, tokenWarned = false, reasoningWarned = false;
  let jobsOverflow = false;
  return (event,baseCue,accepted = true) => {
    const type = event?.type, data = event?.data ?? {}, ids = [];
    if (!accepted && ['turn/start','turn/end','approval/asked','approval/decided','tool/call','tool/result','compaction/start','compaction/end'].includes(type)) return [];
    const add = id => { if (id && id !== baseCue && !ids.includes(id)) ids.push(id); };
    const call = type === 'tool/call' && baseCue ? fxCall(data) : undefined;
    const baseIds = eventCandidates(event,baseCue,call);
    switch (type) {
      case 'turn/start':
        if (!accepted || !baseCue) break;
        turnStart = Number.isFinite(event.time) ? event.time : undefined;
        calls.clear(); approvals.clear(); scheduled = retrying = false;
        tokenWarned = reasoningWarned = false;
        break;
      case 'turn/end': {
        if (!accepted || !baseCue) break;
        const kind = data.reason?.kind;
        if (scheduled && kind === 'completed') add('schedule_complete');
        if (scheduled && ['error','blocked','max-tokens'].includes(kind)) add('schedule_error');
        if (retrying && kind === 'error') add('retry_failed');
        if (kind === 'completed' && Number.isFinite(event.time) && event.time >= turnStart) {
          const elapsed = event.time - turnStart;
          if (elapsed <= 10000) add('complete_short');
          else if (elapsed >= 60000) add('complete_long');
        }
        calls.clear(); approvals.clear(); turnStart = undefined; retrying = scheduled = false;
        break;
      }
      case 'approval/asked':
        if (accepted && fxFrameId(data.id) && !approvals.has(data.id) && approvals.size < 256) {
          approvals.add(data.id);
          if (approvals.size === 2) add('approval_multiple');
        }
        break;
      case 'approval/decided': if (accepted && baseCue) approvals.delete(data.id); break;
      case 'tool/call':
        if (accepted && call && fxFrameId(data.callId) && !calls.has(data.callId) && calls.size < 256) {
          calls.set(data.callId,call);
          if (calls.size === 2) add('parallel_start');
        }
        break;
      case 'tool/result': {
        if (!accepted || !baseCue) break;
        const id = data.message?.toolCallId;
        const pending = calls.get(id);
        if (calls.delete(id)) {
          add(fxOutcome(pending,data));
          if (calls.size === 1) add('parallel_end');
        }
        break;
      }
      case 'llm/retry-started': retrying = true; break;
      case 'llm/retry': if (retrying) add('retry_failed'); retrying = false; break;
      case 'assistant/message': {
        if (retrying && !data.interrupted) add('retry_success');
        retrying = false;
        const usage = data.usage;
        if (contextWindow && Number.isFinite(usage?.inputTokens) && usage.inputTokens >= 0) {
          const pct = 100 * usage.inputTokens / contextWindow;
          for (const p of [95,90,75,50]) if (contextPct < p && pct >= p) add(`context_${p}`);
          contextPct = pct;
        }
        if (!tokenWarned && Number.isFinite(usage?.outputTokens) && usage.outputTokens >= 8192) { add('token_warning'); tokenWarned = true; }
        if (!reasoningWarned && Number.isFinite(usage?.reasoningTokens) && usage.reasoningTokens >= 4096) { add('reasoning_warning'); reasoningWarned = true; }
        break;
      }
      case 'request/context': {
        const limit = Number.isSafeInteger(data.contextWindow) && data.contextWindow > 0 ? data.contextWindow : 0;
        if (limit !== contextWindow) contextPct = 0;
        contextWindow = limit; break;
      }
      case 'compaction/end': if (accepted && baseCue && !data.error) contextPct = 0; break;
      case 'user/message':
        if (team && data.source?.kind === 'agent-message') add('team_message_delivered');
        if (data.source?.kind === 'schedule' && !scheduled) { scheduled = true; add('schedule_start'); }
        break;
      case 'agent/inbox/spliced':
        if (team && data.outcome !== 'canceled' && Array.isArray(data.inserted) && data.inserted.some(m=>m?.source?.kind==='agent-message')) add('team_message_queued');
        break;
      case 'team/mode':
        if (data.enabled === false && team && hasMember) { hasMember = false; add('team_leave'); }
        team = data.enabled === true;
        break;
      case 'team/member': if (data.member?.phase === 'active') { hasMember = true; add('team_join'); } break;
      case 'subagent/catalog': if (team && data.mode === 'continuable') { hasMember = true; add('team_join'); } break;
      case 'team/task': board(data.task,add); break;
      case 'todo/write': todo = fxTodoDelta(todo,data.todos,add); break;
      case 'job/registered':
        if (fxFrameId(data.jobId)) {
          if (jobs.size < 256) jobs.add(data.jobId); else jobsOverflow = true;
        }
        break;
      case 'job/settled':
        if (jobs.delete(data.jobId) && jobs.size === 0 && !jobsOverflow) baseIds.push('job_all_complete');
        break;
    }
    // Keep the file cue ahead of the generic parallel-start notification.
    if (baseIds[0]==='file_glob'||baseIds[0]==='file_grep') return [baseIds[0],...ids,...baseIds.slice(1)];
    return [...ids,...baseIds];
  };
}
