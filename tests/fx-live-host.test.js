import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {listenLive,liveIds} from '../src/live-host.js';
const known = new Set(['a','b','c'].flatMap(letter=>readFileSync(new URL(`../src/slots-${letter}.txt`,import.meta.url),'utf8').trim().split(/\r?\n/).map(line=>line.split(' ')[1])));
assert(liveIds.every(id=>known.has(id)));
const events = new Map(), out = [], agent = {id:'session'};
const ctx = {on(name,fn,options){
  if(name==='user-questions/request')assert(options.prepend);
  events.set(name,fn);return ()=>events.delete(name);
}};
const dispose = listenLive(ctx,(id,ids)=>{out.push([id,...ids]);});
const fire=(name,...args)=>events.get(name)(...args);
const frame=(type,index,chunk,attemptId='one')=>fire('agent/assistant-stream',{agent,frame:{type,index,chunk,attemptId}});
frame('start');frame('chunk',0,{type:'block-start',blockType:'text'});
frame('chunk',1,{type:'text-delta',text:'secret'});frame('chunk',2,{type:'text-delta',text:'secret'});
frame('end',2,null,'stale');frame('chunk',3,{type:'block-end',block:{type:'text',text:'secret'}});frame('end');frame('end');
assert.deepEqual(out.splice(0).map(row=>row.slice(1)),[['model_request','model_waiting'],['response_start'],['first_token','typing'],['response_block_end'],['model_finish']]);
for(const [type,start,end] of [['reasoning','thinking_start','thinking_end'],['tool-call','tool_prepare','tool_ready']]){
  frame('start');frame('chunk',0,{type:'block-start',blockType:type});frame('chunk',1,{type:'block-end',block:{type}});frame('end');
  assert.deepEqual(out.splice(0).map(row=>row[1]),['model_request',start,end,'model_finish']);
}
for(const [stopReason,expected] of [['completed','subagent_complete'],['error','subagent_error'],['aborted','subagent_cancel']]){
  const child={parentSessionId:'parent',id:'child',lastAssistantMessage:['secret'],stopReason};
  fire('subagent/start',child);fire('subagent/end',child);
  assert.deepEqual(out.splice(0),[['parent','subagent_start'],['parent',expected,'subagent_end']]);
}
for(const [custom,cue] of [['secret','question_answered'],['','question_skipped']]){
  const wait={agent,id:'pause'};fire('agent/paused',wait);
  const promise=Promise.resolve({answers:[{selected:[],custom}]});
  assert.equal(fire('user-questions/request',{agent,questions:[{question:'secret'}]},()=>promise),promise);
  await promise;fire('agent/resumed',wait);
  assert.deepEqual(out.splice(0),[['session','question','agent_paused'],['session',cue,'agent_resumed','waiting_cleared']]);
}
const rejected=Promise.reject(new Error('expected'));
await assert.rejects(fire('user-questions/request',{agent,questions:[]},()=>rejected),/expected/);
assert.deepEqual(out.splice(0),[['session','question']]);
fire('agent/paused',{agent,id:'pause'});await Promise.resolve();fire('agent/resumed',{agent,id:'pause'});
assert.deepEqual(out.splice(0),[['session','agent_paused'],['session','agent_resumed','waiting_cleared']]);
fire('agent/paused',{agent,id:'pending'});dispose();await Promise.resolve();assert.equal(events.size,0);assert.equal(out.length,0);
console.log(`PASS: ${liveIds.length} declared Host cue IDs, stream, throttle, children, question decisions, teardown`);
