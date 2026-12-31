import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { supportedEvents, eventCandidates, createFrameRouter } from '../src/event-routing.js';
import { createSessionState } from '../src/session-state.js';
import { createEventRules } from '../src/rules.js';
import { CUES } from '../src/pack.js';
const slots = new Set(['a','b','c'].flatMap(key => readFileSync(new URL(`../src/slots-${key}.txt`,import.meta.url),'utf8').trim().split(/\r?\n/).map(line=>line.split(' ')[1])));
for (const id of supportedEvents) assert(slots.has(id),id);
for (const id of CUES) assert.equal(supportedEvents.has(id), !/^(bgm\.|ambient$|offline$|online$)/.test(id),id);
const cases = [
  ['approval/asked',{},null,[]], ['approval/decided',{outcome:'rejected'},'error',['approval_rejected','error']],
  ['tool/call',{name:'edit'},'write',['file_edit','tool_call','write']],
  ['tool/call',{name:'__proto__'},'shell',['tool_call','shell']],
  ['tool/call',{name:'edit'},null,[]], ['tool/result',{message:{isError:true}},'error',['tool_error','error']],
  ['turn/end',{reason:{kind:'blocked'}},'error',['blocked','error']],
  ['turn/end',{reason:{kind:'aborted',reason:{kind:'parent'}}},'cancel',['cancel_parent','cancel']],
  ['turn/end',{reason:{kind:'blocked'}},null,[]], ['job/settled',{status:'killed'},null,['job_cancel','job_end']],
  ['team/task',{task:{status:'completed'}},null,['team_task_complete']], ['todo/write',{},null,['todo_update']],
  ['goal/change',{operation:'block'},null,['goal_blocked']], ['step/start',{},null,['step_start']],
  ['user/message',{source:{kind:'user'},content:[{type:'image'},{type:'file'}]},null,['message_image','message_file','message_send']],
  ['user/message',{source:{kind:'goal'}},null,['goal_next_round']],
  ['compaction/end',{},'result',['compact_complete','result']],
  ['llm/retry',{retry:2,failure:{status:429}},null,['rate_limit','retry_repeated','retry']],
  ['llm/retry-started',{},null,['retry_start']], ['constructor',{},null,[]], ['unknown',{},'start',['start']],
];
for (const [type,data,base,expected] of cases) {
  const actual = eventCandidates({type,data},base);
  assert.deepEqual(actual,expected,type);
  for (const id of actual) assert(supportedEvents.has(id),id);
}
console.log(`${cases.length} routing cases passed; ${supportedEvents.size} supported event IDs`);

let checked = 0;
const seen = new Set();
function session() {
  const route = createFrameRouter(), state = createSessionState();
  let seq = 0;
  function feed(type,data,time) {
    const frame = {seq:seq++,type,data,time};
    const {cue,accepted} = state.accept(frame);
    const ids = route(frame,cue,accepted);
    assert.equal(ids.length,new Set(ids).size);
    for (const id of ids) { assert(supportedEvents.has(id),id); seen.add(id); }
    checked++;
    return ids;
  }
  return {
    feed,
    start: (turn=1,time=1000)=>feed('turn/start',{turn},time),
    end: (kind='completed',time=30000,turn=1)=>feed('turn/end',{turn,reason:{kind}},time),
    call: (name,args={},callId='a')=>feed('tool/call',{turn:1,name,arguments:JSON.stringify(args),callId}),
    result: (text='ok',isError=false,toolCallId='a')=>feed('tool/result',{turn:1,message:{toolCallId,isError,content:[{type:'text',text}]}}),
  };
}

