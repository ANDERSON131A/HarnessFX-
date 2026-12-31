import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSynthBank} from '../src/synthetic.js';
import {createEventRules} from '../src/rules.js';
import {createPackPlayer} from '../src/player.js';
import {BUILTINS,CUES} from '../src/pack.js';
const ids=['a','b','c'].flatMap(part=>readFileSync(new URL(`../src/slots-${part}.txt`,import.meta.url),'utf8').trim().split(/\r?\n/).map(row=>row.split(/\s+/)[1]));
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
      assert(peak>1000&&peak<32767,id);waves.add(b.toString('base64'));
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
