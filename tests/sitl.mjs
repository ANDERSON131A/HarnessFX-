import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import * as fx from '../index.js';
import {writeFile,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createLiveClient} from '../src/live-client.js';
import {liveIds} from '../src/live-host.js';
const r=createRequire(process.env.DSH_INSTALL_DIR+'/package.json');
const {Context}=r('@deepseek-ai/cordis');
const {WebServer}=r('@deepseek-ai/dsh-host-webserver');
const ctx=new Context();
let role=null;
ctx.on('webserver/authorize',()=>role?{kind:'allow',peer:{principal:{kind:role},signal:new AbortController().signal}}:{kind:'deny',status:401});
const host=ctx.plugin(WebServer,{host:'127.0.0.1',port:0});
let plugin,live;
const mount=async()=>{plugin=ctx.plugin(fx,{});await delay(50);if(plugin._error)throw plugin._error};
try{
 for(let n=0;n<100&&!ctx.get('webServer')?.port;n++){if(host._error)throw host._error;await delay(20)}
 const port=ctx.get('webServer')?.port;assert(port);const url='http://127.0.0.1:'+port;
 console.log('SITL',url);
 const get=async(expected)=>{const res=await fetch(url+'/harnessfx/v1/live?id=test',{signal:AbortSignal.timeout(2000)});console.log(role??'anonymous',res.status);assert.equal(res.status,expected);await res.text()};
 await get(404);await mount();await get(401);role='guest';await get(403);role='owner';await get(200);
 const events=[];const agent={id:'test'};let finish;
 const done=new Promise(resolve=>finish=resolve);
 live=createLiveClient({keys:liveIds,request:(path,opts)=>fetch(url+path,opts),status:state=>{
 if(state!=='ready')return;
 const frame=f=>ctx.emit('agent/assistant-stream',{agent,frame:{attemptId:'a',...f}});
 frame({type:'start'});frame({type:'chunk',index:0,chunk:{type:'block-start',blockType:'text'}});
 frame({type:'chunk',index:1,chunk:{type:'text-delta',text:'dummy'}});frame({type:'end'});
 ctx.emit('subagent/end',{parentSessionId:'test',stopReason:'completed'});
 },receive:(id,ids)=>{events.push(...ids);if(ids.includes('subagent_complete'))finish()}});
 live.follow(['test']);await Promise.race([done,delay(2500,null,{ref:false})]);live.stop();console.log(events);assert(events.includes('subagent_complete')&&events.includes('response_start')&&events.includes('typing')&&!events.includes('dummy'));
 await plugin.dispose();plugin=null;await delay(25);await get(404);await mount();await get(200);console.log('PASS cold mount, auth, HTTP event stream, unload, remount');
 await plugin.dispose();plugin=null;
 const fixture=new URL(`./cache-${randomUUID()}.mjs`,import.meta.url);
 await writeFile(fixture,'export function apply(ctx){ctx.inject(["settings"],()=>{})}\n',{flag:'wx'});
 try {
 const old=await import(fixture);plugin=ctx.plugin(old,{});await delay(30);await get(404);await plugin.dispose();
 await writeFile(fixture,"export * from '../index.js';\n");
 const cached=await import(fixture);assert.equal(old,cached);plugin=ctx.plugin(cached,{});await delay(30);await get(404);await plugin.dispose();
 plugin=ctx.plugin(await import(fixture.href+'?new'),{});await delay(30);await get(200);
 console.log('PASS simulated old -> cached -> fresh module: 404 -> 404 -> 200');
 } finally { await unlink(fixture); }
}finally{live?.stop();await plugin?.dispose();await host.dispose()}
