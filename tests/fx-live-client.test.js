import assert from 'node:assert/strict';
import {createLiveClient} from '../src/live-client.js';
const received=[], states=[],calls=[];
let done;
const finished = new Promise(resolve=>done=resolve);
const live=createLiveClient({keys:['typing'],status:s=>states.push(s),receive:(...args)=>{received.push(args);done();},
  request:async(url,opts)=>{
    calls.push({url,opts});
    return {ok:true,json:async()=>({cursor:String(calls.length),events:[{id:'b',ids:['typing']},{id:'a',ids:['typing','unknown']}]})};
  }});
live.follow(['a']);live.follow(['a']);
const timer=setTimeout(()=>{live.stop();throw Error('no event')},2000);
await finished;clearTimeout(timer); live.stop();
assert.equal(calls.length,2);assert.match(calls[1].url,/cursor=1/);
assert.deepEqual(received,[['a',['typing']]]);assert.deepEqual(states,['connecting','ready','idle']);
assert(calls[1].opts.signal.aborted);
console.log('PASS baseline, deduplication, filtering, shutdown');
