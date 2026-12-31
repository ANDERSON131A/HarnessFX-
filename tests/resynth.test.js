import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {analyzeStudio,studioRenderer,createResynth,prepareResynth} from '../src/resynth.js';

function reference(sr=24000, seconds=2, signal=t=>.25*Math.sin(2*Math.PI*440*t)) {
  const data=Float32Array.from({length:Math.round(sr*seconds)},(_,i)=>signal(i/sr));
  return {sampleRate:sr,length:data.length,numberOfChannels:1,getChannelData:()=>data};
}
function rms(x) { return Math.sqrt(x.reduce((acc,v)=>acc+v*v,0)/x.length); }
function measureFrequency(out,rate){
  let first, last, crossings=0;
  for (let i=1;i<out.length;i++) if (out[i-1]<0 && out[i]>=0) {
    const point=i-out[i]/(out[i]-out[i-1]);
    first??=point; last=point; crossings++;
  }
  return (crossings-1)*rate/(last-first);
}

test('resynth: centered STFT at unity reconstructs input, produces no tempo for silence, rejects unbounded input',()=>{
  const input=reference(48000,1,t=>.2*Math.sin(2*Math.PI*130*t)+.08*Math.cos(2*Math.PI*1100*t));
  const model=analyzeStudio(input), src=input.getChannelData(), out=new Float32Array(src.length);
  studioRenderer(structuredClone(model),{mode:'hybrid'}).render(out);
  assert.equal(model.duration,1);
  assert.ok(model.bytes<500000);
  assert.ok(rms(out.map((x,i)=>x-src[i]))<.001);
  const mute=analyzeStudio(reference(8000,2,()=>0));
  assert.equal(mute.bpm,null);
  studioRenderer(mute).render(out); assert.equal(rms(out),0);
  assert.throws(()=>analyzeStudio({...input,length:input.sampleRate*31}),RangeError);
});

test('resynth: attack flux resolves a 100 bpm calibration pulse',()=>{
  const m=analyzeStudio(reference(24000,3,t=>Math.sin(t*2000)*Math.exp(-90*(t%.6))));
  assert.ok(Math.abs(m.bpm-100)<1, String(m.bpm));
  assert.ok(m.attack.some(x=>x>.7));
});

test('resynth: independent rates preserve 440 Hz pitch through repeated loop boundaries',()=>{
  for (const sr of [44100,48000]) {
    const m=analyzeStudio(reference(sr,1));
    for (const [mode,rate] of [['pure',.96],['hybrid',1.08]]) {
      const dsp=studioRenderer(m,{mode,rate,offset:.312}), out=new Float32Array(sr*2);
      for(let i=0;i<out.length;i+=128) dsp.render(out.subarray(i,i+128));
      const hz=measureFrequency(out,sr);
      assert.ok(Math.abs(hz-440)<.05, String(hz));
      assert.ok(Math.abs(dsp.position()-(.312+2*rate)%1)<.0001);
      assert.ok(out.every((x,i)=>Number.isFinite(x) && (i===0 || Math.abs(x-out[i-1])<.03)));
      dsp.update({rate:2,layers:{bass:0,body:0,attack:0,air:0}});
      dsp.render(out); assert.ok(rms(out.subarray(sr))<1e-6);
      dsp.update({rate:NaN,layers:{body:1}}); dsp.render(out); assert.ok(rms(out)>.12);
    }
  }
});

test('resynth: fallback handles seeks, rate and layer changes; stop freezes position and releases graph',async()=>{
  let disconnected=0, node;
  const ctx={sampleRate:24000,currentTime:0,destination:{},createScriptProcessor(){
    return node={connect(to){assert.equal(to,ctx.destination);},disconnect(){disconnected++;}};
  }};
  assert.equal(await prepareResynth(ctx),false);
  const m=analyzeStudio(reference()), voice=createResynth(ctx,m,{offset:-.4,mode:'hybrid'});
  assert.equal(voice.getLoad(),null);
  const data=new Float32Array(2048);
  node.onaudioprocess({playbackTime:0,outputBuffer:{getChannelData:()=>data}});
  assert.ok(rms(data)>.12);
  assert.ok(Number.isFinite(voice.getLoad()) && voice.getLoad()>=0);
  voice.setRate(.96); voice.setLayers({air:0}); ctx.currentTime=.1;
  assert.ok(Math.abs(voice.position()-1.696)<.001);
  voice.stop(); voice.stop(); voice.setRate(1.2); voice.setLayers({air:1});
  const at=voice.position(); ctx.currentTime=2;
  assert.equal(voice.getLoad(),null);
  assert.equal(at,voice.position()); assert.equal(disconnected,1); assert.equal(node.onaudioprocess,null);
});

test('resynth: exact worklet module compiles, renders and retires; registration is once per context',async()=>{
  let Processor, calls=0;
  const old=globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode=class {};
  try {
    const ctx={audioWorklet:{async addModule(url){
      calls++;
      const code=await (await fetch(url)).text();
      runInNewContext(code,{sampleRate:24000,currentTime:0,
        AudioWorkletProcessor:class{port={postMessage(){}};},registerProcessor:(_,c)=>Processor=c});
    }}};
    assert.equal(await prepareResynth(ctx),true);
    assert.equal(await prepareResynth(ctx),true); assert.equal(calls,1);
    const model=analyzeStudio(reference());
    const node=new Processor({processorOptions:{model,options:{mode:'pure'}}});
    const output=new Float32Array(128);
    node.port.onmessage({data:{rate:1.08}});
    for(let i=0;i<24;i++) assert.equal(node.process([],[[output]]),true);
    assert.ok(rms(output)>.1);
    node.port.onmessage({data:{stop:true}}); assert.equal(node.process([],[[output]]),false);
  } finally {
    if (old===undefined) delete globalThis.AudioWorkletNode;
    else globalThis.AudioWorkletNode=old;
  }
});
