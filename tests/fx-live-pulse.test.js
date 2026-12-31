import assert from 'node:assert/strict';
import test from 'node:test';
import { listenLive, liveIds } from '../src/live-host.js';
import { createLiveClient } from '../src/live-client.js';

function fixtures() {
  const handlers = new Map(), events=[];
  let time=0;
  const agent={id:'a'};
  const ctx={on(name,fn) {
    assert(!handlers.has(name),name);
    handlers.set(name,fn);
    return ()=>handlers.delete(name);
  }};
  const dispose=listenLive(ctx,(id,ids,metrics)=>{
    assert(ids.every(key=>liveIds.includes(key)));
    events.push({id,ids,metrics});
  },()=>time);
  const fire=(name,...args)=>handlers.get(name)(...args);
  return {fire,events,agent,dispose,tick:ms=>time+=ms};
}

test('per-attempt usage takes precedence over proxy; no text or stale frames sent',()=>{
  const {fire,events,agent,dispose,tick}=fixtures();
  const frame=(type,index,chunk,attemptId='a')=>fire('agent/assistant-stream',{agent,frame:{type,attemptId,index,chunk}});
  frame('start');
  tick(100); frame('chunk',0,{type:'text-delta',text:'secret'});
  tick(150); frame('chunk',1,{type:'text-delta',text:'甲字'});
  assert.deepEqual(events.at(-1).metrics,{estimatedTps:12});
  tick(250); frame('chunk',2,{type:'usage',usage:{outputTokens:23,inputTokens:200,secret:'secret'}});
  assert.deepEqual(events.at(-1),{id:'a',ids:[],metrics:{tps:46}});
  tick(500); frame('chunk',3,{type:'usage',usage:{outputTokens:36}});
  assert.deepEqual(events.at(-1).metrics,{tps:36});
  const n=events.length;
  frame('chunk',4,{type:'usage',usage:{outputTokens:36}});
  frame('chunk',5,{type:'usage',usage:{outputTokens:-1}});
  frame('chunk',6,{type:'usage',usage:{outputTokens:999}},'wrong');
  assert.equal(events.length,n);
  frame('chunk',7,{type:'finish',reason:{kind:'error',failure:{status:402,message:'secret'}}});
  assert.deepEqual(events.at(-1).ids,['quota_exceeded']);
  frame('end');frame('start',0,undefined,'new');
  tick(200); frame('chunk',0,{type:'usage',usage:{outputTokens:2}},'new');
  assert.deepEqual(events.at(-1).metrics,{tps:10});
  frame('chunk',1,{type:'finish',reason:{kind:'error',failure:{status:503}}},'new');
  assert.deepEqual(events.at(-1).ids,['model_unavailable']);
  assert(!JSON.stringify(events).includes('secret'));
  dispose();
});

test('child counts and parent attribution survive nested activity and reactivation',()=>{
  const {fire,events,agent,dispose}=fixtures();
  const run=(id,runId=id,parentSessionId='a')=>({id,runId,parentSessionId,stopReason:'completed'});
  fire('subagent/start',run('b'));fire('subagent/start',run('b'));
  fire('subagent/start',run('c'));
  assert.equal(events.length,2);
  assert.deepEqual(events.at(-1),{id:'a',ids:['subagent_start','subagent_parallel'],metrics:{agents:2}});
  fire('subagent/start',run('d','nested','b'));
  fire('agent/paused',{agent:{id:'b'},id:'pause'});
  assert.equal(events.at(-1).id,'a'); assert.deepEqual(events.at(-1).ids,['subagent_waiting']);
  fire('agent/inbox/inserted',{agent,message:{source:{kind:'agent-message',senderSessionId:'c'}}});
  assert(events.at(-1).ids.includes('subagent_report'));
  fire('subagent/end',run('b'));assert.deepEqual(events.at(-1).metrics,{agents:1});
  fire('subagent/end',run('d','nested','b'));assert.equal(events.at(-1).id,'b');
  fire('subagent/end',run('c'));assert.deepEqual(events.at(-1).metrics,{agents:0});
  assert(events.at(-1).ids.includes('subagent_all_done'));
  fire('subagent/start',run('c','new'));assert(events.at(-1).ids.includes('subagent_resume'));
  dispose();
});

