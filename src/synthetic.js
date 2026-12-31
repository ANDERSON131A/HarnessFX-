// Explicit aliases, not substring guesses: e.g. disconnected is not connected,
// and an approval rejection is not another request for approval. The actual
// starter cues stay self-mapped. Only bgm.* slots may select long tracks.
const classicAliases = new Map();
for (const [cue, aliases] of Object.entries({
  'bgm.thinking': 'bgm.loading bgm.goal',
  'bgm.waiting': 'bgm.idle bgm.retrying bgm.approval bgm.question bgm.offline bgm.error',
  'bgm.responding': '',
  'bgm.executing': `bgm.searching bgm.reading bgm.writing bgm.terminal bgm.compacting bgm.multiagent
    bgm.team bgm.image bgm.video bgm.computer bgm.job`,
  ambient: 'ambient.random ambient.activity',
  start: `agent_created agent_running agent_resumed model_request thinking_start message_send parallel_start
    test_start build_start image_start video_start audio_start todo_start plan_enter goal_start goal_resume
    goal_next_round job_start schedule_start session_create session_add command_start plugin_operation_start
    plugin_enable im_create ui_startup global_start`,
  search: `file_glob file_grep web_fetch x_search search_model_request session_title_generate ui_search`,
  read: `step_start agent_preset agent_long_running model_waiting thinking_tick tool_prepare model_change
    model_list_update provider_change model_slow message_queued message_claimed message_image message_file
    approval_policy permission_change sandbox_change tool_check tool_long_running tools_changed image_read
    web_provider_change cua_prepare subagent_catalog subagent_model_policy subagent_wait team_mode
    team_message_queued plan_exit timeline_priority job_long_running context_change request_header session_activity
    session_status session_unarchive directory_change workspace_root_change environment_change exec_host_change
    worktree_change command_change skill_change skill_load plugin_market_change mcp_status locale_change
    theme_change slots_change im_receive im_button im_check im_select im_reaction im_activity ui_click ui_hover
    ui_toggle_on ui_menu_open ui_menu_close ui_dialog_open ui_dialog_close ui_session_switch ui_tab_switch
    ui_sidebar_open ui_sidebar_close ui_settings_open ui_settings_close ui_input_focus ui_copy ui_copy_code
    ui_drag_enter ui_preview ui_thinking_open ui_thinking_close ui_tool_open ui_tool_close ui_focus ui_blur
    ui_hidden ui_visible global_busy user_inactive user_return`,
  write: `message_spliced message_steer file_edit file_create file_delete file_move file_patch workspace_changes
    git_commit git_push document_render document_convert spreadsheet_recalculate subagent_send subagent_descriptor
    team_task_create team_task_claim team_task_reassign team_task_delete todo_update todo_add todo_remove
    goal_create goal_edit schedule_create schedule_edit schedule_delete session_title session_archive
    session_delete session_saved action_card feedback message_feedback feedback_delete plugin_install
    plugin_update plugin_remove plugin_change settings_update im_stored im_publish ui_paste ui_attachment_add
    ui_attachment_remove`,
  shell: `tool_call tool_execute ptc_start powershell bash code_run package_install git_operation cua_submit`,
  result: `step_end thinking_end tool_ready model_finish queue_empty tool_post parallel_end ptc_end test_pass
    search_result cua_result team_task_ready team_message_delivered todo_complete job_end job_output
    compact_complete schedule_resume command_end skill_loaded plugin_operation_end plugin_installed config_reload
    hmr_reload ui_upload_complete progress_25 progress_50 progress_75`,
  agent: `subagent_start subagent_resume subagent_parallel subagent_provider_add team_join global_join`,
  agent_return: `agent_idle subagent_end subagent_complete subagent_report team_task_complete team_task_release
    global_idle`,
  retry: `retry_start retry_repeated team_task_reopen todo_reopen goal_pause schedule_pause reconnecting`,
  compact: 'compact_summary compact_prune image_offload worktree_cleanup context_50 context_75',
  approval: `agent_paused question approval_reminder question_reminder approval_multiple subagent_waiting
    context_90 context_95 token_warning reasoning_warning schedule_trigger mcp_auth signin_required
    background_approval background_question notification_group notification_repeat`,
  grant: 'question_answered waiting_cleared authorization_settled',
  offline: 'mcp_disconnected network_offline signed_out',
  online: 'agent_recovered mcp_connected connected network_online',
  complete: `complete_short complete_long complete_all retry_success deliverable build_complete image_complete
    video_complete audio_complete subagent_all_done team_all_complete todo_all_complete goal_complete job_complete
    job_all_complete schedule_complete background_complete global_complete progress_100`,
  error: `agent_error agent_stalled blocked max_tokens retry_failed model_timeout rate_limit quota_exceeded
    model_unavailable auth_failed approval_rejected approval_unavailable tool_error tool_denied tool_timeout
    test_fail search_error image_error video_error cua_error runtime_lost subagent_error goal_blocked goal_limit
    job_error compact_error schedule_error session_error plugin_install_error mcp_failed session_expired
    ui_upload_error background_error`,
  cancel: `agent_disposed turn_stopping cancel_parent cancel_hook cancel_disposed interrupted forked
    response_interrupted message_discarded approval_cancelled question_skipped tool_cancel subagent_cancel
    subagent_provider_remove team_leave job_cancel session_dispose session_remove session_stop plugin_disable
    im_reset ui_exit ui_toggle_off ui_backspace`,
  response: `first_token response_start typing response_block_end tool_stream system_message developer_message ui_typing`,
})) {
  for (const id of `${cue} ${aliases}`.trim().split(/\s+/)) classicAliases.set(id, cue);
}

