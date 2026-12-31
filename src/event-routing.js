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
    read_image:'image_read', pwsh:'powershell', bash:'bash', run_code:'code_run',
    web_fetch:'web_fetch', x_search:'x_search', image_generate:'image_start', video_generate:'video_start',
    document_render:'document_render', document_convert:'document_convert', document_recalculate:'spreadsheet_recalculate',
    skill:'skill_load', ask_user_question:'question', wait_agent:'subagent_wait', send_message:'subagent_send' },
  goals: { create:'goal_create', edit:'goal_edit', pause:'goal_pause', resume:'goal_resume', block:'goal_blocked', complete:'goal_complete' },
  jobs: { completed:'job_complete', failed:'job_error', killed:'job_cancel' },
  approvals: { rejected:'approval_rejected', unavailable:'approval_unavailable', cancelled:'approval_cancelled' },
  endings: { blocked:'blocked', interrupted:'interrupted', forked:'forked', 'max-tokens':'max_tokens' },
  cancellation: { parent:'cancel_parent', hook:'cancel_hook', disposed:'cancel_disposed' },
  failures: { 429:'rate_limit', 401:'auth_failed', 408:'model_timeout' },
};
const fxLookup = (table,key) => (typeof key === 'string' || typeof key === 'number') && Object.hasOwn(table,key) ? table[key] : null;

export const supportedEvents = new Set([
  'start','search','read','write','shell','result','agent','agent_return','retry','compact','approval',
  'grant','complete','error','cancel','response', ...Object.values(fxDirectRoutes),
  ...Object.values(fxRouteMaps).flatMap(map => Object.values(map)),
  'message_image','message_file','message_send','response_interrupted','retry_repeated','request_header',
  'goal_next_round','team_task_create','team_task_complete','team_task_delete','plan_enter','plan_exit',
  'job_end','tool_call','tool_error','compact_error','compact_complete',
]);

export function eventCandidates(event, baseCue) {
  const type = event?.type;
  if (type === 'approval/asked') return [];
  const data = event?.data ?? {};
  const ids = [];
  const add = id => { if (id && id !== baseCue && !ids.includes(id)) ids.push(id); };
  add(fxLookup(fxDirectRoutes,type));
  switch (type) {
    case 'user/message': {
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
    case 'job/settled': add(fxLookup(fxRouteMaps.jobs,data.status)); add('job_end'); break;
    case 'team/task':
      if (data.task?.status === 'deleted') add('team_task_delete');
      else if (data.task?.status === 'completed') add('team_task_complete');
      else if (data.task?.revision === 1) add('team_task_create');
      break;
    // These events are paired by the original state machine. Ignore rejected,
    // duplicate, out-of-turn and unmatched calls even when an override exists.
    case 'tool/call':
      if (baseCue) { add(fxLookup(fxRouteMaps.tools,data.name)); add('tool_call'); }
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
