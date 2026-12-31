// Snapshot of Cordis event names, not subscriptions. Optional providers may be inactive.
const nativeEvents = {
  Client: 'connection/reset locale/change slots/changed theme/change',
  Host: `agent-preset/selected agent/assistant-stream agent/created agent/disposed agent/error agent/inbox/claimed agent/inbox/discarded agent/inbox/inserted agent/paused agent/pre-step agent/request-finish agent/resumed agent/status agent/turn-stopping
api-session/activity api-session/added api-session/error api-session/removed api-session/status app-boot/config-reload approval/request authorization/settled auxiliary-model/changed commands/change compaction/summary-error connection/request credentials/record-updated credentials/reference-updated cua/operation-prepare cua/operation-submit deepseek-account/model-sign-in-required deepseek-account/session-expired deepseek-account/signed-out domain/changed exec-hosts/change forge/providers-changed forge/review-changed fs/delete-intent fs/edit-intent fs/observed fs/write-intent goal/activation-changed goal/changed hmr/change hmr/reload
im/activity im/button im/check im/message im/publish im/reaction im/resolve-chat im/select im/send-markdown im/session/created im/session/reset im/stored llm-pi-ai/request-headers llm/adapters-updated llm/models-updated llm/stream mcp-manager/status permission-presets/catalog-changed plugin-manager/changed plugin-manager/install-log plugin-manager/install-state plugin-manager/operation plugin-manager/update-state plugin-market/changed ptc-runtime/state-lost schedule/changed schedule/resolve-agent session-persistence/flush session-telemetry/record session/created session/disposed session/event session/flush settings/document-updated skills/change subagent/end subagent/provider-added subagent/provider-removed subagent/start system-prompt/assemble system-prompt/change timeline/installation timeline/priority tools/change tools/execute tools/post-execute tools/pre-execute tools/ptc-dispatch-log tools/result user-questions/request web/providers-changed webserver/authorize webserver/entry-url webserver/index-inject webserver/request webserver/upgrade working-directory/access workspace/session-activity workspace/session-archived workspace/session-deleted workspace/session-stop workspace/session-unarchiving worktree/cleanup worktree/session-changed`,
  Session: `turn/start turn/end step/start step/end user/message developer/message system/message assistant/message assistant/attempt tool/call tool/result request/header request/context session/end-seed agent/inbox/spliced model/selection agent-preset/selected action-cards/decision team/mode team/member team/task team/message/queued team/message/delivered workspace/changes working-directory/change workspace-root/change web/deepseek-search-llm-request approval/asked approval/decided approval/policy todo/write feedback/record image/offload compaction/start compaction/summary compaction/end compaction/prune subagent/model-selection-policy command/run command/done tool/ptc-dispatch-start tool/ptc-dispatch deliverables/presented goal/change job/registered job/settled llm/retry llm/retry-started feedback/message-put feedback/message-delete permission/preset plan/mode schedule/change session-log-deepseek/delivery-accepted sandbox/mode environment/change session/title-llm-request session/title subagent/catalog subagent/descriptor`,
  Stream: 'block-start reasoning-delta text-delta tool-call-delta block-end usage finish',
};
const boundaries = [15,28,46,57,68,83,98,146,165,179,186,198,206,220,229,249,259,275,291,301,338,364,381];
const directoryLabels = {
  'zh-TW': ['事件與音效','音效情境','原生介面','搜尋編號、名稱、ID 或來源','全部','已有音效鍵','無專屬音效鍵','推導','找不到相符項目','點選情境設定音效。「僅預設」可儲存與試聽，但尚未接入自動觸發。','工作週期 結束原因 思考與回覆 重試與異常 訊息佇列 授權與提問 工具週期 個別工具 子代理 團隊 待辦 計畫與目標 背景工作 上下文與用量 排程 工作區 指令與技能 插件與MCP 連線與系統 外部通訊 介面操作 背景與環境音 智慧通知'],
  'zh-CN': ['事件与音效','音效场景','原生接口','搜索编号、名称、ID 或来源','全部','已有音效键','无专属音效键','推导','没有匹配项','点击场景设置音效。“仅预设”可保存与试听，但尚未接入自动触发。','工作周期 结束原因 思考与回复 重试与异常 消息队列 授权与提问 工具周期 单个工具 子代理 团队 待办 计划与目标 后台任务 上下文与用量 定时任务 工作区 指令与技能 插件与MCP 连接与系统 外部通信 界面操作 背景与环境音 智能通知'],
  en: ['Event sounds','Sound slots','Native interfaces','Search number, ID or source','All','Cue defined','No dedicated cue','Derived','No matches','Select a slot to edit. Preset-only slots support saving and preview, not automatic triggers.','Lifecycle Outcomes Response Retries Inbox Approvals Tools Operations Subagents Teams Todo Goals Jobs Context Schedule Workspace Commands Plugins System IM UI Background Notifications'],
};

