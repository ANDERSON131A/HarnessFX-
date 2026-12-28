import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPackPlayer, MAX_PACK_BYTES } from '../src/player.js';
import { BUILTINS } from '../src/pack.js';

const raw = () => ({ format:'harnessfx.soundpack', formatVersion:1, basePack:'harnessfx.starter@1', assets:{ a_x:{ data:'YWJj', mime:'audio/wav' } }, rules:{ complete:{mode:'custom',selection:'first',cooldownMs:300,variants:[{asset:'a_x',gain:.5,rate:[1,1]}]}, error:{mode:'custom',variants:[{asset:'error'}]}, cancel:{mode:'mute'} } });
const file = p => { const text = JSON.stringify(p); return { size:Buffer.byteLength(text), text:async () => text }; };
function harness() {
  const calls = [], audios = [];
  const player = createPackPlayer({ now:()=>1000, rng:()=>0, decode:data=>(calls.push(['decode',data]),new Uint8Array([1])), makeBlob:(bytes,mime)=>(calls.push(['blob',mime]),{}), createUrl:()=>(calls.push(['url']), 'blob:local'), revokeUrl:url=>calls.push(['revoke',url]), makeAudio:url=>{ const a={url, play:()=>{calls.push(['play']); return Promise.resolve();},pause:()=>calls.push(['pause']),removeAttribute:()=>{},load:()=>{}}; audios.push(a); return a; } });
  return {player,calls,audios};
}
test('load validates before decoding, reports unsupported and enforces file bounds', async () => {
  const {player,calls}=harness();
  assert.equal(MAX_PACK_BYTES, 70 * 1024 * 1024);
  assert.equal((await player.load(file(raw()))).status,'loaded');
  assert.deepEqual(calls,[]);
  assert.equal((await player.play('start')).status,'inherit-unsupported');
  assert.equal((await player.play('error')).status,'builtin-unsupported');
  assert.equal((await player.play('cancel')).status,'muted');
  assert.equal((await player.play('unknown')).status,'unknown');
  assert.deepEqual(calls,[]);
  await assert.rejects(player.load({size:MAX_PACK_BYTES+1,text:()=>{throw Error('must not read');}}),/oversized/);
  await assert.rejects(player.load(file({...raw(),formatVersion:2})),/Unsupported/);
  assert.equal((await player.play('complete')).status,'played');
  player.dispose();
});
test('plays local custom cue, cooldown and end cleanup; dispose stops active audio', async () => {
  const {player,calls,audios}=harness(); await player.load(file(raw()));
  assert.deepEqual(await player.play('complete'),{status:'played',asset:'a_x'});
  // complete routes to the alert bus: master .75 脳 alert .75 脳 variant gain .5.
  assert.equal(audios[0].volume,.75*.75*.5); assert.equal(audios[0].playbackRate,1);
  assert.equal((await player.play('complete')).status,'cooldown');
  audios[0].onended(); assert.deepEqual(calls.filter(x=>x[0]==='revoke'),[['revoke','blob:local']]);
  player.dispose(); player.dispose(); assert.equal((await player.play('complete')).status,'disposed');
});
test('master volume updates active effects and is used by future playback', async () => {
  const {player,audios}=harness(); const p=raw();
  p.rules.start={mode:'custom',cooldownMs:0,variants:[{asset:'a_x',gain:.2}]};
  await player.load(file(p));
  await player.play('complete'); await player.play('start');
  player.setVolume(.5);
  assert.equal(audios[0].volume,.5*.75*.5); assert.equal(audios[1].volume,.5*.75*.2);
  audios[0].onended(); player.setVolume(.4);
  assert.equal(audios[0].volume,.5*.75*.5, 'a finished track is no longer touched');
  assert.equal(audios[1].volume,.4*.75*.2);
  await player.play('start'); assert.equal(audios[2].volume,.4*.75*.2);
  player.dispose();
});
test('master volume clamps invalid and out-of-range values for current and future effects', async () => {
  const {player,audios}=harness(); const p=raw(); p.rules.complete.cooldownMs=0;
  await player.load(file(p)); await player.play('complete');
  for (const value of [-5, 3, NaN, Infinity, null]) {
    // Out-of-range clamps to the bound; non-finite values fall back to 1.
    const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
    player.setVolume(value); assert.equal(audios[0].volume, clamped*.75*.5, String(value));
  }
  player.setVolume(-1); await player.play('complete'); assert.equal(audios[1].volume,0);
  player.dispose();
});
test('failed play and replacement release local URLs', async () => {
  const revoked=[];
  const player=createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=> 'blob:x',revokeUrl:x=>revoked.push(x),makeAudio:()=>({play:()=>Promise.reject(Error('blocked')),pause(){},removeAttribute(){},load(){}})});
  await player.load(file(raw())); assert.equal((await player.play('complete')).status,'playback-error'); assert.deepEqual(revoked,['blob:x']);
});

