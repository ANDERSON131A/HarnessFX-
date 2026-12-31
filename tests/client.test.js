import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bundle } from '../scripts/build-client.js';

// Test the deployed bundle directly so the tests cannot drift from what ships.
const deployed = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const source = await bundle({});
const tick = () => new Promise((resolve) => setImmediate(resolve));
const pack = () => ({ format: 'harnessfx.soundpack', formatVersion: 1, basePack: 'harnessfx.starter@1', assets: { a_one: { data: 'YWJj', mime: 'audio/wav' } }, rules: Object.fromEntries(['complete', 'start', 'read', 'result', 'compact', 'grant', 'cancel', 'error', 'approval'].map(cue => [cue, { mode: 'custom', selection: 'first', cooldownMs: 0, variants: [{ asset: 'a_one' }] }])) });
const file = (value = pack()) => { const text = JSON.stringify(value); return { size: Buffer.byteLength(text), text: async () => text }; };
const summary = (id, extra = {}) => ({ sessionId: id, blank: false, ...extra });

function harness({ remote = true, failPlay = false, pendingPlay = false, items = [summary('s1')], AudioContext, settings, script = source, capture } = {}) {
  let registration, component, disposeEffect;
  const slots = [], localeDisposals = [], sounds = [], revoked = [], streams = [];
  const timers = new Map();
  const handlers = new Map();
  let currentItems = items;
  let listCalls = 0, nextTimer = 0, nowMs = 0;
  const RealDate = Date;
  let hookIndex = 0, hooks = [], pending = [], tree;
  const subscribe = (name, fn) => {
    const list = handlers.get(name) ?? [];
    list.push(fn); handlers.set(name, list);
    return () => { const current = handlers.get(name); const at = current.indexOf(fn); if (at >= 0) current.splice(at, 1); };
  };
  const fire = (name, ...args) => { for (const fn of handlers.get(name) ?? []) fn(...args); };
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useState(initial) {
      const i = hookIndex++;
      hooks[i] ??= { value: initial };
      return [hooks[i].value, (value) => { hooks[i].value = typeof value === 'function' ? value(hooks[i].value) : value; }];
    },
    useEffect(fn, deps) {
      const i = hookIndex++;
      const old = hooks[i];
      if (!old || deps.some((dep, n) => dep !== old.deps[n])) {
        pending.push(() => { old?.cleanup?.(); hooks[i] = { deps, cleanup: fn() }; });
      }
    },
  };
  class AudioMock {
    constructor(url) { this.url = url; this.plays = 0; sounds.push(this); }
    play() { this.plays++; return pendingPlay ? new Promise((resolve, reject) => { this.resolvePlay = resolve; this.rejectPlay = reject; }) : failPlay ? Promise.reject(new Error('blocked')) : Promise.resolve(); }
    pause() { this.paused = true; }
    removeAttribute(name) { if (name === 'src') this.removed = true; }
    load() { this.loaded = true; }
  }
  const sessionApi = {
    async list(request, signal) { listCalls++; return { ok: true, value: { items: currentItems } }; },
    observeEvent(request, signal) {
      let waiting, queue = [], ended = false;
      const stream = {
        request, signal,
        push(value) { if (waiting) { const resolve = waiting; waiting = null; resolve({ value, done: false }); } else queue.push(value); },
        end() { ended = true; if (waiting) { const resolve = waiting; waiting = null; resolve({ done: true }); } },
        [Symbol.asyncIterator]() { return this; },
        next() { if (queue.length) return Promise.resolve({ value: queue.shift(), done: false }); if (ended) return Promise.resolve({ done: true }); return new Promise((resolve) => { waiting = resolve; }); },
      };
      signal.addEventListener('abort', () => stream.end(), { once: true });
      streams.push(stream);
      return stream;
    },
  };
  const ctx = {
    effect(fn) { disposeEffect = fn(); },
    on: subscribe,
    slots: {
      inject(name, fn) { slots.push(name); const dispose = fn(); return () => { dispose(); slots.push('disposed'); }; },
      register(options, control) { component = control; return () => slots.push('unregistered'); },
    },
    locale: {
      register(namespace, language) { return () => localeDisposals.push(language); },
      subscribe() { return () => {}; },
      bind() { return (key) => key; },
    },
    remote: remote === false ? null : {
      settings,
      $on: remote === 'no$on' ? undefined : subscribe,
      session: remote === 'noList' ? { observeEvent: sessionApi.observeEvent } : sessionApi,
    },
  };
  vm.runInNewContext(script, {
    window: { capture, __ModuleLoader__: { load(value) { registration = value; } } },
    Audio: AudioMock, AudioContext, AbortController, Blob, TextEncoder, TextDecoder, atob, queueMicrotask,
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, delay, at: nowMs + Math.max(0, Number.isFinite(delay) ? delay : 0) }); return id; },
    clearTimeout(id) { timers.delete(id); },
    Date: Object.assign(function (...args) { return args.length ? new RealDate(...args) : new RealDate(nowMs); }, { now: () => nowMs, parse: Date.parse, UTC: Date.UTC }),
    URL: { createObjectURL() { return `blob:${sounds.length + 1}`; }, revokeObjectURL(url) { revoked.push(url); } },
  });
  const plugin = registration.factory((name) => { assert.equal(name, 'react'); return React; });
  function render(props) {
    hookIndex = 0; pending = [];
    tree = component({ view: 'page', ...props });
    const effects = pending; pending = []; effects.forEach((fn) => fn());
    return tree;
  }
  function nodes(node = tree) { return [node, ...(node.children || []).filter((x) => x && typeof x === 'object').flatMap(nodes)]; }
  function find(type, predicate = () => true) { const node = nodes().find((n) => n.type === type && predicate(n)); assert.ok(node, `missing ${type}`); return node; }
  async function choose(selected = file()) { const target = { files: [selected], value: 'selected' }; find('input', (n) => n.props.type === 'file' && n.props.accept.includes('json')).props.onChange({ target }); assert.equal(target.value, ''); render(); await tick(); render(); await tick(); }
  function enable() { find('button', (n) => n.children.includes('啟用自動音效')).props.onClick(); render(); }
  function disable() { find('button', (n) => n.children.includes('停用自動音效')).props.onClick(); render(); }
  function statusText() { return nodes().find((n) => n.props?.role === 'status').children.join(''); }
  function unmount() { hooks.forEach((hook) => hook?.cleanup?.()); hooks = []; }
  // Natural stream ends leave the signal un-aborted; the newest match is the
  // live one after a re-subscription.
  const streamFor = (id) => streams.filter((s) => !s.signal.aborted).reverse().find((s) => s.request.address.sessionId === id);
  // One clock drives every timer: `advance` moves `nowMs` forward and fires
  // timers strictly by absolute due time, so due order and "not yet due" are
  // observable. Duck windows (320/700 ms) expire without touching reminders.
  const advance = async (ms) => {
    const target = nowMs + ms;
    while (true) {
      let dueId = null;
      for (const [id, timer] of timers) {
        if (timer.at > target) continue;
        if (dueId === null || timer.at < timers.get(dueId).at || (timer.at === timers.get(dueId).at && id < dueId)) dueId = id;
      }
      if (dueId === null) break;
      nowMs = Math.max(nowMs, timers.get(dueId).at);
      const timer = timers.get(dueId);
      timers.delete(dueId);
      timer.fn();
      await tick();
    }
    nowMs = target;
    await tick();
  };
  return { registration, plugin, ctx, slots, localeDisposals, sounds, revoked, streams, timers, handlers, fire, advance, setItems(list) { currentItems = list; }, listCalls: () => listCalls, render, find, choose, enable, disable, statusText, unmount, streamFor, dispose: () => disposeEffect() };
}