const editorLabels = {
  'zh-TW':['可觸發','僅預設','已自訂','維持原樣','靜音','音效','音量','冷卻時間 (ms)','試聽','重置','請先選擇音效','僅供查閱 · 介面是否可用取決於已啟用的模組。'],
  'zh-CN':['可触发','仅预设','已自定义','保持原样','静音','音效','音量','冷却时间 (ms)','试听','重置','请先选择音效','仅供查看 · 接口是否可用取决于已启用的模块。'],
  en:['Connected','Preset only','Customized','Keep original','Mute','Sound','Volume','Cooldown (ms)','Preview','Reset','Select a sound first','Reference only · Available interfaces depend on enabled modules.'],
};
const originalEventRule = {cue:'default',gain:1,cooldown:0};
const customizedEvent = rule => !!rule && (rule.cue!=='default' || rule.gain!==1 || rule.cooldown!==0);

function directoryRows(slots, cues) {
  const entries = slots.map(([number,id,label,source]) => ({number,id,label,source:source.replace(/^~/,''),derived:source.startsWith('~'),defined:cues.includes(id),group:boundaries.findIndex(end => +number <= end)}));
  const api = Object.entries(nativeEvents).flatMap(([group,names]) => names.split(/\s+/).map(id => ({id,group})));
  return [entries,api];
}