export function classicCue(id) { return classicAliases.get(id) ?? null; }
export function isKeyStroke(id) { return id==='typing'||id==='ui_typing'; }

// Original motifs in D major pentatonic. Each number is a scale degree from D3;
// families share voicings so overlapping requests do not produce arbitrary glides.
const studioMotifs = {
  'bgm.thinking':[0,4,6,8], 'bgm.executing':[0,3,7,5], 'bgm.waiting':[0,3,6],
  'bgm.responding':[0,2,5,6], ambient:[0,3,8],
  start:[3,6], search:[6,8], read:[6], write:[4], shell:[2], result:[5],
  agent:[3,7], agent_return:[7,5], retry:[5,4], compact:[3], approval:[6,9],
  grant:[7,8], offline:[5,1], online:[3,5], complete:[5,7,10], error:[3,0],
  cancel:[4,2], response:[7],
};
const studioHz = degree => 440 * 2 ** ((-19 + 12*Math.floor(degree/5) + [0,2,4,7,9][degree%5])/12);

export function synthVoice(id) {
  const source = classicCue(id) ?? 'read';
  const bed = source.startsWith('bgm.') || source === 'ambient';
  const tick = /^(typing|thinking_tick|tool_stream|first_token|step_.*|session_activity|im_activity|ui_(typing|hover|backspace|click))$/.test(id);
  const ask = source === 'approval', bad = source === 'error' || source === 'offline';
  const good = source === 'complete' || source === 'grant';
  const cue = bed || bad || good || ask ? source : 'read'; // player's bus / alert priority
  const family = bed ? 'pad' : tick ? 'felt' : bad || source === 'cancel' ? 'cello'
    : good || ask || source === 'search' ? 'chime'
    : /^(agent|agent_return|start|online|retry)$/.test(source) ? 'keys' : 'wood';
  let hash = 2166136261;
  for (const ch of id) hash = Math.imul(hash ^ ch.charCodeAt(0),16777619) >>> 0;
  if(isKeyStroke(id))return {cue,hash,family:'mahjong',seconds:.084,gain:.115,cooldown:95,notes:[],sweep:0,tick:true};
  // A stable timbre per event, never a random pitch. Progress rises in steps.
  const degrees = id === 'progress_25' ? [3] : id === 'progress_75' ? [7] : studioMotifs[source];
  const notes = degrees.map(studioHz);
  const step = bed ? .32 : ask ? .145 : bad || good ? .105 : .066;
  const tail = tick ? .063 : bad || good || ask ? .34 : .16;
  return {cue,hash,hz:notes[0],notes,step,family,sweep:0,
    seconds:bed ? 2.4 : step*(notes.length-1) + tail + (hash%17)/1000,
    gain:bed ? .085 : tick ? .035 : bad || ask ? .26 : good ? .2 : .115,
    cooldown:bed ? 2500 : tick ? 300 : bad || ask ? 1000 : good ? 650 : 350,bed,tick,ask};
}