const event = (type, seq, data = {}) => ({ type: 'event', event: { type, seq, data } });

test('clean install starts at unity and plays on the first turn without a local archive', async () => {
  const h = harness(); h.plugin.apply(h.ctx, {playback:{get:()=>''}}); await tick(); h.render();
  for (const label of ['主音量','背景音樂','環境音','操作音效','通知音效']) {
    assert.equal(h.find('input', n => n.props['aria-label'] === label)?.props.value, 1, label);
  }
  assert.equal(h.sounds.length,0);
  h.streamFor('s1').push({type:'ready'});
  h.streamFor('s1').push(event('turn/start',1,{turn:1})); await tick();
  assert.ok(h.sounds.some(s => !s.loop && s.plays === 1)); h.unmount(); h.dispose();
});

test('deployed client saves slider and style changes, restores on restart, respects disable', async () => {
  const view = { ns: 'harnessfx-player', revision: 1, value: { playback: '' } };
  const settings = {
    async describe() { return { ok: true, value: { writable: true, namespaces: [view] } }; },
    async update(ns, patch, revision) {
      assert.equal(ns, view.ns); assert.equal(revision, view.revision);
      view.revision++; view.value = patch; return { ok: true, value: view };
    },
  };
  const open = async () => {
    const h = harness({ settings, script: deployed });
    h.plugin.apply(h.ctx, { playback: { get: () => view.value.playback } }); await tick(); h.render(); return h;
  };
  const master = h => h.find('input', n => n.props['aria-label'] === '主音量');
  const first = await open();
  assert.equal(first.sounds.length, 0);
  master(first).props.onChange({ target: { value: '0.2' } });
  master(first).props.onChange({ target: { value: '0.4' } });
  await first.advance(299); assert.equal(view.revision, 1);
  await first.advance(1); assert.equal(view.revision, 2);
  first.find('button', n => n.children.includes('精簡')).props.onClick(); await tick();
  if (first.streams.length) first.disable();
  await tick(); first.unmount(); first.dispose();
  const second = await open();
  assert.equal(master(second).props.value, .4);
  assert.equal(second.find('button', n => n.children.includes('精簡')).props['aria-pressed'], true);
  assert.equal(second.streams.length, 0);
  second.unmount(); second.dispose();
});

