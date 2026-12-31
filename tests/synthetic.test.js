import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classicCue,createSynthBank,synthVoice} from '../src/synthetic.js';
import {createEventRules} from '../src/rules.js';
import {createPackPlayer} from '../src/player.js';
import {BUILTINS,CUES} from '../src/pack.js';
const ids=['a','b','c'].flatMap(part=>readFileSync(new URL(`../src/slots-${part}.txt`,import.meta.url),'utf8').trim().split(/\r?\n/).map(row=>row.split(/\s+/)[1]));
test('classic sound families explicitly cover all slots without starting music on a transient',()=>{
  const missing=ids.filter(id=>!CUES.includes(classicCue(id)));
  assert.deepEqual(missing,[]);
  for(const cue of CUES) assert.equal(classicCue(cue),cue);
  for(const id of ids) assert.equal(classicCue(id).startsWith('bgm.'),id.startsWith('bgm.'),id);
  assert.equal(classicCue('mcp_disconnected'),'offline');
  assert.equal(classicCue('approval_rejected'),'error');
  assert.equal(classicCue('question_answered'),'grant');
  assert.equal(classicCue('subagent_return_invalid'),null);
  assert.equal(classicCue('__proto__'),null);
});
test('shared pentatonic palette, gentle ticks, and distinct alert contours',()=>{
  for (const id of ids) {
    const voice=synthVoice(id);
    assert.equal(voice.sweep,0);
    for(const hz of voice.notes) {
      const pitch=12*Math.log2(hz/440)+69;
      assert(Math.abs(pitch-Math.round(pitch))<1e-6);
      assert([2,4,6,9,11].includes(Math.round(pitch)%12));
      assert(hz>=140 && hz<620);
    }
  }
  const progress=['progress_25','progress_50','progress_75','progress_100'].map(id=>synthVoice(id).notes.at(-1));
  assert(progress.every((note,i)=>!i||progress[i-1]<note));
  for(const id of ['thinking_tick','tool_stream']) {
    const v=synthVoice(id);
    assert(v.seconds<.1 && v.gain<=.04 && v.cooldown>=250 && v.notes.length===1);
  }
  const fail=synthVoice('test_fail'), ask=synthVoice('question');
  assert(fail.notes[0]>fail.notes[1]); assert(ask.notes[0]<ask.notes[1]);
});
test('typing has a damped key strike and lighter return, without melodic notes',()=>{
  const bank=createSynthBank(ids);
  for(const id of ['typing','ui_typing']){
    const v=bank(id),pcm=Buffer.from(v.bytes);
    assert.equal(v.family,'mahjong');assert.equal(v.notes.length,0);
    assert(v.cooldown>=v.seconds*1000&&v.gain<=.12);
    const peak=(a,b)=>{let p=0;for(let i=a*16;i<b*16;i++)p=Math.max(p,Math.abs(pcm.readInt16LE(44+2*i)));return p;};
    assert(peak(0,10)>peak(43,54)&&peak(43,54)>peak(30,40)*5);
  }
});
test('381 distinct deterministic PCM previews with clean endpoints',async()=>{
  const bank=createSynthBank(ids),waves=new Set();
  const player=createPackPlayer({makeAudio:()=>({play(){},pause(){},removeAttribute(){},load(){}})});
  player.loadVerifiedStarter(Object.fromEntries(BUILTINS.map(k=>[k,'AAAA'])));
  try {
    const first=bank(ids[0]);
    for(const id of ids){
      const synth=bank(id),b=Buffer.from(synth.bytes);
      assert(CUES.includes(synth.cue));assert.equal(b.toString('ascii',0,4),'RIFF');
      assert.equal(b.readUInt32LE(40),b.length-44);assert.equal(b.readUInt32LE(24),16000);
      assert.equal(b.readInt16LE(44),0);assert.equal(b.readInt16LE(b.length-2),0);
      let peak=0;for(let i=44;i<b.length;i+=2)peak=Math.max(peak,Math.abs(b.readInt16LE(i)));
      assert(peak>1000&&peak<=22000,id);waves.add(b.toString('base64'));
      const preview=await player.playPreview(synth.cue,{synth});assert.equal(preview.status,'played');preview.stop();
    }
    assert.equal(waves.size,381);assert.deepEqual(first,bank(ids[0]));assert.equal(bank('invalid'),null);
  } finally {player.dispose()}
});
test('opt-in synthesis leaves ordinary playback, mute and overrides intact',()=>{
  const r=createEventRules(ids,CUES),list=['file_edit','write'];
  assert.equal(r.resolve(['typing'],null),null);
  assert.equal(r.resolve(list,'write').cue,'write');
  assert.equal(r.resolve(list,'write',true).id,'file_edit');
  assert.equal(r.resolve(['complete'],'complete',true).cue,'complete');
  r.set('write',{cue:'mute',gain:1,cooldown:0});assert.equal(r.resolve(list,'write',true),null);
  r.set('file_edit',{cue:'synth',gain:.25,cooldown:0});r.restore(r.snapshot());
  assert.deepEqual(r.resolve(list,'write'),{cue:'synth',gain:.25,id:'file_edit'});
});
