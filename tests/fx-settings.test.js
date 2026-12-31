// Simulate a profile save and clean plugin remount without touching DSH settings.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../client.js',import.meta.url),'utf8');
let factory;
const empty = ()=>{};
runInNewContext(source.replace(/^const localDefaults = .*;$/m,'const localDefaults = {prefs:{enabled:false},keys:{}};'),{
  window:{__ModuleLoader__:{load:mod=>factory=mod.factory}},setTimeout,clearTimeout,AbortController,queueMicrotask,TextDecoder,TextEncoder,atob,btoa,URL,Blob,performance,
});
const react = {useState:x=>[x,empty],useEffect:empty,createElement:(type,props,...children)=>({type,props,children})};
const plugin = factory(()=>react);
let saved='',dispose,component;
const ns='include:harnessfx-player';
const view=()=>({ns,revision:2,value:{playback:saved}});
function mount(){
  plugin.apply({effect:f=>dispose=f(),locale:{register:()=>empty},on:()=>empty,
    slots:{inject:(_,f)=>f(),register:({name},c)=>{if(name==='plugins.bundle.config')component=c;return empty;}},
    remote:{settings:{describe:()=>({ok:true,value:{writable:true,namespaces:[view()]}}),
      update:(key,data)=>{assert.equal(key,ns);saved=data.playback;return {ok:true,value:view()};}}}},
    {playback:{get:()=>saved}});
  const walk=n=>Array.isArray(n)?n.map(walk).find(Boolean):n?.props?.routing || (n?.children && walk(n.children));
  return walk(component({}));
}
const first=mount();
assert.equal(first.expanded,true);
first.toggle();
const rule={cue:'complete',gain:.42,cooldown:420};
first.change('step_start',rule);
dispose();await new Promise(resolve=>setImmediate(resolve));
const second=mount();
assert.equal(second.expanded,false);
assert.deepEqual({...second.rules.step_start},rule);
assert(second.supported.has('step_start'));
assert(second.supported.has('approval_reminder'));
const directory=['a','b','c'].flatMap(key=>readFileSync(new URL(`../src/slots-${key}.txt`,import.meta.url),'utf8').trim().split(/\r?\n/).map(row=>row.split(/\s+/)[1]));
assert.deepEqual([...second.supported].sort(),directory.sort());
console.log('Remount passed; supported slots:',second.supported.size);
dispose();