test('local starter restores silently then plays real mapped cues, without a file picker', {
  skip: !process.env.HFX_ORIGINAL_ARCHIVE,
}, async () => {
  const script = await bundle({ archive: process.env.HFX_ORIGINAL_ARCHIVE, defaults: { enabled: true }, versions: { enabled: '12345678-1234-1234-1234-123456789012' } });
  const settings = { async describe() { return { ok: true, value: { writable: true, namespaces: [{ ns: 'include:harnessfx-player', revision: 1, value: { playback: JSON.stringify({ enabled: { version: 'old', value: false } }) } }] } }; } };
  const h = harness({ settings, script });
  h.plugin.apply(h.ctx); await tick(); h.render();
  assert.equal(h.sounds.length, 0); assert.equal(h.streams.length, 1);
  h.streamFor('s1').push({ type: 'ready' });
  h.streamFor('s1').push(event('turn/start', 1, { turn: 1 })); await tick();
  assert.ok(h.sounds.some(sound => !sound.loop && sound.plays === 1));
  assert.ok(h.sounds.some(sound => sound.loop));
  h.render();
  assert.match(h.find('small',n=>String(n.children[0]).includes('收到事件')).children[0], /已連線 1\/1 個會話 · 收到事件 1 · 已播放提示音 1/);
  h.unmount(); h.dispose(); assert.equal(h.timers.size, 0);
});

test('file searches keep their scan cue immediately after another tool in classic mode',async()=>{
  for(const name of ['glob','grep','functions.grep','functions.glob']){
    const h=harness({script:source.replace('classic:!localDefaults.builtIn','classic:true')});
    h.plugin.apply(h.ctx);h.render();const p=pack();p.rules.search=p.rules.read;
    await h.choose(file(p));h.enable();await tick();
    const stream=h.streamFor('s1');stream.push({type:'ready'});
    stream.push(event('turn/start',1,{turn:1}));await tick();
    stream.push(event('tool/call',2,{turn:1,callId:'first',name:'read'}));await tick();
    const count=()=>h.sounds.filter(s=>!s.loop&&s.plays===1).length;
    const before=count();stream.push(event('tool/call',3,{turn:1,callId:'second',name}));await tick();
    assert.equal(count(),before+1,name);h.unmount();h.dispose();
  }
});

test('joining during typing starts one music loop; keys never duck it and idle ends it',async()=>{
  let receive;
  const h=harness({script:source.replace('const live = createLiveClient(', 'const live = window.capture('),capture(config){receive=config.receive;return {stop(){},follow(){}};}});
  h.plugin.apply(h.ctx);h.render();const p=pack();p.rules['bgm.responding']=p.rules.start;
  await h.choose(file(p));h.enable();await tick();
  const stream=h.streamFor('s1');stream.push({type:'ready'});await tick();
  receive('s1',['typing']);await tick();await h.advance(600);
  const loops=()=>h.sounds.filter(s=>s.loop&&!s.paused);
  assert.equal(loops().length,1);const music=loops()[0],level=music.volume;
  assert(level>0);const count=h.sounds.length;
  receive('s1',['typing']);await tick();assert.equal(h.sounds.length,count+1);
  assert.equal(loops()[0],music);assert.equal(music.volume,level);
  receive('s1',['agent_idle']);await tick();await h.advance(500);assert.equal(loops().length,0);
  h.unmount();h.dispose();
});

