import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { supportedEvents, eventCandidates } from '../src/event-routing.js';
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
