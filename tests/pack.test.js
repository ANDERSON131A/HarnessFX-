import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePack, createSelector, summarizeCompatibility, CUES } from '../src/pack.js';

const base = () => ({format:'harnessfx.soundpack',formatVersion:1,basePack:'harnessfx.starter@1',assets:{a_one:{data:'YWJj'},a_two:{data:'ZGVm'}},rules:{}});
const variant = (asset, extra = {}) => ({asset,...extra});
const withRule = (rule, cue = 'shell') => { const p = base(); p.rules[cue] = rule; return validatePack(p); };

test('normalizes default settings and identifies unavailable inherited resources', () => {
  const pack = validatePack(base());
  assert.equal(pack.inheritedCues.length, CUES.length);
  assert.deepEqual(pack.settings,{rareChance:4,approvalReminder:{enabled:true,intervalMs:5000}});
  assert.equal(createSelector(pack).select('shell').status,'inherit-unsupported');
  assert.equal(createSelector(pack).select('nonsense').status,'unknown');
});
test('summarizes actual cue compatibility without mutating the pack', () => {
  const p=base();
  p.rules.shell={mode:'custom',variants:[variant('tool'),variant('a_one')]};
  p.rules.read={mode:'mute',variants:[variant('tool'),variant('a_one')]};
  p.rules.write={mode:'inherit',variants:[variant('write'),variant('a_two')]};
  p.rules.search={mode:'custom',variants:[]};
  p.rules.start={mode:'custom',selection:'first',variants:[variant('a_one'),variant('tool')]};
  p.rules.result={mode:'custom',selection:'first',variants:[variant('tool'),variant('a_one')]};
  p.rules.invalid={mode:'custom',variants:[variant('a_one')]};
  const pack=validatePack(p), before=JSON.stringify(pack);
  assert.deepEqual(summarizeCompatibility(pack),{inheritedCueCount:CUES.length-5,missingBuiltinCueCount:2,availableCustomCueCount:2});
  assert.equal(JSON.stringify(pack),before);
});
test('rejects invalid headers, references, asset IDs, and base64', () => {
  for (const change of [p=>p.formatVersion=2,p=>p.basePack='other',p=>p.assets={'bad':{data:'YWJj'}},p=>p.assets={a_x:{data:'data:YWJj'}},p=>p.assets={a_x:{data:'YWJ'}},p=>p.rules.shell={mode:'custom',variants:[variant('missing')]},p=>p.rules.shell={mode:'wrong'}]) {
    const p=base(); change(p); assert.throws(()=>validatePack(p));
  }
});
test('enforces count and encoded size limits without decoding', () => {
  const p=base(); p.assets=Object.fromEntries(Array.from({length:101},(_,i)=>['a_'+i,{data:'YWJj'}])); assert.throws(()=>validatePack(p),/Too many/);
  const q=base(); q.assets={a_big:{data:'AAAA'.repeat(Math.ceil((8*1024*1024+1)/3))}}; assert.throws(()=>validatePack(q),/oversized|size limit/);
  const r=base(); r.rules.shell={mode:'custom',variants:Array.from({length:41},()=>variant('a_one'))}; assert.throws(()=>validatePack(r),/Too many/);
});
test('clamps numeric values and rejects unknown builtins while identifying known ones', () => {
  const pack=withRule({mode:'custom',cooldownMs:99999,selection:'first',variants:[variant('tool',{weight:30,gain:-1,rate:[3,.2],rare:true})]});
  assert.deepEqual(pack.unsupportedBuiltins,['tool']);
  assert.deepEqual(pack.rules.shell.variants[0],{asset:'tool',name:'tool',weight:10,gain:0,rate:[.5,2],rare:true});
  assert.equal(pack.rules.shell.cooldownMs,10000);
  assert.equal(createSelector(pack).select('shell').status,'builtin-unsupported');
});
test('first, muted, empty, and dynamic disabled', () => {
  const pack=withRule({mode:'custom',selection:'first',variants:[variant('a_one'),variant('a_two')]});
  const s=createSelector(pack); assert.equal(s.select('shell').variant.asset,'a_one');
  pack.rules.shell.selection='weighted'; assert.equal(s.select('shell',{dynamic:false}).variant.asset,'a_one');
  pack.rules.shell.mode='mute'; assert.equal(s.select('shell').status,'muted');
  pack.rules.shell.mode='custom'; pack.rules.shell.variants=[]; assert.equal(s.select('shell').status,'empty');
});
test('weighted selection avoids immediate repeat and shuffle depletes weighted bag', () => {
  const weighted=withRule({mode:'custom',selection:'weighted',variants:[variant('a_one',{weight:3}),variant('a_two')]});
  const s=createSelector(weighted,{rng:()=>0}); assert.equal(s.select('shell').variant.asset,'a_one'); assert.equal(s.select('shell').variant.asset,'a_two');
  const shuffled=withRule({mode:'custom',selection:'shuffle',variants:[variant('a_one',{weight:2}),variant('a_two')]});
  const sh=createSelector(shuffled,{rng:()=>0}); const draws=Array.from({length:3},()=>sh.select('shell').variant.asset); assert.equal(draws.filter(x=>x==='a_one').length,2); assert.equal(draws.filter(x=>x==='a_two').length,1); assert.notEqual(draws[0],draws[1]);
  sh.reset(); assert.equal(sh.select('shell').status,'selected');
});
test('rare probability and invalid random source', () => {
  const pack=withRule({mode:'custom',selection:'weighted',variants:[variant('a_one'),variant('a_two',{rare:true})]});
  assert.equal(createSelector(pack,{rng:()=>0}).select('shell',{rareChance:4}).variant.asset,'a_two');
  assert.equal(createSelector(pack,{rng:()=>0}).select('shell',{rareChance:0}).variant.asset,'a_one');
  assert.throws(()=>createSelector(pack,{rng:()=>1}).select('shell'),/rng/);
});