test('empty roster recovers when a blank session starts running', async () => {
  const h = harness({items: [summary('s1',{blank:true})]});
  h.plugin.apply(h.ctx); h.render(); await h.choose(); h.enable(); await tick(); h.render();
  assert.match(h.statusText(), /沒有可監聽/);
  h.setItems([summary('s1',{blank:true,running:true})]);
  h.fire('api-session/status','s1',true); await tick();
  assert.ok(h.streamFor('s1')); h.unmount(); h.dispose();
});

test('hung roster is aborted and retried once', async () => {
  const h = harness(); const signals = [];
  h.ctx.remote.session.list = (_,signal) => { signals.push(signal); return new Promise(()=>{}); };
  h.plugin.apply(h.ctx); h.render(); await h.choose(); h.enable();
  await h.advance(8000); assert.equal(signals.length,2); assert.ok(signals[0].aborted);
  await h.advance(8000); h.render(); assert.match(h.statusText(),/連線重置/);
  h.unmount(); h.dispose();
});

test('a folded roster failure never leaves the listener stuck connecting', async () => {
  const h = harness();
  h.ctx.remote.session.list = async () => ({ ok: false, error: { code: 'gateway/carrier-lost' } });
  h.plugin.apply(h.ctx); h.render(); await h.choose(); h.enable(); await tick(); h.render();
  assert.match(h.statusText(), /連線重置/);
  assert.equal(h.streams.length, 0);
  h.unmount(); h.dispose();
});

test('Chinese output test works without a pack or session access and releases its context', async () => {
  let tone, starts = 0, closes = 0;
  class Output {
    currentTime = 0;
    async resume() {}
    async close() { closes++; }
    createOscillator() { return tone = { frequency: {}, connect() {}, start() { starts++; }, stop() {} }; }
    createGain() { return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }; }
  }
  const h = harness({ remote: false, AudioContext: Output });
  h.plugin.apply(h.ctx); h.render();
  const button = text => h.find('button', n => n.children.includes(text));
  assert.equal(button('啟用自動音效').props.disabled, true);
  assert.ok(!button('測試聲音').props.disabled);
  await button('測試聲音').props.onClick();
  assert.equal(starts, 1); assert.equal(h.listCalls(), 0);
  tone.onended(); assert.equal(closes, 1);
  button('靜音').props.onClick(); h.render();
  await button('測試聲音').props.onClick(); h.render();
  assert.match(h.find('span', n => n.props['aria-live']).children[0], /已靜音/);
  assert.equal(starts, 1);
  h.unmount(); h.dispose();
});

test('output failure is visible without enabling monitoring', async () => {
  const h = harness(); h.plugin.apply(h.ctx); h.render();
  await h.find('button', n => n.children.includes('測試聲音')).props.onClick(); h.render();
  assert.match(h.find('span', n => n.props['aria-live']).children[0], /無法播放/);
  assert.equal(h.streams.length, 0);
  h.unmount(); h.dispose();
});

test('registers into the bundle settings page and cleans up its registrations', () => {
  const h = harness();
  assert.equal(h.registration.id, 'dsh-harnessfx-player');
  h.plugin.apply(h.ctx);
  assert.ok(h.slots.includes('plugins.bundle.config'));
  h.render();
  assert.equal(h.sounds.length, 0);
  assert.equal(h.streams.length, 0);
  h.unmount(); h.dispose();
  assert.ok(h.slots.includes('unregistered'));
  assert.ok(h.localeDisposals.length > 0);
});

test('enable discovers bounded sessions and scopes approvals per session', async () => {
  const h = harness({ items: [summary('s1'), summary('s2')] });
  const p = pack(); p.settings = { approvalReminder: { enabled: true, intervalMs: 2000 } };
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  assert.ok(h.streams.length === 2);
  assert.ok(h.streamFor('s1') && h.streamFor('s2'));
  h.streamFor('s1').push({ type: 'ready' }); h.streamFor('s2').push({ type: 'ready' });
  h.streamFor('s1').push(event('approval/asked', 1, { id: 'same' }));
  h.streamFor('s2').push(event('approval/asked', 1, { id: 'same' }));
  await tick();
  await h.advance(800); // duck windows (700 ms) expire; the reminder does not
  assert.equal(h.timers.size, 1, 'one timer serves both sessions');
  assert.equal([...h.timers.values()][0].delay, 2000);
  h.streamFor('s1').push(event('approval/decided', 2, { id: 'same', outcome: 'allowed-once' }));
  await tick(); await h.advance(800); // the decision's own cue duck expires
  assert.equal(h.timers.size, 1, 'the other session still holds the same approval id');
  h.streamFor('s2').push(event('approval/decided', 2, { id: 'same', outcome: 'cancelled' }));
  await tick(); await h.advance(800);
  assert.equal(h.timers.size, 0);
  h.unmount(); h.dispose();
});

