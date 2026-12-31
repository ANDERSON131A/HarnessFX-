// Profile events have no selected session. Only send cue names to clients
// specifically subscribed to profile sounds, never identities or payloads.
const globalEvents = {
  'subagent/provider-added':'subagent_provider_add', 'subagent/provider-removed':'subagent_provider_remove',
  'llm/models-updated':'model_list_update', 'llm/adapters-updated':'provider_change',
  'exec-hosts/change':'exec_host_change', 'commands/change':'command_change', 'skills/change':'skill_change',
  'tools/change':'tools_changed', 'web/providers-changed':'web_provider_change',
  'plugin-manager/install-state':'plugin_install', 'plugin-manager/update-state':'plugin_update',
  'plugin-market/changed':'plugin_market_change', 'deepseek-account/model-sign-in-required':'signin_required',
  'deepseek-account/session-expired':'session_expired', 'deepseek-account/signed-out':'signed_out',
  'authorization/settled':'authorization_settled', 'settings/document-updated':'settings_update',
  'app-boot/config-reload':'config_reload', 'hmr/reload':'hmr_reload',
  'im/stored':'im_stored', 'im/button':'im_button', 'im/check':'im_check', 'im/select':'im_select',
  'im/reaction':'im_reaction', 'im/session/created':'im_create', 'im/session/reset':'im_reset', 'im/activity':'im_activity',
  // A session cannot yet be selected when created, or may already be gone.
  'session/created':'session_create', 'session/disposed':'session_dispose',
};
const sessionEvents = {
  'workspace/session-archived':'session_archive', 'workspace/session-unarchiving':'session_unarchive',
  'workspace/session-deleted':'session_delete', 'workspace/session-stop':'session_stop',
  'cua/operation-submit':'cua_submit', 'cua/operation-prepare':'cua_prepare', 'worktree/cleanup':'worktree_cleanup',
};
const mcp = new Map([
  ['waiting-credentials','mcp_auth'], ['waiting-authorization','mcp_auth'], ['connected','mcp_connected'],
  ['failed','mcp_failed'], ['closed','mcp_disconnected'], ['reconnecting','mcp_disconnected'],
]);
const toolFailures = new Map([
  ['APPROVAL_REJECTED','tool_denied'], ['APPROVAL_CANCELLED','tool_cancel'], ['ABORTED','tool_cancel'],
  ['ABORTED_BEFORE_DISPATCH','tool_cancel'], ['TOOL_TIMEOUT','tool_timeout'],
]);

export const hostEventIds = [...new Set([
  ...Object.values(globalEvents), ...Object.values(sessionEvents), ...mcp.values(), ...toolFailures.values(),
  'im_receive','im_publish','plugin_operation_start','plugin_operation_end','plugin_installed','plugin_install_error',
  'plugin_remove','plugin_enable','plugin_disable','plugin_change','mcp_status','session_activity','session_error',
  'session_saved','worktree_change','timeline_priority','goal_start','goal_limit','file_create','file_delete',
  'runtime_lost','tool_check','tool_execute','tool_post','message_queued','message_claimed','message_discarded',
  'message_steer','queue_empty','subagent_report',
])];

export function observeHostEvents(on, send, publish, parentOf) {
  const drained = new WeakSet();
  for (const [event,key] of Object.entries(globalEvents)) on(event,()=>publish(key));
  for (const [event,key] of Object.entries(sessionEvents)) on(event,p=>send(p.sessionId,key));
  on('api-session/activity',id=>send(id,'session_activity'));
  on('api-session/error',id=>send(id,'session_error'));
  on('session-persistence/flush',ids=>{for(const id of ids) send(id,'session_saved');});
  on('worktree/session-changed',session=>send(session.id,'worktree_change'));
  on('timeline/priority',session=>send(session.id,'timeline_priority'));
  on('ptc-runtime/state-lost',loss=>send(loss.owner?.id,'runtime_lost'));
  on('goal/activation-changed',p=>{ if(p.goal?.activation==='armed') send(p.sessionId,'goal_start'); });
  // Disarming has many causes. Only a committed round-limit block qualifies.
  on('goal/changed',({agent,change})=>{
    if(change.operation==='block' && change.goal?.blockedReason?.code==='round-limit') send(agent.id,'goal_limit');
  });
  on('agent/inbox/inserted',({agent,message})=>{
    drained.delete(agent);
    const source=message?.source, keys=['message_queued'];
    if (source?.kind==='subagent-settled' || (source?.kind==='agent-message' && parentOf(source.senderSessionId)===agent.id)) keys.unshift('subagent_report');
    if (agent.status==='running' && source?.kind==='user') keys.unshift('message_steer');
    send(agent.id,...keys);
  });
  for(const [action,key] of [['claimed','message_claimed'],['discarded','message_discarded']]) {
    on('agent/inbox/'+action,({agent})=>{
      const empty=agent.inbox?.nextStep?.length===0 && agent.inbox?.nextTurn?.length===0;
      const edge=empty && !drained.has(agent);
      if (empty) drained.add(agent);
      else drained.delete(agent);
      send(agent.id,key,...(edge ? ['queue_empty'] : []));
    });
  }
  on('plugin-manager/changed',p=>publish(...(p.reason==='remove'?['plugin_remove']:[]),'plugin_change'));
  on('plugin-manager/operation',p=>{
    if(p.phase==='started') return publish('plugin_operation_start');
    if(p.phase!=='settled' && p.phase!=='unknown') return;
    const keys=['plugin_operation_end'];
    const applied=p.changed && ['applied','restart-required'].includes(p.application);
    if(p.stage==='install' && p.application==='failed') keys.unshift('plugin_install_error');
    else if(applied && p.stage==='install') keys.unshift('plugin_installed');
    else if(applied && p.stage==='enable' && typeof p.enabled==='boolean') keys.unshift(p.enabled?'plugin_enable':'plugin_disable');
    publish(...keys);
  });
  on('mcp-manager/status',(_,status)=>{
    const specific=mcp.get(status.state);
    publish(...(specific ? [specific] : []),'mcp_status');
  });
  // Waterfalls observe only: preserve return value, rejection and next() count.
  const first={prepend:true};
  on('im/message',(_,next)=>{ publish('im_receive');return next(); },first);
  on('im/publish',(_,next)=>{ publish('im_publish');return next(); },first);
  on('tools/pre-execute',(exec,next)=>{ send(exec.agent?.id,'tool_check');return next(); },first);
  on('tools/execute',(exec,next)=>{ send(exec.agent?.id,'tool_execute');return next(); },first);
  on('tools/post-execute',(exec,_,next)=>{ send(exec.agent?.id,'tool_post');return next(); },first);
  on('tools/result',(exec,result)=>{
    const key=result.isError && toolFailures.get(result.error?.info?.code);
    if(key) send(exec.agent?.id,key);
  });
  on('fs/delete-intent',(_,actor,next)=>{ send(actor?.agent?.id,'file_delete');return next(); },first);
  on('fs/write-intent',(_,actor,next)=>{
    const id=actor?.agent?.id, pending=next();
    Promise.resolve(pending).then(intent=>{
      if(intent?.kind==='createIfAbsent') send(id,'file_create');
    },()=>{}).catch(()=>{});
    return pending;
  },first);
}