// Attack in seconds, decay over the note, then three partials. Upper partials
// decay faster than the body, like the contact transient of a struck tine.
const studioTimbres = {
  pad:   [.18,  .7,.24,.06,.01],
  felt:  [.004,  5,.13,.09,.02],
  wood:  [.005,  4,.26,.11,.06],
  keys:  [.009,  3,.32,.08,.03],
  chime: [.008,2.7,.13,.03,.16],
  cello: [.022,2.4,.36,.23,.04],
};

export function synthWav(v) {
  const rate=16000, n=Math.round(rate*v.seconds), bytes=new Uint8Array(44+n*2), view=new DataView(bytes.buffer);
  const tag=(p,s)=>{for(let i=0;i<s.length;i++)bytes[p+i]=s.charCodeAt(i)};
  const u16=(p,x)=>view.setUint16(p,x,true), u32=(p,x)=>view.setUint32(p,x,true);
  tag(0,'RIFF');u32(4,bytes.length-8);tag(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,1);
  u32(24,rate);u32(28,rate*2);u16(32,2);u16(34,16);tag(36,'data');u32(40,n*2);
  const [attack,decay,h2,h3,h4] = studioTimbres[v.family]??[];
  const brightness = .8 + (v.hash >>> 16)/163840;
  const mallet = v.family === 'felt' || v.family === 'wood';
  const mix = new Float32Array(n);
  if(v.family==='mahjong') {
    // Damped case, keycap and stem resonances: bottom-out, then a lighter return.
    let seed=v.hash;
    for(const [start,force,pitch] of [[0,1,1],[.0022,.27,.93],[.043,.46,1.23]]) {
      const offset=Math.round(start*rate), tune=pitch*(1+(v.hash%37)/1000);
      let noise=0;
      for(let i=offset;i<n;i++) {
        const t=(i-offset)/rate, p=2*Math.PI*t*tune;
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        noise+=.61*(seed/2147483648-1-noise);
        const thock=.43*Math.sin(294*p)*Math.exp(-129*t)+.65*Math.sin(684*p)*Math.exp(-194*t);
        const clack=.48*Math.sin(1172*p)*Math.exp(-245*t)+.32*Math.sin(2065*p)*Math.exp(-370*t);
        mix[i]+=force*Math.min(1,t*5200,(n-1-i)/90)*(thock+clack+noise*.86*Math.exp(-495*t));
      }
    }
  }
  let peak = 0;
  for (const [index,hz] of v.notes.entries()) {
    const start = Math.round(index*v.step*rate);
    const omega = 2*Math.PI*hz;
    const weight = v.bed && index === 0 ? 1.35 : 1;
    let seed = v.hash, contact = 0;
    for (let i=start;i<n;i++) {
      const t = (i-start)/rate, x = (i-start)/(n-1-start);
      const rise = Math.sin(Math.min(1,t/attack)*Math.PI/2)**2;
      const end = Math.min(1,(1-x)*(v.bed ? 2 : 4));
      const env = weight*rise*end*end*Math.exp(-decay*x);
      const p = omega*t;
      const partials = h2*Math.sin(2*p) + h3*Math.sin(3*p) + h4*Math.sin(4*p);
      let body = Math.sin(p) + brightness*Math.exp(-5*x)*partials;
      if (mallet && t<.04) {
        // Short, low-passed hammer contact. Taper to zero before the tonal tail.
        seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
        contact += .39*(seed/2147483648 - 1 - contact);
        body += (.55*contact + .16*Math.sin(2.68*p)) * (1 - t/.04)**3;
      }
      mix[i] += env*body;
    }
  }
  for (let i=0;i<n;i++) peak = Math.max(peak,Math.abs(mix[i]));
  const level = 22000/Math.max(peak,1); // headroom for simultaneous cues
  for (let i=0;i<n;i++) view.setInt16(44+i*2,Math.round(mix[i]*level),true);
  return bytes;
}

export function createSynthBank(ids) {
  const voices=new Map(ids.map(id=>[id,synthVoice(id)])), cache=new Map();
  return id=>{
    const voice=voices.get(id);
    if (!voice) return null;
    if (!cache.has(id)) {
      if (cache.size>=32) cache.delete(cache.keys().next().value);
      cache.set(id,{...voice,id,bytes:synthWav(voice)});
    }
    return cache.get(id);
  };
}