test('roster events drive discovery without polling', async () => {
  const h = harness();
  h.plugin.apply(h.ctx); h.render();
  await h.choose(); h.enable(); await tick(); await tick();
  assert.equal(h.listCalls(), 1);
  const stream = h.streamFor('s1');
  h.setItems([summary('s1'), summary('s3')]);
  h.fire('api-session/added', summary('s3'));
  await tick(); await tick();
  assert.ok(h.streamFor('s3'), 'added session is subscribed');
  h.setItems([summary('s3')]);
  h.fire('api-session/removed', 's1');
  await tick(); await tick();
  assert.equal(stream.signal.aborted, true, 'removed session is dropped');
  assert.ok(!h.streamFor('s1'));
  assert.ok(h.streamFor('s3') && !h.streamFor('s3').signal.aborted);
  h.unmount(); assert.equal(h.streamFor('s3').signal.aborted, false, 'monitoring survives leaving the settings page');
  const surviving = h.streamFor('s3');
  h.dispose(); assert.equal(surviving.signal.aborted, true, 'plugin dispose stops everything');
});

test('roster beyond the selected limit reports skipped sessions, not a stream fault', async () => {
  const h = harness({ items: Array.from({ length: 10 }, (_, i) => summary(`s${i}`)) });
  h.plugin.apply(h.ctx); h.render();
  await h.choose(); h.enable(); await tick(); await tick();
  assert.equal(h.streams.length, 8);
  h.render();
  h.find('span', n => n.children.some(text => typeof text === 'string' && text.includes('上限') && text.includes('(2)')));
  assert.ok(!h.statusText().includes('部分會話'));
  h.unmount(); h.dispose();
});

test('joining mid-turn degrades one session without silencing the others', async () => {
  const h = harness({ items: [summary('s1'), summary('s2')] });
  const p = pack(); p.settings = { approvalReminder: { enabled: false, intervalMs: 5000 } };
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  for (const stream of h.streams) stream.push({ type: 'ready' });
  const before = h.sounds.length;
  h.streamFor('s1').push(event('tool/call', 1, { turn: 4, callId: 'x', name: 'read' }));
  await tick();
  assert.equal(h.sounds.length, before, 'unpaired tool call stays silent');
  h.streamFor('s1').push(event('approval/asked', 2, { id: 'a' }));
  await tick();
  assert.ok(h.sounds.length > before, 'approvals still alert in degraded mode');
  h.streamFor('s1').push(event('turn/end', 3, { turn: 4, reason: { kind: 'completed' } }));
  await tick();
  const afterEnd = h.sounds.length;
  h.streamFor('s1').push(event('turn/start', 4, { turn: 5 }));
  h.streamFor('s1').push(event('tool/call', 5, { turn: 5, callId: 'y', name: 'read' }));
  await tick();
  assert.ok(h.sounds.length > afterEnd, 'full fidelity resumes after the next turn');
  h.unmount(); h.dispose();
});

test('runaway pending events drop only that session and mark partial', async () => {
  const h = harness({ items: [summary('s1'), summary('s2')] });
  const p = pack(); p.settings = { approvalReminder: { enabled: true, intervalMs: 60000 } };
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  const s1 = h.streamFor('s1'), s2 = h.streamFor('s2');
  s1.push({ type: 'ready' }); s2.push({ type: 'ready' });
  for (let i = 0; i < 256; i++) s1.push(event('approval/asked', i + 1, { id: String(i) }));
  await tick();
  s1.push(event('approval/asked', 257, { id: 'overflow' }));
  await tick();
  await h.advance(800); // expire duck windows before counting reminders
  h.render();
  assert.equal(s1.signal.aborted, true);
  assert.equal(h.statusText().includes('部分會話'), true);
  assert.equal(h.timers.size, 0, 'dropped session reminders are cleared');
  assert.equal(s2.signal.aborted, false, 'the other session keeps monitoring');
  s2.push(event('approval/asked', 1, { id: 'ok' }));
  await tick(); await h.advance(800);
  assert.equal(h.timers.size, 1);
  h.unmount(); h.dispose();
});

