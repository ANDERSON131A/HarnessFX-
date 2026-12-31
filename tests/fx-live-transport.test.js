import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { installTransport } from '../src/live-transport.js';

mock.timers.enable({apis:['setTimeout','Date']});
try {
  let route,dispose,removed=0;
  const ctx={effect:fn=>dispose=fn(),webServer:{register:r=>{route=r;return ()=>removed++;}}};
  const emit=installTransport(ctx,['typing','question']);
  const owner={principal:{kind:'owner'}};
  const poll=(query,init,peer=owner)=>route.resource(new Request('http://localhost'+route.path+'?'+query,init),peer);
  const read=async query=>{const r=await poll(query); assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');return r.json();};
  const query=(c,id='one')=>`id=${id}&cursor=${c}`;
  assert.equal(route.path,'/harnessfx/v1/live');assert.equal(route.auth,'required');
  assert.equal((await poll('id=one',{},{})).status,403);
  assert.equal((await poll('id=one',{headers:{'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await poll('id=one',{method:'POST'})).status,405);
  for(const bad of ['','id=%00','id=x&'.repeat(9),'id=one&cursor=1&cursor=2'])assert.equal((await poll(bad)).status,400);
  emit('one',['typing']);
  const base=await read('id=one');assert.deepEqual(base.events,[]);
  const globals=await read('global=1');
  emit(null,['question'],{agents:1});
  assert.deepEqual((await read('global=1&cursor='+globals.cursor)).events,[{id:null,ids:['question']}]);
  assert.equal((await poll('global=1&global=1')).status,400);
  const scoped=await read('id=three');
  emit('three',[],{tps:24,estimatedTps:10,agents:3,anything:'secret'});
  emit('three',[],{tps:Infinity,estimatedTps:-1,agents:1.2});
  emit('three',['typing'],{estimatedTps:2.1,secret:'secret'});
  assert.deepEqual((await read(query(scoped.cursor,'three'))).events,[
    {id:'three',ids:[],metrics:{tps:24,agents:3}},
    {id:'three',ids:['typing'],metrics:{estimatedTps:2.1}},
  ]);
  const multi=await read('id=one&id=two');
  const pending=read(query(base.cursor));
  assert.equal((await poll(query(base.cursor))).status,409);
  emit('two',['question']); emit('one',['invalid']);emit('one',['typing','typing','invalid']);
  const next=await pending;assert.deepEqual(next.events,[{id:'one',ids:['typing']}]);
  const both=await read(query(multi.cursor,'two&id=one'));assert.equal(both.events.length,2);
  assert.deepEqual((await read(query(base.cursor))).events,[]);
  emit('one',['question']);assert.deepEqual((await read(query(next.cursor,'two'))).events,[]);
  const fresh=await read('id=one'); const wait=read(query(fresh.cursor)); mock.timers.tick(15000);
  const timeout=await wait;assert.deepEqual(timeout.events,[]);
  for(let i=0;i<100;i++)emit('one',['typing']);
  const burst=await read(query(timeout.cursor));assert.equal(burst.events.length,64);
  emit('one',['typing']);mock.timers.tick(3001);const stale=await read(query(burst.cursor));assert.deepEqual(stale.events,[]);
  const ac=new AbortController(); const aborted=poll(query(stale.cursor),{signal:ac.signal});ac.abort();assert.equal((await aborted).status,503);
  mock.timers.tick(21000);
  const active=await read('id=one');const delayed=poll(query(active.cursor));
  for(let i=1;i<64;i++)await read('id=one');assert.equal((await poll('id=one')).status,429);
  dispose();assert.equal(removed,1);assert.equal((await delayed).status,503);mock.timers.tick(30000);
  console.log('Live transport: owner, isolation, cursor, deadline, abort, bounds and disposal passed');
} finally { mock.timers.reset(); }