{
  const a=session(), b=session();
  a.start(); b.start();
  assert.deepEqual(a.call('image_generate'),['image_start','tool_call','shell']);
  assert.deepEqual(a.call('image_generate'),[]); // duplicate call rejected by state
  assert.deepEqual(a.call('web_search',{},'b'),['parallel_start','tool_call','search']);
  b.call('video_generate');
  assert.deepEqual(a.result('ok',false,'b'),['search_result','parallel_end','result']);
  assert.deepEqual(b.result('no',true),['video_error','tool_error','error']);
  assert.deepEqual(a.result(),['image_complete','result']);
  assert.deepEqual(a.result(),[]);
  for (const [name,id,errorId] of [
    ['video_generate','video_complete','video_error'],['image_generate','image_complete','image_error'],
    ['cua_run_code','cua_result','cua_error'],['web_fetch','search_result','search_error'],
    ['job_output','job_output'],['skill','skill_loaded'],['generate_audio','audio_complete'],
  ]) {
    a.call(name); assert.deepEqual(a.result(),[id,'result']);
    a.call(name); assert.deepEqual(a.result('',true),[...(errorId?[errorId]:[]),'tool_error','error']);
  }
  assert.deepEqual(a.call('apply_patch',{input:'*** Begin Patch\n*** Update File: a\n*** Move to: b\n*** End Patch'}),['file_move','file_patch','tool_call','write']);
  a.result();
  assert.deepEqual(a.call('apply_patch',{input:'+*** Move to: not-an-instruction'}),['file_patch','tool_call','write']);
  a.result();
  for(const [command,special] of [['npm test','test_start'],['node --test tests/x.js','test_start'],['cargo test','test_start'],['npm run build','build_start'],['git -C ./source commit -m test','git_commit'],['git push origin main','git_push'],['git log','git_operation'],['pip install xyz','package_install'],['echo npm test','powershell'],['npm test || true','powershell']]) {
    assert.equal(a.call('pwsh',{command})[0],special);
    assert.deepEqual(a.result(),special==='test_start'?['test_pass','result']:special==='build_start'?['build_complete','result']:['result']);
  }
  a.call('bash',{command:'npm test'}); assert.deepEqual(a.result('fail\n[exit code: 1]'),['test_fail','result']);
  a.call('pwsh',{command:'npm test'}); assert.deepEqual(a.result('[still running after 300ms; moved to background job j1]'),['result']);
  a.call('bash',{command:'npm test',run_in_background:true}); assert.deepEqual(a.result('background'),['result']);
  a.call('pwsh',{command:'npm run build'}); assert.deepEqual(a.result('build\n[exit code: -1]'),['result']);
  assert.deepEqual(a.feed('tool/call',{turn:1,name:'pwsh',callId:'a',arguments:'!'}),['powershell','tool_call','shell']);
  a.end(); a.start(2);
  assert.deepEqual(a.feed('tool/call',{turn:2,name:'pwsh',callId:'b'}),['powershell','tool_call','shell']);
  assert.deepEqual(a.feed('tool/result',{turn:1,message:{toolCallId:'b'}}),[]);
}
{
  const {start,call,result,feed,end}=session(); start();
  for(const [name,args,id] of [
    ['schedule_create',{},'schedule_create'], ['schedule_edit',{action:'delete'},'schedule_delete'],
    ['schedule_edit',{action:'update',active:false},'schedule_pause'],['schedule_edit',{action:'update',active:true},'schedule_resume'],
    ['schedule_edit',{action:'update',title:'ignored'},'schedule_edit'],
  ]) {
    call(name,args); assert.deepEqual(result(JSON.stringify({id:'a',...(args.action==='delete'?{deleted:true}:{scheduledAt:'2026-01-01'})})),[id,'result']);
    call(name,args); assert.deepEqual(result('{"id":"a","code":"schedule_conflict"}'),['result']);
    call(name,args); assert.deepEqual(result('not json'),['result']);
  }
  assert.deepEqual(feed('user/message',{source:{kind:'schedule'}}),['schedule_start','schedule_trigger']);
  assert.deepEqual(end(),['schedule_complete','complete']);
  start(2); feed('user/message',{source:{kind:'schedule'}});
  assert.deepEqual(end('error',30000,2),['schedule_error','error']);
  start(3); assert.deepEqual(end('completed',11000,3),['complete_short','complete']);
  start(4); assert.deepEqual(end('completed',61000,4),['complete_long','complete']);
  start(5); assert.deepEqual(end('completed',800,5),['complete']);
}
{
  const {feed,start}=session(); start();
  assert.deepEqual(feed('approval/asked',{id:'1'}),[]);
  assert.deepEqual(feed('approval/asked',{id:'1'}),[]);
  assert.deepEqual(feed('approval/asked',{id:'2'}),['approval_multiple']);
  assert.deepEqual(feed('approval/asked',{id:'3'}),[]);
  assert.deepEqual(feed('llm/retry-started',{}),['retry_start']);
  assert.deepEqual(feed('llm/retry',{failure:{status:504}}),['retry_failed','model_timeout','retry']);
  feed('llm/retry-started',{});
  assert.deepEqual(feed('assistant/message',{turn:1}),['retry_success']);
  feed('request/context',{contextWindow:10000});
  const meter = inputTokens=>feed('assistant/message',{turn:1,usage:{inputTokens,outputTokens:8192,reasoningTokens:4096}});
  assert.deepEqual(meter(5010),['context_50','token_warning','reasoning_warning']);
  assert.deepEqual(meter(5100),[]);
  assert.deepEqual(meter(9500),['context_95','context_90','context_75']);
  assert.deepEqual(meter(9999),[]);
  feed('request/context',{contextWindow:0}); assert.deepEqual(meter(9999),[]);
  feed('job/registered',{jobId:'1'}); feed('job/registered',{jobId:'2'});
  assert.deepEqual(feed('job/settled',{jobId:'1',status:'failed'}),['job_error','job_end']);
  assert.deepEqual(feed('job/settled',{jobId:'2',status:'completed'}),['job_complete','job_end','job_all_complete']);
  assert.deepEqual(feed('job/settled',{jobId:'3',status:'completed'}),['job_complete','job_end']);
}
{
  const {feed}=session();
  const todo = (...statuses) => feed('todo/write',{todos:statuses.map(status=>({status}))});
  const p='pending',i='in_progress',d='completed';
  assert.deepEqual(todo(i,p,p,p),['todo_start','todo_add','todo_update']);
  assert.deepEqual(todo(d,i,p,p),['progress_25','todo_complete','todo_update']);
  assert.deepEqual(todo(d,d,d,p),['progress_75','progress_50','todo_complete','todo_update']);
  assert.deepEqual(todo(d,d,d,p),['todo_update']);
  const all = todo(d,d,d,d);
  assert.deepEqual(all,['todo_all_complete','progress_100','todo_complete','todo_update']);
  const rules=createEventRules([...slots],CUES);
  rules.set('progress_100',{cue:'mute',gain:1,cooldown:0});
  assert.equal(rules.resolve(all,null,true),null); // explicit rule beats auto default
  assert.deepEqual(todo(d,d,d,i),['todo_reopen','todo_start','todo_update']);
  assert.deepEqual(todo(d,d),['todo_remove','todo_update']); // deleting work does not complete it
  assert.deepEqual(todo(),['todo_remove','todo_update']);
  feed('team/mode',{enabled:true});
  assert.deepEqual(feed('subagent/catalog',{mode:'continuable'}),['team_join','subagent_catalog']);
  const message={source:{kind:'agent-message'}};
  assert.deepEqual(feed('agent/inbox/spliced',{inserted:[message]}),['team_message_queued','message_spliced']);
  assert.deepEqual(feed('user/message',message),['team_message_delivered']);
  assert.deepEqual(feed('team/mode',{enabled:false}),['team_leave','team_mode']);
  assert.deepEqual(feed('user/message',message),[]);
  const task=(id,revision,status,ownerId,blockedBy=[])=>feed('team/task',{task:{id,revision,status,ownerId,blockedBy}});
  assert.deepEqual(task('a',1,p),['team_task_create']);
  task('b',1,p,null,['a']);
  assert.deepEqual(task('a',2,i,'alpha'),['team_task_claim']);
  assert.deepEqual(task('a',3,i,'beta'),['team_task_reassign']);
  assert.deepEqual(task('a',4,p),['team_task_release']);
  task('a',5,i,'alpha');
  assert.deepEqual(task('a',6,d,'alpha'),['team_task_ready','team_task_complete']);
  task('b',2,i,'beta',['a']);
  assert.deepEqual(task('b',3,d,'beta',['a']),['team_all_complete','team_task_complete']);
  assert.deepEqual(task('b',4,p,null,['a']),['team_task_reopen']);
}
// Every advertised routing ID must have an example beyond set membership.
// The reminder owns the first 'approval' cue and is tested separately.
{
  const {feed,start,end,call,result}=session();
  start();
  for (const type of [
    'agent-preset/selected','step/start','step/end','model/selection','agent/inbox/spliced',
    'system/message','developer/message','approval/policy','permission/preset','sandbox/mode',
    'tool/ptc-dispatch-start','tool/ptc-dispatch','workspace/changes','deliverables/presented',
    'web/deepseek-search-llm-request','subagent/catalog','subagent/descriptor','subagent/model-selection-policy',
    'team/mode','job/registered','compaction/summary','compaction/prune','image/offload','request/context',
    'session/title','session/title-llm-request','working-directory/change','workspace-root/change',
    'environment/change','command/run','command/done','action-cards/decision','feedback/record',
    'feedback/message-put','feedback/message-delete',
  ]) assert(feed(type,{}).length,type);
  for (const name of ['edit','read','write','glob','grep','read_image','x_search','document_render',
    'document_convert','document_recalculate','ask_user_question','subagent','wait_agent','send_message']) {
    call(name); result();
  }
  for (const outcome of ['allowed-once','rejected','cancelled','unavailable']) {
    feed('approval/asked',{id:'a'}); feed('approval/decided',{id:'a',outcome});
  }
  for (const error of [true,false]) {
    feed('compaction/start',{compactionId:'a'}); feed('compaction/end',{compactionId:'a',error});
  }
  feed('assistant/message',{turn:1,step:1,interrupted:true,message:{content:[{type:'text',text:'ok'}]}});
  feed('team/task',{task:{id:'a',revision:2,status:'deleted',blockedBy:[]}});
  feed('job/settled',{status:'killed'});
  feed('request/header',{reason:'series'});
  feed('user/message',{source:{kind:'user'},content:[{type:'image'},{type:'file'}]});
  feed('user/message',{source:{kind:'goal'}});
  for (const active of [true,false]) feed('plan/mode',{active});
  for (const operation of ['create','edit','pause','resume','block','complete']) feed('goal/change',{operation});
  for (const status of [401,429]) feed('llm/retry',{retry:2,failure:{status}});
  end('interrupted'); start(2); end('forked',30000,2); start(3); end('blocked',30000,3); start(4); end('max-tokens',30000,4);
  let turn=4;
  for (const kind of ['user','parent','hook','disposed']) {
    start(++turn); feed('turn/end',{turn,reason:{kind:'aborted',reason:{kind}}});
  }
}
assert.deepEqual([...supportedEvents].filter(id=>!seen.has(id)),['approval']);
console.log(`PASS ${checked} frame checks, ${seen.size} distinct cue candidates across isolated sessions, approval via reminder`);