test('a faulted session is not silently resubscribed by roster refreshes', async () => {
  const h = harness();
  h.plugin.apply(h.ctx); h.render();
  await h.choose(); h.enable(); await tick(); await tick();
  const s1 = h.streamFor('s1'); s1.push({ type: 'ready' });
  for (let i = 0; i < 257; i++) s1.push(event('compaction/start', i + 1, { compactionId: String(i) }));
  await tick();
  assert.equal(s1.signal.aborted, true);
  const calls = h.listCalls();
  h.fire('api-session/added', summary('s1'));
  await tick(); await tick();
  assert.equal(h.listCalls(), calls + 1);
  assert.ok(!h.streamFor('s1'), 'faulted session stays dropped until re-enable');
  h.unmount(); h.dispose();
});

test('a roster refresh respects the retry backoff after a stream ends', async () => {
  const h = harness();
  h.plugin.apply(h.ctx); h.render();
  await h.choose(); h.enable(); await tick(); await tick();
  const s1 = h.streamFor('s1');
  s1.end();
  await tick(); h.render();
  assert.equal(h.statusText().includes('部分會話'), true);
  h.fire('api-session/added', summary('s1'));
  await tick(); await tick();
  await h.advance(999); assert.equal(h.streamFor('s1'),undefined);
  await h.advance(1); await tick();
  assert.ok(h.streamFor('s1') && h.streamFor('s1') !== s1);
  assert.equal(h.streams.length,2);
  h.unmount(); h.dispose();
});

test('connection reset replaces the old stream and clears pending reminders', async () => {
  const h = harness();
  const p = pack(); p.settings = { approvalReminder: { enabled: true, intervalMs: 5000 } };
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  const stream = h.streamFor('s1');
  stream.push({ type: 'ready' });
  stream.push(event('approval/asked', 1, { id: 'a' }));
  await tick(); await h.advance(800); assert.equal(h.timers.size, 1);
  h.fire('connection/reset');
  h.render();
  await tick();
  assert.equal(stream.signal.aborted, true);
  assert.deepEqual([...h.timers.values()].map(x=>x.delay),[10000], 'only new subscription watchdog remains');
  const next = h.streamFor('s1'); assert.ok(next && next !== stream);
  next.push({type:'ready'}); await tick(); h.render(); assert.match(h.statusText(), /正在監聽/);
  assert.equal(h.timers.size,0);
  h.unmount(); h.dispose();
});

test('disable stops every stream and clears reminders', async () => {
  const h = harness({ items: [summary('s1'), summary('s2')] });
  const p = pack(); p.settings = { approvalReminder: { enabled: true, intervalMs: 5000 } };
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  h.streamFor('s1').push({ type: 'ready' });
  h.streamFor('s1').push(event('approval/asked', 1, { id: 'a' }));
  await tick(); await h.advance(800);
  assert.deepEqual([...h.timers.values()].map(x=>x.delay).sort((a,b)=>a-b),[5000,10000]);
  h.disable();
  await tick();
  assert.ok(h.streams.every((s) => s.signal.aborted));
  assert.equal(h.timers.size, 0);
  h.unmount(); h.dispose();
});

test('reports unavailable event streams without subscribing', async () => {
  const h = harness({ remote: 'noList' });
  h.plugin.apply(h.ctx); h.render();
  await h.choose(); h.enable(); await tick(); await tick();
  assert.equal(h.statusText().includes('即時事件流不可用'), true);
  assert.equal(h.streams.length, 0);
  h.unmount(); h.dispose();
});

test('roster listeners ride the forwarded event channel and tolerate its absence', async () => {
  const h = harness(); h.plugin.apply(h.ctx); h.render();
  assert.ok(h.handlers.has('api-session/added') && h.handlers.has('api-session/removed') && h.handlers.has('api-session/status'));
  const count = (name) => (h.handlers.get(name) ?? []).length;
  h.unmount(); h.dispose();
  assert.equal(count('api-session/added'), 0, '$on subscriptions leave with the plugin fiber');
  const bare = harness({ remote: 'no$on' }); bare.plugin.apply(bare.ctx); bare.render();
  assert.equal((bare.handlers.get('api-session/added') ?? []).length, 0);
  bare.unmount(); bare.dispose();
});