test('waterfalls preserve values/throws; emitted frames exclude sensitive data',async()=>{
  const {fire,events,agent,dispose}=fixtures();
  const exec={agent,arguments:'secret'},payload={secret:'secret'};
  for(const [event,key,args] of [
    ['tools/pre-execute','tool_check',[exec]],['tools/execute','tool_execute',[exec]],
    ['tools/post-execute','tool_post',[exec,payload]],['im/message','im_receive',[payload]],
    ['im/publish','im_publish',[payload]],['fs/delete-intent','file_delete',[payload,exec]],
    ['fs/write-intent','file_create',[payload,exec]],
  ]) {
    const pending=Promise.resolve({kind:'createIfAbsent'});
    let calls=0;
    assert.equal(fire(event,...args,()=>{calls++;return pending;}),pending);
    await pending;
    assert.equal(calls,1); assert.equal(events.at(-1).ids[0],key);
    assert.throws(()=>fire(event,...args,()=>{throw Error('expected')}),/expected/);
  }
  const n=events.length;
  fire('fs/write-intent',payload,exec,()=>({kind:'replaceIfVersion'})); await Promise.resolve();
  assert.equal(events.length,n);
  for(const [code,key] of [['ABORTED','tool_cancel'],['APPROVAL_REJECTED','tool_denied'],['TOOL_TIMEOUT','tool_timeout']]) {
    fire('tools/result',exec,{isError:true,error:{info:{code},message:'secret'}});
    assert.equal(events.at(-1).ids[0],key);
  }
  fire('agent/inbox/inserted',{agent:{id:'a',status:'running'},message:{source:{kind:'user'}}});
  assert.deepEqual(events.at(-1).ids,['message_steer','message_queued']);
  agent.inbox={nextStep:[],nextTurn:[]};
  fire('agent/inbox/claimed',{agent});fire('agent/inbox/claimed',{agent});
  assert.equal(events.filter(e=>e.ids.includes('queue_empty')).length,1);
  fire('goal/changed',{agent,change:{operation:'block',goal:{blockedReason:{code:'round-limit'}}}});
  assert.deepEqual(events.at(-1).ids,['goal_limit']);
  fire('plugin-manager/operation',{phase:'settled',stage:'install',application:'failed',target:'secret'});
  assert.deepEqual(events.at(-1).ids,['plugin_install_error','plugin_operation_end']);
  fire('mcp-manager/status','secret',{state:'waiting-authorization',lastError:'secret'});
  assert.deepEqual(events.at(-1),{id:null,ids:['mcp_auth','mcp_status'],metrics:undefined});
  fire('cua/operation-prepare',{sessionId:'a',input:{text:'secret'}});
  assert.equal(events.at(-1).id,'a');
  assert(!JSON.stringify(events).includes('secret'));
  dispose();
});

test('client only accepts selected metrics and explicitly subscribed globals',async()=>{
  let n=0; const rows=[];
  const live=createLiveClient({keys:liveIds,status:()=>{},receive:(...args)=>rows.push(args),request:async path=>{
    assert.match(path,/global=1/);
    return {ok:true,json:()=>({cursor:String(++n),events:[
      {id:null,ids:['plugin_enable'],metrics:{agents:3}},
      {id:'unknown',ids:[],metrics:{agents:2}},
      {id:'a',ids:[],metrics:{estimatedTps:24,secret:'secret'}},
      {id:'a',ids:[],metrics:{tps:1e10,agents:-1}},
    ]})};
  }});
  live.follow(['a'],true);
  try {
    for(let i=0;i<100&&!rows.length;i++) await new Promise(r=>setTimeout(r,10));
    assert.deepEqual(rows,[[null,['plugin_enable']],['a',[],{estimatedTps:24}]]);
  } finally {live.stop()}
});