test('profile scales gain and cooldown of new and already-playing tracks', async () => {
  let clock = 1000;
  const audios = [], revoked = [];
  const player = createPackPlayer({ now: () => clock, decode: () => [], makeBlob: () => ({}), createUrl: () => 'blob:x', revokeUrl: () => revoked.push(1),
    makeAudio: () => { const a = { play: () => Promise.resolve(), pause() {}, removeAttribute() {}, load() {} }; audios.push(a); return a; } });
  const p = raw(); p.rules.complete.cooldownMs = 1000; p.rules.complete.variants[0].gain = 1;
  await player.load(file(p));
  assert.equal(player.getProfile(), 'workshop');
  await player.play('complete');
  assert.equal(audios[0].volume, .75 * .75, 'workshop is as authored');
  player.setProfile('minimal');
  for (const invalid of ['nonexistent', 'toString', '__proto__', ['digital']]) {
    player.setProfile(invalid);
    assert.equal(player.getProfile(), 'minimal');
    assert.equal(audios[0].volume, .75 * .75 * .6);
  }
  clock += 1500;
  assert.equal((await player.play('complete')).status, 'cooldown', 'minimal holds until 1700 ms');
  player.setProfile('workshop');
  assert.equal((await player.play('complete')).status, 'played', 'workshop released at 1000 ms');
  player.setProfile('nonexistent');
  assert.equal(player.getProfile(), 'workshop', 'unknown profile is ignored');
  player.dispose();
});
test('background starts silent and a delayed final tick releases the track once', async () => {
  let clock = 0, tick, released = 0, initial;
  const audio = { play() { initial = this.volume; }, pause() {}, removeAttribute() {}, load() {} };
  const player = createPackPlayer({
    now: () => clock, setTimer(fn) { tick = fn; return fn; }, clearTimer() { tick = null; },
    createUrl: () => 'blob:test', revokeUrl() { released++; }, makeAudio: () => audio,
  });
  const p = raw();
  p.rules['bgm.thinking'] = p.rules.complete;
  await player.load(file(p));
  const track = await player.startLoop('bgm.thinking', { fadeInMs: 350 });
  assert.equal(initial, 0);
  clock = 350; tick();
  assert.equal(audio.volume, .75 * .36 * .5);
  track.stop({ fadeOutMs: 450 });
  clock = 575; tick();
  assert.equal(audio.volume, .75 * .36 * .25);
  assert.equal(released, 0);
  clock = 900; tick();
  assert.equal(audio.volume, 0);
  player.dispose();
  assert.equal(released, 1);
});

test('failed preparation preserves five loops; stop cancels fade and duck timers', async () => {
  const timers = new Set(), sounds = [];
  let failDecode = false, releases = 0;
  const player = createPackPlayer({
    setTimer(fn) { timers.add(fn); return fn; }, clearTimer: fn => timers.delete(fn),
    decode() { if (failDecode) throw Error('decode failed'); return []; },
    makeBlob: () => ({}), createUrl: () => 'blob:track', revokeUrl() { releases++; },
    makeAudio() {
      const audio = { play() {}, pause() {}, removeAttribute() {}, load() {} };
      sounds.push(audio);
      return audio;
    },
  });
  const p = raw();
  p.rules['bgm.thinking'] = p.rules.complete;
  await player.load(file(p));
  const tracks = [];
  for (let i = 0; i < 5; i++) tracks.push(await player.startLoop('bgm.thinking'));
  const volume = sounds[0].volume;
  failDecode = true;
  assert.equal((await player.play('complete')).status, 'playback-error');
  assert.equal(releases, 0);
  assert.equal(sounds[0].volume, volume);
  assert.equal(timers.size, 0);
  failDecode = false;
  assert.equal((await player.play('complete')).status, 'played');
  assert.equal(releases, 1);
  tracks[4].stop({ fadeOutMs: 450 });
  assert.equal(timers.size, 2, 'one fade and one duck restore');
  player.stop();
  assert.equal(timers.size, 0);
  assert.equal(releases, 6);
  await player.startLoop('bgm.thinking');
  assert.equal(sounds.at(-1).volume, volume, 'no stale duck after restart');
  player.dispose();
  assert.equal(releases, 7);
});