test('invalid replacement preserves the previous pack', async () => {
  const h = harness(); h.plugin.apply(h.ctx); h.render();
  await h.choose();
  assert.equal(h.statusText().includes('音效包已載入'), true);
  await h.choose(file({ format: 'invalid' }));
  assert.equal(h.statusText().includes('音效包無效'), true);
  assert.equal(h.find('button', (n) => n.children.includes('啟用自動音效')).props.disabled, false);
  h.unmount(); h.dispose();
});

test('pending playback does not block approval asked or decided events', async () => {
  const h = harness({ pendingPlay: true });
  const p = pack(); p.settings = { approvalReminder: { enabled: true, intervalMs: 2000 } };
  h.plugin.apply(h.ctx); h.render();
  try {
    await h.choose(file(p)); h.enable(); await tick(); await tick();
    const stream = h.streamFor('s1');
    stream.push({ type: 'ready' });
    stream.push(event('approval/asked', 1, { id: 'a' }));
    stream.push(event('approval/asked', 2, { id: 'b' }));
    await tick();
    await h.advance(800); // expire duck windows before counting reminders
    assert.equal(h.timers.size, 1);
    stream.push(event('approval/decided', 3, { id: 'a', outcome: 'allowed-once' }));
    await tick(); await h.advance(800); // the decision's own cue duck expires
    assert.equal(h.timers.size, 1, 'another approval remains pending');
    stream.push(event('approval/decided', 4, { id: 'b', outcome: 'allowed-once' }));
    await tick(); await h.advance(800);
    assert.equal(h.timers.size, 0, 'the last decision cancels the reminder');
  } finally { h.unmount(); h.dispose(); }
});

test('custom background follows live activity and stops at turn end', async () => {
  const h = harness();
  const p = pack();
  p.rules['bgm.thinking'] = p.rules.start;
  p.rules['bgm.executing'] = p.rules.start;
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  const stream = h.streamFor('s1');
  stream.push({ type: 'ready' });
  stream.push(event('turn/start', 1, { turn: 1 })); await tick();
  const thinking = h.sounds.find((sound) => sound.loop);
  assert.ok(thinking);
  stream.push(event('tool/call', 2, { turn: 1, callId: 'x', name: 'read' })); await tick();
  await h.advance(500); // previous phase fades out over 450 ms
  assert.equal(thinking.paused, true);
  const executing = h.sounds.filter((sound) => sound.loop).at(-1);
  assert.notEqual(executing, thinking);
  stream.push(event('turn/end', 3, { turn: 1, reason: { kind: 'completed' } })); await tick();
  await h.advance(500); // fade-out (450 ms) releases the track asynchronously
  assert.equal(executing.paused, true);
  h.unmount(); h.dispose();
});

test('four bus sliders reach currently playing loops and effects independently', async () => {
  const h = harness();
  const p = pack();
  p.rules['bgm.thinking'] = p.rules.start;
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  const stream = h.streamFor('s1');
  stream.push({ type: 'ready' });
  stream.push(event('turn/start', 1, { turn: 1 })); await tick();
  const loop = h.sounds.find((sound) => sound.loop);
  // The enable() preview plays `complete` (alert bus) first; the turn/start
  // effect is the latest non-loop sound.
  const effect = h.sounds.filter((sound) => !sound.loop).at(-1);
  // Unity buses preserve the variant gain.
  assert.equal(effect.volume, 0.8);
  // BGM fades in from silence over 350 ms and is ducked by the sfx cue.
  assert.equal(loop.volume, 0, 'fade-in starts silent');
  await h.advance(200);
  assert.ok(loop.volume > 0 && loop.volume < 0.8, 'mid-fade is between silence and full');
  await h.advance(400);
  // Both the 350 ms fade-in and the 320 ms duck window have elapsed.
  assert.equal(loop.volume, 0.8, 'fully faded in and duck restored');
  const slider = (label) => h.find('input', (n) => n.props.type === 'range' && n.props['aria-label'] === label);
  slider('操作音效').props.onChange({ target: { value: '0.2' } });
  slider('操作音效').props.onChange({ target: { value: '0.2' } });
  assert.equal(effect.volume, 0.2 * 0.8, 'sfx bus change reaches the effect only');
  slider('背景音樂').props.onChange({ target: { value: '0.1' } });
  assert.equal(loop.volume, 0.1 * 0.8, 'bgm bus change reaches the loop only');
  assert.equal(effect.volume, 0.2 * 0.8);
  slider('主音量').props.onChange({ target: { value: '0.25' } });
  assert.equal(effect.volume, 0.25 * 0.2 * 0.8, 'master scales every bus');
  assert.equal(loop.volume, 0.25 * 0.1 * 0.8);
  h.unmount(); h.dispose();
});

