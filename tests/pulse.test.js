import test from 'node:test';
import assert from 'node:assert/strict';
import {createPulse,createMusicOutput} from '../src/pulse.js';
import {createPackPlayer} from '../src/player.js';
import {BUILTINS} from '../src/pack.js';

test('Pulse coasts through stalls then recovers without shifting pitch controls',()=>{
  const p=createPulse();let now=0;
  const step=(tps,phase='thinking')=>p.update({now:now+=250,tps,phase});
  assert.equal(step(30).rate,1);
  assert(step(1000).rate<1.01);
  for(let i=0;i<30;i++)step(120);
  const fast=step(120);assert(fast.rate>1.035 && fast.rate<1.081);
  assert(step(null).rate>1.03);
  for(let i=0;i<90;i++)step(null);
  assert(Math.abs(step(null).rate-1)<.001);
  for(let i=0;i<80;i++)step(0,'waiting');
  assert(step(null,'waiting').rate<.962);
});
test('Pulse stays bounded for clock glitches, missing samples and concurrent sessions',()=>{
  const p=createPulse();let state;
  for(const now of [0,250,100,Infinity,60000,61000]){
    state=p.update({now,tps:NaN,agents:8,tools:4,error:true,phase:'executing'});
    assert.equal(state.progress,null);assert.equal(state.rate,1);
    for(const k of ['energy','complexity','focus','pulse','tension'])assert(state[k]>=0&&state[k]<=1);
  }
  assert.equal(state.complexity,1);assert(state.energy>.6);
});

test('adaptive controls affect loops only; preserve pitch and release every graph',async()=>{
  const tracks=[];let stopped=0,closed=0,rate=1,layers,analyses=0;
  const ctx={state:'running',decodeAudioData:async()=>({duration:12}),close:async()=>{closed++;},
    createGain:()=>({gain:{setTargetAtTime(){}},connect(){},disconnect(){}})};
  let mode='original';
  const output=createMusicOutput({context:()=>ctx,mode:()=>mode,prepare:async()=>true,analyze:()=>++analyses,
    render:()=>({setRate(v){rate=v;},setLayers(v){layers=v;},stop(){stopped++;}})});
  const player=createPackPlayer({makeMusic:output.makeMusic,makeAudio(){const a={preservesPitch:false,play(){},pause(){},removeAttribute(){},load(){}};tracks.push(a);return a;}});
  try{
    player.loadVerifiedStarter(Object.fromEntries(BUILTINS.map(key=>[key,'AAAA'])));
    const original=await player.startLoop('bgm.thinking');await player.play('complete');
    const state={rate:1.07,energy:.7,focus:.2,tension:.2,complexity:.2};
    player.pulse(state);
    assert.equal(tracks[0].playbackRate,1.07);assert(tracks[0].preservesPitch);assert.equal(tracks[1].playbackRate,1);
    original.stop();
    for(mode of ['pure','hybrid']){
      const loop=await player.startLoop('bgm.thinking');player.pulse(state);assert.equal(rate,1.07);assert(layers.bass>.7);loop.stop();
    }
    assert.equal(analyses,1);assert.equal(stopped,2);
  }finally{player.dispose();output.dispose();}
  assert.equal(closed,1);
});