function EventDirectory({lang,routing,saveNotice}) {
  const [title,slots,interfaces,search,all,defined,reserved,derived,empty,notice,categories] = directoryLabels[lang] || directoryLabels['zh-TW'];
  const [live,preset,custom,original,mute,sound,volume,cooldown,preview,reset,selectCue,reference] = editorLabels[lang] || editorLabels['zh-TW'];
  const [selected,setSelected] = React.useState(null);
  const [autoLabel,synthLabel,hint]=lang==='en' ? ['Extend built-in sounds','Synthesized for this event','Adds sounds to connected events. Custom assignments and mutes take priority.'] : lang==='zh-CN' ? ['扩展内置音效','专属合成音','为已接入的事件补音，保留自定义与静音。'] : ['擴充內建音效','專屬合成音','為已接入的事件補音，保留自訂與靜音。'];
  const [query,setQuery] = React.useState('');
  const [mode,setMode] = React.useState(0);
  const [filter,setFilter] = React.useState(0);
  const [expanded,setExpanded] = React.useState(false);
  const rows = eventIndex[mode];
  const labels = categories.split(' ');
  const term = query.trim().toLowerCase();
  const groups = new Map();
  let count = 0;
  if (expanded) for (const row of rows) {
    const name = mode ? row.group : labels[row.group];
    if (!mode && filter && ![true,row.defined,!row.defined,row.derived,routing?.supported.has(row.id),!routing?.supported.has(row.id),customizedEvent(routing?.rules[row.id])][filter]) continue;
    if (term && ![row.number,row.id,row.label,row.source,name].join(' ').toLowerCase().includes(term)) continue;
    if (!groups.has(name)) groups.set(name,[]);
    groups.get(name).push(row); count++;
  }
  const flex = {display:'flex',flexWrap:'wrap',alignItems:'center',gap:6};
  const line = '1px solid color-mix(in srgb, currentColor 15%, transparent)';
  const control = {color:'inherit',background:'transparent',padding:6,border:line,borderRadius:6,minWidth:0};
  const summary = {cursor:'pointer',padding:'7px 0',fontWeight:600};
  function slotRow(r) {
    if (mode) return h('div',{key:r.id,style:{borderTop:line,padding:7}},h('code',null,r.id));
    const rule = routing?.rules[r.id] || originalEventRule;
    const changed = customizedEvent(rule);
    const active = routing?.supported.has(r.id);
    const editing = selected===r.id;
    const update = patch => routing.change(r.id,{...rule,...patch});
    const cue = rule.cue==='default' ? (r.defined ? r.id : routing?.classic && !isKeyStroke(r.id) ? classicCue(r.id) : 'synth') : rule.cue;
    const playable = !!routing?.canPreview && rule.gain>0 && (cue==='synth' || CUES.includes(cue));
    const muted = rule.cue==='mute';
    const label = lang==='en' ? r.id.replace(/[_.]/g,' ') : r.label;
    const optionStyle = {background:'Canvas',color:'CanvasText'};
    return h('div',{key:r.id,style:{borderTop:line,padding:'4px 0'}},
      h('button',{type:'button','aria-expanded':editing,onClick:()=>setSelected(editing?null:r.id),
        style:{...flex,textAlign:'start',background:editing?'color-mix(in srgb, currentColor 6%, transparent)':'transparent',border:0,borderRadius:6,color:'inherit',font:'inherit',cursor:'pointer',width:'100%',padding:6}},
        h('span',{style:{flex:'1 1 165px',minWidth:0}},editing?'▾ ':'▸ ',r.number,' · ',label,
          h('small',{style:{display:'block',opacity:.74,overflowWrap:'anywhere'}},r.id,' · ',r.derived?`${derived}: `:'',r.source)),
        h('small',{style:{marginLeft:'auto',opacity:active?1:.7}},changed?`${muted?mute:rule.cue==='default'?custom:rule.cue} · `:'',active?live:preset)),
      editing && routing && h('div',{style:{display:'grid',gap:10,padding:'10px 6px',gridTemplateColumns:'minmax(0,1fr)'}},
        h('label',{style:flex},sound,h('select',{value:rule.cue,style:{...control,flex:1},onChange:e=>update({cue:e.target.value})},
          ['default','synth','mute',...CUES].map(id=>{
            if(id==='synth')return h('option',{key:id,value:id,style:optionStyle},synthLabel);
            const name = lang==='en' ? id : eventIndex[0].find(x=>x.id===id)?.label;
            return h('option',{key:id,value:id,style:optionStyle},id==='default'?original:id==='mute'?mute:name && name!==id?`${name} · ${id}`:id);
          }))),
        h('label',{style:flex},volume,h('input',{type:'range',min:0,max:100,step:1,disabled:muted,style:{flex:1,minWidth:40},value:Math.round(rule.gain*100),onChange:e=>update({gain:+e.target.value/100})}),`${Math.round(rule.gain*100)}%`),
        h('label',{style:flex},cooldown,h('input',{type:'number',min:0,max:60000,step:1,disabled:muted,style:{...control,width:90},value:rule.cooldown,onChange:e=>update({cooldown:Math.max(0,Math.min(60000,Math.round(+e.target.value)||0))})})),
        h('div',{style:flex},h('button',{type:'button',disabled:!playable,style:palette(false),onClick:()=>playable && routing.preview(cue,rule.gain,r.id)},cue==='synth'?`${preview} · ${synthLabel}`:preview),
          cue!=='synth' && h('button',{type:'button',disabled:!playable,style:palette(false),onClick:()=>playable&&routing.preview('synth',rule.gain,r.id)},`${preview} · ${synthLabel}`),
          h('button',{type:'button',disabled:!changed,style:palette(false),onClick:()=>routing.change(r.id,{...originalEventRule})},reset),
          !playable && !muted && h('small',null,selectCue))));
  }
  return h('details',{style:{width:'100%',minWidth:0,borderTop:line},onToggle:e=>setExpanded(e.currentTarget.open)},
    h('summary',{style:summary},title,' · ',eventIndex[0].length),
    expanded && h('div',{style:{display:'grid',gridTemplateColumns:'minmax(0,1fr)',gap:9,paddingBottom:10}},
      h('small',null,mode?reference:notice),
      !mode && routing && h('div',{style:flex},h('button',{type:'button','aria-pressed':!!routing.expanded,style:palette(routing.expanded),onClick:routing.toggle},`${autoLabel} · ${routing.expanded?'ON':'OFF'}`),h('small',null,hint)),
      !mode && saveNotice && h('small',{role:'status'},saveNotice),
      h('div',{style:flex},[slots,interfaces].map((text,i)=>h('button',{key:i,type:'button',style:palette(mode===i),'aria-pressed':mode===i,onClick:()=>setMode(i)},`${text} · ${eventIndex[i].length}`))),
      h('div',{style:flex},h('input',{type:'search',value:query,placeholder:search,'aria-label':search,onChange:e=>setQuery(e.target.value),style:{...control,flex:'1 1 170px'}}),
        !mode && h('select',{style:control,'aria-label':slots,value:filter,onChange:e=>setFilter(+e.target.value)},[all,defined,reserved,derived,live,preset,custom].map((text,i)=>h('option',{key:i,value:i,style:{background:'Canvas',color:'CanvasText'}},text))),
        h('small',{'aria-live':'polite'},`${count} / ${rows.length}`)),
      h('div',{style:{maxHeight:'48vh',overflowY:'auto',overscrollBehavior:'contain',overflowWrap:'anywhere'}},
        !count && h('small',null,empty),
        [...groups].map(([name,list])=>h('details',{key:`${mode}:${name}:${!!term}:${filter}`,open:term || filter ? true : undefined,style:{borderTop:line}},
          h('summary',{style:summary},`${name} · ${list.length}`),
          list.map(slotRow))))));
}