test('mute stops active sounds without dropping sessions', async () => {
  const h = harness();
  const p = pack(); p.rules['bgm.thinking'] = p.rules.start;
  h.plugin.apply(h.ctx); h.render();
  await h.choose(file(p)); h.enable(); await tick(); await tick();
  const stream = h.streamFor('s1');
  stream.push({ type: 'ready' });
  stream.push(event('turn/start', 1, { turn: 1 })); await tick();
  const loop = h.sounds.find((sound) => sound.loop);
  h.find('button', (n) => n.children.includes('靜音')).props.onClick(); h.render();
  assert.equal(loop.paused, true);
  stream.push(event('turn/start', 2, { turn: 2 }));
  await tick();
  assert.equal(h.streamFor('s1') && !h.streamFor('s1').signal.aborted, true, 'monitoring continues while muted');
  h.unmount(); h.dispose();
});

test('a stale failing file read cannot overwrite the newer pack status', async () => {
  const h = harness(); h.plugin.apply(h.ctx); h.render();
  let reject;
  const old = { size: 10, text: () => new Promise((_, fail) => { reject = fail; }) };
  const earlier = h.choose(old);
  await h.choose();
  reject(new Error('late failure'));
  await earlier; await tick(); h.render();
  assert.equal(h.statusText().includes('音效包已載入'), true);
  h.unmount(); h.dispose();
});

test('a late playback rejection after reset cannot change reconnect status', async () => {
  const h = harness({ pendingPlay: true });
  const p = pack(); p.settings = { approvalReminder: { enabled: true, intervalMs: 2000 } };
  h.plugin.apply(h.ctx); h.render();
  try {
    await h.choose(file(p)); h.enable(); await tick(); await tick();
    h.streamFor('s1').push({ type: 'ready' });
    h.streamFor('s1').push(event('approval/asked', 1, { id: 'a' }));
    await tick(); await h.advance(800); assert.equal(h.timers.size, 1);
    h.fire('connection/reset'); h.render();
    h.sounds.forEach((sound) => sound.rejectPlay(new Error('late failure')));
    await tick(); h.render();
    assert.match(h.statusText(), /正在連接/);
    assert.deepEqual([...h.timers.values()].map(x=>x.delay),[10000]);
    h.streamFor('s1').push({type:'ready'}); await tick();
    assert.equal(h.timers.size, 0);
  } finally { h.unmount(); h.dispose(); }
});

test('periodic approval reminders reschedule and stop after the decision', async () => {
  const h = harness();
  const p = pack(); p.settings = { approvalReminder: { enabled: true, intervalMs: 2000 } };
  h.plugin.apply(h.ctx); h.render();
  try {
    await h.choose(file(p)); h.enable(); await tick(); await tick();
    const stream = h.streamFor('s1');
    stream.push({ type: 'ready' }); stream.push(event('approval/asked', 1, { id: 'a' }));
    await tick(); await h.advance(800); assert.equal(h.timers.size, 1);
    const count = h.sounds.length;
    await h.advance(1199);
    assert.equal(h.sounds.length, count, 'no reminder before 2000 ms');
    await h.advance(1);
    assert.equal(h.sounds.length, count + 1, 'one reminder at 2000 ms');
    await h.advance(700); // only the next reminder should remain
    assert.equal(h.timers.size, 1);
    stream.push(event('approval/decided', 2, { id: 'a', outcome: 'allowed-once' }));
    await tick(); await h.advance(800); assert.equal(h.timers.size, 0);
  } finally { h.unmount(); h.dispose(); }
});

test('the starter archive chooser is explicit and rejects invalid archives', async () => {
  const h = harness(); h.plugin.apply(h.ctx); h.render();
  await h.choose();
  const starterInput = h.find('input', (n) => n.props.type === 'file' && n.props.accept.includes('tgz'));
  starterInput.props.onChange({ target: { files: [{ size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }], value: '' } });
  h.render(); await tick(); h.render();
  assert.equal(h.statusText().includes('無法識別原始壓縮檔'), true);
  assert.equal(h.find('button', (n) => n.children.includes('啟用自動音效')).props.disabled, false, 'the previous pack is retained');
  h.unmount(); h.dispose();
});