test('slow load cannot replace newer selection or survive disposal', async () => {
  const {player}=harness(); let finish;
  const slow=player.load({size:1,text:()=>new Promise(resolve=>{finish=resolve;})});
  await player.load(file(raw())); finish(JSON.stringify(raw())); assert.equal((await slow).status,'superseded');
  let finish2; const pending=player.load({size:1,text:()=>new Promise(resolve=>{finish2=resolve;})}); player.dispose(); finish2(JSON.stringify(raw())); assert.equal((await pending).status,'superseded');
});
const starterData = () => Object.fromEntries(BUILTINS.map(id => [id, 'YWJj']));
const starterFile = () => ({ size: 1, arrayBuffer: async () => new Uint8Array([1]).buffer });
test('verified starter works alone, composes later pack, and failed replacement preserves it', async () => {
  const player = createPackPlayer({ parseStarter: async () => starterData(), decode: () => [], makeBlob: () => ({}), createUrl: () => 'blob:x', revokeUrl() {}, makeAudio: () => ({ play: async () => {}, pause() {}, removeAttribute() {}, load() {} }) });
  assert.equal((await player.loadStarter(starterFile())).starterLoaded, true);
  assert.equal((await player.play('start')).status, 'played');
  const result = await player.load(file(raw()));
  assert.equal(result.starterLoaded, true); assert.deepEqual(result.inheritedCues, []);
  assert.equal((await player.play('error')).status, 'played');
  await assert.rejects(player.loadStarter({ size: 9000000, arrayBuffer: async () => { throw Error('must not read'); } }), /oversized/);
  assert.equal((await player.play('cancel')).status, 'muted');
  player.dispose();
});
test('starter and pack replacement share a generation and stale work cannot overwrite newer work', async () => {
  let finish;
  const player = createPackPlayer({ parseStarter: () => new Promise(resolve => { finish = resolve; }), decode: () => [], makeBlob: () => ({}), createUrl: () => 'blob:x', revokeUrl() {}, makeAudio: () => ({ play: async () => {}, pause() {}, removeAttribute() {}, load() {} }) });
  const loading = player.loadStarter(starterFile());
  await new Promise(resolve => setImmediate(resolve));
  await player.load(file(raw())); finish(starterData());
  assert.equal((await loading).status, 'superseded');
  assert.equal((await player.play('start')).status, 'inherit-unsupported');
  player.dispose();
});
test('starter merge exceeding pack limits preserves the old loaded pack', async () => {
  const player = createPackPlayer({ parseStarter: async () => starterData(), decode: () => [], makeBlob: () => ({}), createUrl: () => 'blob:x', revokeUrl() {}, makeAudio: () => ({ play: async () => {}, pause() {}, removeAttribute() {}, load() {} }) });
  const p = raw(); p.assets = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`a_${i}`, { data: 'YWJj' }])); p.rules = { complete: { mode: 'custom', selection: 'first', variants: [{ asset: 'a_0' }] } };
  await player.load(file(p));
  await assert.rejects(player.loadStarter(starterFile()), /Too many assets/);
  assert.equal((await player.play('complete')).status, 'played');
  player.dispose();
});
test('fixed playback rate, concurrent cue reservation and five voice cap', async () => {
  let resolvePlay; const waiting=new Promise(resolve=>{resolvePlay=resolve;}); const audios=[]; const revoked=[];
  const player=createPackPlayer({rng:()=>0,decode:()=>[],makeBlob:()=>({}),createUrl:()=>`blob:${audios.length}`,revokeUrl:x=>revoked.push(x),makeAudio:()=>{const a={play:()=>waiting,pause(){},removeAttribute(){},load(){}}; audios.push(a); return a;}});
  const p=raw(); for (const cue of ['start','read','write','shell','search','result']) p.rules[cue]={mode:'custom',selection:'first',cooldownMs:300,variants:[{asset:'a_x',rate:[1.5,2]}]};
  await player.load(file(p));
  const first=player.play('start',{dynamic:false});
  assert.equal(audios[0].playbackRate,1);
  assert.equal((await player.play('start')).status,'cooldown');
  const rest=['read','write','shell','search'].map(cue=>player.play(cue));
  assert.equal((await player.play('result')).status,'busy');
  resolvePlay(); await Promise.all([first,...rest]); player.dispose();
  assert.equal(revoked.length,5);
});
test('stop releases playing sounds, invalidates pending play and keeps pack', async () => {
  let finish; const revoked=[];
  const player=createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=> 'blob:local',revokeUrl:x=>revoked.push(x),makeAudio:()=>({play:()=>new Promise(resolve=>{finish=resolve;}),pause(){},removeAttribute(){},load(){}})});
  await player.load(file(raw())); const playing=player.play('complete'); player.stop(); finish();
  assert.equal((await playing).status,'superseded'); assert.deepEqual(revoked,['blob:local']);
  const again=player.play('complete'); finish(); assert.equal((await again).status,'played'); player.dispose();
});
for (const action of ['stop', 'clear', 'load', 'dispose']) {
  test(`${action} promptly supersedes a never-settling foreground play and releases resources`, async () => {
    const calls = [], audios = [];
    let rejectPlayback;
    const player = createPackPlayer({
      decode: () => [], makeBlob: () => ({}), createUrl: () => `blob:${audios.length}`,
      revokeUrl: url => calls.push(['revoke', url]),
      makeAudio: () => {
        const audio = { play: () => new Promise((resolve, reject) => { rejectPlayback = reject; }),
          pause: () => calls.push(['pause']), removeAttribute: name => calls.push(['remove', name]),
          load: () => calls.push(['load']) };
        audios.push(audio); return audio;
      }
    });
    await player.load(file(raw()));
    const playing = player.play('complete');
    assert.equal((await player.play('complete')).status, 'cooldown');
    if (action === 'load') await player.load(file(raw())); else player[action]();
    let timer;
    try {
      assert.deepEqual(await Promise.race([playing, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('play did not settle')), 500); })]), {status:'superseded'});
    } finally { clearTimeout(timer); }
    assert.deepEqual(calls, [['pause'], ['remove','src'], ['load'], ['revoke','blob:0']]);
    assert.equal(audios[0].onended, null); assert.equal(audios[0].onerror, null);
    rejectPlayback(Error('late rejection'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.filter(([name]) => name === 'revoke').length, 1);
    if (action === 'stop' || action === 'load') {
      const next = player.play('complete');
      assert.equal(audios.length, 2);
      player.stop(); assert.deepEqual(await next, {status:'superseded'});
    } else {
      assert.equal((await player.play('complete')).status, action === 'clear' ? 'no-pack' : 'disposed');
    }
    player.dispose();
  });
}
for (const action of ['stop', 'clear', 'load', 'dispose']) {
  test(`${action} promptly cancels a pending loop without an external signal`, async () => {
    let revoked = 0, paused = 0;
    const player = createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=> 'blob:x',revokeUrl:()=>revoked++,makeAudio:()=>({play:()=>new Promise(()=>{}),pause(){paused++;},removeAttribute(){},load(){}})});
    await player.load(file(raw()));
    const loop = player.startLoop('complete');
    if (action === 'load') await player.load(file(raw())); else player[action]();
    let timer;
    try {
      assert.equal(await Promise.race([loop, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('loop did not settle')), 500); })]), null);
    } finally { clearTimeout(timer); }
    assert.equal(paused, 1); assert.equal(revoked, 1);
    player.dispose(); assert.equal(revoked, 1);
  });
}
test('invalid replacement does not cancel a pending foreground play', async () => {
  let finish, revoked = 0;
  const player = createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=> 'blob:x',revokeUrl:()=>revoked++,makeAudio:()=>({play:()=>new Promise(resolve=>{finish=resolve;}),pause(){},removeAttribute(){},load(){}})});
  await player.load(file(raw()));
  const playing = player.play('complete');
  await assert.rejects(player.load(file({...raw(),formatVersion:2})), /Unsupported/);
  assert.equal(revoked, 0);
  finish(); assert.deepEqual(await playing, {status:'played',asset:'a_x'});
  player.dispose(); assert.equal(revoked, 1);
});
test('alerts preempt a non-alert one-shot before a background loop', async () => {
  const audios = [], revoked = [];
  const player = createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=>`blob:${audios.length}`,revokeUrl:url=>revoked.push(url),makeAudio:()=>{ const a={play:()=>new Promise(()=>{}),pause(){},removeAttribute(){},load(){}}; audios.push(a); return a; }});
  const p = raw();
  for (const cue of ['bgm.thinking','start','read','write','shell','approval']) p.rules[cue]={mode:'custom',cooldownMs:0,variants:[{asset:'a_x'}]};
  await player.load(file(p));
  const bg = player.startLoop('bgm.thinking');
  const pending = ['start','read','write','shell'].map(cue=>player.play(cue));
  const alert = player.play('approval');
  assert.deepEqual(await pending[0], {status:'superseded'});
  assert.deepEqual(revoked, ['blob:1']);
  assert.equal(audios.length, 6);
  player.stop();
  assert.equal(await bg, null);
  assert.deepEqual((await Promise.all([...pending.slice(1),alert])).map(x=>x.status), Array(4).fill('superseded'));
});
test('each alert can preempt a background-only voice but cannot preempt alerts', async () => {
  for (const cue of ['approval','grant','complete','error','cancel','offline']) {
    let revoked = 0;
    const player = createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=> 'blob:x',revokeUrl:()=>revoked++,makeAudio:()=>({play:()=>new Promise(()=>{}),pause(){},removeAttribute(){},load(){}})});
    const p = raw();
    for (const name of ['bgm.thinking','approval','grant','complete','error','cancel','offline']) p.rules[name]={mode:'custom',cooldownMs:0,variants:[{asset:'a_x'}]};
    await player.load(file(p));
    const loops = Array.from({length:5},()=>player.startLoop('bgm.thinking'));
    const alert = player.play(cue);
    assert.equal(await loops[0], null); assert.equal(revoked, 1);
    player.stop(); await Promise.all([...loops,alert]); player.dispose();
    const player2 = createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=> 'blob:y',revokeUrl:()=>{},makeAudio:()=>({play:()=>Promise.resolve(),pause(){},removeAttribute(){},load(){}})});
    await player2.load(file(p));
    for (const name of ['approval','grant','complete','error','cancel']) assert.equal((await player2.play(name)).status,'played');
    assert.equal((await player2.play(cue)).status,'busy');
    player2.dispose();
  }
});
test('unavailable alert does not preempt an existing sound', async () => {
  let revoked = 0;
  const player = createPackPlayer({decode:()=>[],makeBlob:()=>({}),createUrl:()=> 'blob:x',revokeUrl:()=>revoked++,makeAudio:()=>({play:()=>Promise.resolve(),pause(){},removeAttribute(){},load(){}})});
  const p=raw(); p.rules.start={mode:'custom',cooldownMs:0,variants:[{asset:'a_x'}]}; p.rules.approval={mode:'mute'};
  await player.load(file(p)); for(let i=0;i<5;i++) await player.play('start');
  assert.equal((await player.play('approval')).status,'muted'); assert.equal(revoked,0);
  player.dispose(); assert.equal(revoked,5);
});
test('reports a media error that occurs after play resolves', async () => {
  let audio, errors = 0, revoked = 0;
  const player = createPackPlayer({ onError: () => errors++, decode: () => [], makeBlob: () => ({}), createUrl: () => 'blob:x', revokeUrl: () => revoked++, makeAudio: () => audio = { play: async () => {}, pause() {}, removeAttribute() {}, load() {} } });
  await player.load(file(raw()));
  await player.play('complete');
  audio.onerror();
  assert.equal(errors, 1); assert.equal(revoked, 1);
  player.dispose();
});
for (const [event, status] of [['onerror', 'playback-error'], ['onended', 'ended']]) {
  test(`${event} settles a pending play and frees its cue`, async () => {
    let audio, releases = 0, errors = 0;
    const player = createPackPlayer({ onError: () => errors++, decode: () => [], makeBlob: () => ({}),
      createUrl: () => 'blob:x', revokeUrl: () => releases++,
      makeAudio: () => audio = { play: () => new Promise(() => {}), pause() {}, removeAttribute() {}, load() {} } });
    const p = raw(); p.rules.complete.cooldownMs = 0;
    await player.load(file(p));
    const playing = player.play('complete');
    audio[event]();
    assert.deepEqual(await playing, { status });
    assert.equal(releases, 1);
    assert.equal(errors, event === 'onerror' ? 1 : 0);
    const next = player.play('complete');
    player.stop();
    assert.deepEqual(await next, { status: 'superseded' });
    assert.equal(releases, 2);
    player.dispose();
  });
}
test('build produces a single parseable DSH client without external imports', async () => {
  const dir=await mkdtemp(join(tmpdir(),'hfx-build-')); const output=join(dir,'client.js');
  try {
    execFileSync(process.execPath,['scripts/build-client.js',output],{cwd:new URL('..',import.meta.url)});
    const js=await readFile(output,'utf8'); assert.match(js,/function createPackPlayer/); assert.match(js,/function validatePack/); assert.doesNotMatch(js,/^\s*(?:import|export)\s/m);
    execFileSync(process.execPath,['--check',output]);
    assert.equal(js, await readFile(new URL('../client.js', import.meta.url), 'utf8'), 'Run npm run build to sync the deployed client');
  } finally { await rm(dir,{recursive:true,force:true}); }
});
