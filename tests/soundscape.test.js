import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSoundscape,soundscapeIds} from '../src/soundscape.js';
import {createEventRules} from '../src/rules.js';

function fixture() {
  let time = 0;
  const sc = createSoundscape({now:()=>time,rng:()=>0});
  const seen = new Set();
  const mark = ids => { for (const key of ids) seen.add(key); return ids; };
  const event = (id,ids,type,data={},base) => mark(sc.event(id,ids,{focused:'a',event:type && {type,data},base}));
  const start = id => event(id,['start'],'turn/start',{},'start');
  const end = (id,base='complete') => event(id,[base],'turn/end',{},base);
  const tick = (delta,opts) => {time += delta;return mark(sc.tick(opts));};
  const bg = (name,phase='thinking',id='a') => {
    const key = sc.detail(id,phase);
    assert.equal(key,'bgm.'+name); seen.add(key);
  };
  return {sc,event,start,end,tick,bg,seen};
}

test('all declared IDs exist; deriving IDs, timers and state detail makes each one reachable',()=>{
  const available = new Set(['a','b','c'].flatMap(part=>readFileSync(new URL(`../src/slots-${part}.txt`,import.meta.url),'utf8').trim().split(/\r?\n/).map(row=>row.split(/\s+/)[1])));
  const {start,end,event,tick,bg,seen} = fixture();
  bg('idle',null); start('a'); start('b'); start('c'); bg('thinking'); bg('executing','executing');
  event('a',['agent_paused']); bg('waiting'); event('a',['agent_resumed']);
  event('a',['model_request','model_waiting']); bg('loading'); tick(15000);
  event('a',['first_token','response_start']); bg('responding'); event('a',['model_finish']);
  event('a',['retry']); bg('retrying');
  for(const [key,mode] of [['file_glob','searching'],['read','reading'],['file_edit','writing'],['powershell','terminal'],['image_start','image'],['video_start','video'],['cua_submit','computer']]) {
    event('a',[key,'shell'],'tool/call',{callId:key}); bg(mode,'executing');
    if(key==='file_glob') tick(30000);
    event('a',['result'],'tool/result',{message:{toolCallId:key}});
  }
  event('a',['compact'],'compaction/start',{compactionId:'cc'}); bg('compacting','waiting');
  event('a',['compact_complete'],'compaction/end',{compactionId:'cc'});
  event('a',['subagent_start']); bg('multiagent'); event('a',['subagent_end']);
  event('a',['team_mode'],'team/mode',{enabled:true}); bg('team'); event('a',['team_mode'],'team/mode',{enabled:false});
  event('a',['goal_start']); bg('goal'); event('a',['goal_complete']);
  event('a',['job_start'],'job/registered',{jobId:'j'}); bg('job');
  tick(30000); tick(120000); event('a',['thinking_tick']);
  event('a',['agent_error']); bg('error');
  event('b',['approval'],'approval/asked',{id:'pending'}); bg('approval','waiting','b');
  event('c',['question','agent_paused']); bg('question','thinking','c'); tick(30000);
  end('b'); end('a'); end('c'); start('b'); end('b','error');
  event(null,['network_offline']); bg('offline'); event(null,['network_online']);
  assert.deepEqual(soundscapeIds.filter(k=>!available.has(k) || !seen.has(k)),[]);
});

test('preserve base, mute and explicit rule precedence without adding additional voices',()=>{
  const {event,start,end} = fixture();
  const rules = createEventRules([...soundscapeIds,'complete','start'],['complete','start','grant']);
  const first = start('a');
  assert.equal(rules.resolve(first,'start',true).cue,'start');
  start('b'); end('a');
  const ids = end('b');
  assert.equal(ids[0],'complete');
  assert(ids.includes('background_complete') && ids.includes('notification_group') && ids.includes('global_complete'));
  rules.set('global_complete',{cue:'grant',gain:0.5,cooldown:0});
  assert.deepEqual(rules.resolve(ids,'complete',true),{cue:'grant',gain:0.5});
  rules.set('complete',{cue:'mute',gain:1,cooldown:0});
  assert.equal(rules.resolve(ids,'complete',true),null);
  assert.deepEqual(event(null,['approval_reminder','approval']),['approval_reminder','approval','notification_repeat']);
});

test('cancelled or missing peers cannot imply successful completion; roster sync is silent',()=>{
  const {sc,start,end} = fixture();
  start('a'); start('b'); end('a','cancel');
  assert(!end('b').includes('global_complete'));
  start('a'); start('b'); sc.forget('b');
  assert(!end('a').includes('global_complete'));
  sc.sync('b',true);
  assert(start('a').includes('global_join'));
  assert(!end('a').includes('global_idle'));
  sc.sync('b',false);
  assert(start('a').includes('global_start'));
  assert(end('a').includes('complete_all'));
  assert(!end('a').includes('complete_all'));
  assert(!sc.pending());
});

test('waiting never stalls; foreground filtering, reminder cadence and teardown',()=>{
  const {sc,start,event,tick,end} = fixture();
  start('b'); event('b',['question','agent_paused']);
  assert.deepEqual(tick(30000,{mode:'focused',focused:'a'}),[]);
  assert.deepEqual(tick(60000,{mode:'active',focused:'a'}),['question_reminder','notification_repeat']);
  assert.deepEqual(tick(1000),[]);
  event('b',['question_answered','agent_resumed']);
  assert(!tick(100).includes('agent_stalled'));
  event('b',['approval'],'approval/asked',{id:'x'});
  assert.deepEqual(tick(150000),[]);
  event('b',['approval_rejected'],'approval/decided',{id:'x'});
  assert(tick(45000).includes('agent_stalled'));
  assert(!tick(1000).includes('agent_stalled'));
  assert(event('b',['thinking_start']).includes('agent_recovered'));
  assert(!event('b',['thinking_tick']).includes('agent_recovered'));
  end('b'); assert.deepEqual(tick(60000),[]);
  start('a'); event('a',['model_waiting']); sc.reset();
  assert(!sc.pending()); assert.deepEqual(tick(150000),[]);
});

test('stale paired frames cannot mutate timers; fallback questions end with tool results',()=>{
  const {sc,start,event,tick,bg} = fixture();
  start('a');
  for (const type of ['approval/asked','tool/call','turn/end']) {
    assert.deepEqual(sc.event('a',['read'],{event:{type,data:{id:'bad',callId:'bad'}},accepted:false}),[]);
    bg('thinking');
  }
  event('a',['question','shell'],'tool/call',{callId:'q'}); bg('question','executing');
  assert(tick(30000).includes('question_reminder'));
  event('a',['result'],'tool/result',{message:{toolCallId:'q'}}); bg('thinking');
  assert(!tick(30000).includes('question_reminder'));
});

test('parallel tasks retain the exact detail and timer for each independent call',()=>{
  const {sc,start,event,tick,bg,end} = fixture();
  start('a');
  event('a',['file_edit'],'tool/call',{callId:'first'}); tick(10000);
  event('a',['read'],'tool/call',{callId:'second'}); bg('reading','executing');
  event('a',['result'],'tool/result',{message:{toolCallId:'second'}}); bg('writing','executing');
  assert(tick(20000).includes('tool_long_running'));
  assert(!tick(5000).includes('tool_long_running'));
  event('a',['job_start'],'job/registered',{jobId:'j'}); end('a');
  assert(sc.pending()); assert.deepEqual(tick(120000),['job_long_running']);
  event('a',['job_end'],'job/settled',{jobId:'j'}); assert(!sc.pending());
});
