import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installUiEvents, uiEventIds } from '../src/ui-events.js';

function surface() {
  const hooks = new Map();
  return {
    addEventListener(key, fn, options) {
      assert.deepEqual(options, { capture: true, passive: true });
      hooks.set(key, fn);
    },
    removeEventListener(key, fn, capture) {
      assert.equal(hooks.get(key), fn); assert.equal(capture, true); hooks.delete(key);
    },
    fire(key, target = this, event = {}) { hooks.get(key)?.({ target, ...event }); },
    hooks,
  };
}
function source(value) {
  const observers = new Set();
  return {
    getSnapshot: () => value, subscribe(fn) { observers.add(fn); return () => observers.delete(fn); },
    set(next) { value = next; for (const fn of observers) fn(); }, observers,
  };
}
function node(...tags) {
  const attrs = new Map();
  return {
    attrs, nodeType: 1, isConnected: true, contains(other) { return other === this; },
    getAttribute: attr => attrs.get(attr), hasAttribute: attr => attrs.has(attr),
    matches: selector => selector.split(',').some(tag => tags.includes(tag)),
    closest(selector) { return this.matches(selector) ? this : null; },
    get value() { throw Error('must not read input'); },
  };
}
function harness(options = {}) {
  const win = surface(), doc = surface(), timers = new Map(), handlers = new Map(), slots = new Map();
  const state = source('connected'), panelInfo = source({activePanelId:null}), openTabs = source([]), fileUploads = source({});
  const providers = { connection:{state}, layout:{panelInfo}, sidebarRight:{openTabs}, conversation:{fileUploads} };
  const ctx = {
    get: key => providers[key],
    on(key, fn) { handlers.set(key, fn); return () => handlers.delete(key); },
    slots: {
      inject(key, run) { return run(); },
      register({ name }, component) { slots.set(name, component); return () => slots.delete(name); },
    },
  };
  const refs = new Map(), unmount = new Map(); let current;
  const React = {
    useRef(initial) { if (!refs.has(current)) refs.set(current, {current:initial}); return refs.get(current); },
    useEffect(run) { unmount.set(current, run()); },
  };
  function render(key, props = {}) { current = key; assert.equal(slots.get(key)(props), null); }
  const heard = [], rows = [];
  let time = 0, serial = 0;
  const dispose = installUiEvents({ ctx, React, win, doc, now:() => time,
    setTimer(run, ms) { timers.set(++serial, { run, at: time + ms }); return serial; },
    clearTimer(id) { timers.delete(id); },
    emit(ids) { heard.push(ids[0]); rows.push(ids); }, ...options });
  function advance(ms = 0) {
    time += ms;
    for (const [id, { run, at }] of [...timers]) if (at <= time) { timers.delete(id); run(); }
  }
  function close() {
    dispose(); dispose();
    for (const list of [doc.hooks, win.hooks, handlers, timers, slots, state.observers, panelInfo.observers,
      fileUploads.observers, openTabs.observers]) assert.equal(list.size, 0);
  }
  return { heard, rows, doc, win, advance, state, fileUploads, openTabs, panelInfo, handlers, render,
    unmount, ready:dispose.ready, close, timers };
}

test('all UI ids exercised via browser actions, Cordis state transitions and additive slots', async () => {
  const h = harness(), { doc, win, heard } = h;
  h.ready(); h.ready(); assert.deepEqual(heard, []);
  doc.fire('keydown'); doc.fire('pointerdown'); assert.deepEqual(heard, ['ui_startup']);
  h.advance(40000); doc.fire('pointermove'); h.advance(20000);
  assert.deepEqual(heard, ['ui_startup']);
  h.advance(40000); doc.fire('wheel'); assert.deepEqual(heard.slice(-2), ['user_inactive','user_return']);
  for (const type of ['focus','blur','offline','online','pagehide']) win.fire(type);
  doc.hidden = true; doc.fire('visibilitychange'); doc.hidden = false; doc.fire('visibilitychange');
  h.handlers.get('slots/changed')('test'); h.handlers.get('slots/changed')('test');
  h.handlers.get('connection/reset')();
  for (const state of ['disconnected','connecting','connecting','connected']) h.state.set(state);
  h.handlers.get('connection/reset')();
  assert.deepEqual(heard.slice(-5), ['slots_change','connected','offline','reconnecting','online']);
  assert.deepEqual(h.rows.at(-1), ['online','connected']);
  h.panelInfo.set({activePanelId:'plugins'});
  h.openTabs.set([{tabId:1,kind:'text'}]); h.openTabs.set([{tabId:1,kind:'text'}]);
  h.fileUploads.set({a:{status:'uploading'}, b:{status:'uploading'}});
  h.fileUploads.set({a:{status:'ready'}, b:{status:'error'}});
  h.fileUploads.set({a:{status:'ready'}});
  assert.deepEqual(heard.slice(-4), ['ui_tab_switch','ui_preview','ui_upload_complete','ui_upload_error']);
  for (const wide of [true,false,true]) h.render('sidebar.footer.action', { wide });
  assert.deepEqual(heard.slice(-2), ['ui_sidebar_close','ui_sidebar_open']);
  for (let i=0;i<2;i++) { h.render('settings.action'); h.unmount.get('settings.action')(); }
  await Promise.resolve(); assert.deepEqual(heard.slice(-2), ['ui_settings_open','ui_settings_close']);
  const draft = (id, ids, phase = 'plain') => h.render('conversation.composer.dock', {
    sessionId:id, useInput: fn => fn({attachmentIds:ids, phase, get draft() { throw Error('private draft'); }}),
  });
  draft('x', ['a']); draft('y', []); draft('y',['a']); draft('y',[]);
  draft('z',['a'],'sending'); draft('z',[]);
  assert.deepEqual(heard.slice(-2), ['ui_attachment_add','ui_attachment_remove']);
  const text = node('textarea'); doc.fire('focusin', text); doc.fire('focusin', node('input[type="search"]','[type="search"]'));
  doc.fire('input', text, {inputType:'insertText'}); doc.fire('input', text, {inputType:'insertCompositionText'});
  doc.fire('beforeinput',text,{inputType:'deleteContentBackward'}); doc.fire('paste',text);
  doc.fire('copy',text); doc.fire('copy',node('pre'));
  doc.fire('dragenter',text,{dataTransfer:{types:['Files']}});
  assert.deepEqual(heard.slice(-8), ['ui_input_focus','ui_search','ui_typing','ui_backspace','ui_paste','ui_copy','ui_copy_code','ui_drag_enter']);
  const btn = node('button'); doc.fire('pointerover',btn); doc.fire('click',btn);
  for (const role of ['dialog','menu']) {
    const node1 = node(`[role="${role}"]`);
    doc.fire('focusin',node1); doc.fire('focusout',node1,{relatedTarget:btn});
  }
  assert.deepEqual(heard.slice(-6), ['ui_hover','ui_click','ui_dialog_open','ui_dialog_close','ui_menu_open','ui_menu_close']);
  for (const tag of ['[role="switch"]','[data-variant="think"]','[data-tool]']) {
    const button = node('button',tag,'[data-disclosure-row]');
    const attr = tag === '[role="switch"]' ? 'aria-checked' : 'aria-expanded';
    button.attrs.set(attr,'false'); doc.fire('click',button); h.advance(); // refused
    for (const value of ['true','false']) { doc.fire('click',button); button.attrs.set(attr,value); h.advance(); }
  }
  assert.deepEqual(heard.slice(-6), ['ui_toggle_on','ui_toggle_off','ui_thinking_open','ui_thinking_close','ui_tool_open','ui_tool_close']);
  const expected = ['b','c'].flatMap(letter=>readFileSync(new URL(`../src/slots-${letter}.txt`,import.meta.url),'utf8').trim().split(/\r?\n/))
    .map(row=>row.split(/\s+/)).filter(([n])=>n>=276&&n<=281 || +n===291 || n>=302&&n<=338&&+n!==312 || n>=376&&n<=377)
    .map(([,id])=>id).sort();
  assert.deepEqual([...uiEventIds].sort(), expected);
  assert.deepEqual(heard.sort(), expected);
  h.close();
});

test('disabled UI leaves requested network events intact; disabled network and stale callbacks are quiet', () => {
  let active=false, net=true;
  const h = harness({active:()=>active, networkActive:()=>net}); h.ready();
  h.doc.fire('click', {closest(){throw Error('must skip target');}});
  h.win.fire('offline'); h.state.set('disconnected'); h.win.fire('focus'); h.advance(70000);
  assert.deepEqual(h.heard,['network_offline','offline']); assert.equal(h.timers.size,0);
  net=false; h.win.fire('online'); h.handlers.get('connection/reset')();
  active=true; h.ready(); h.doc.fire('pointerdown');
  const control=node('button','[role="switch"]'); control.attrs.set('aria-checked','false');
  h.doc.fire('click',control); control.attrs.set('aria-checked','true'); active=false; h.ready(); h.advance();
  assert.deepEqual(h.heard,['network_offline','offline','ui_startup']); assert.equal(h.timers.size,0);
  active=true; h.ready(); h.doc.fire('click',control); h.close();
});

test('no spurious password, simulated, nested focus or out-of-scope sounds', () => {
  const h=harness(), password=node('input[type="password"]','[role="textbox"]');
  for (const type of ['focusin','input','paste','copy','beforeinput']) h.doc.fire(type,password,{inputType:'insertText'});
  h.doc.fire('click',node('button'),{isTrusted:false}); h.win.fire('focus',node('textarea'));
  h.doc.fire('pointerover',node('button'),{pointerType:'touch'}); h.doc.fire('dragenter',node(),{dataTransfer:{types:['text/plain']}});
  h.fileUploads.set({a:{status:'ready'}}); h.openTabs.set([{kind:'terminal',tabId:42}]);
  assert.deepEqual(h.heard, []); h.close();
  const noPage=installUiEvents({emit:assert.fail,ctx:{},win:null}); noPage.ready(); noPage();
});

test('ARIA changes are checked after the handler and copy-code excludes the wrap control', () => {
  const h = harness(), { doc } = h;
  const tab = node('[role="tab"]'), menu = node('button','[aria-haspopup="menu"]');
  tab.attrs.set('aria-selected','false'); doc.fire('click',tab); tab.attrs.set('aria-selected','true');
  menu.attrs.set('aria-expanded','false'); doc.fire('click',menu); menu.attrs.set('aria-expanded','true');
  assert.deepEqual(h.heard, []); h.advance();
  const wrap = node('button','[data-code-block-banner]'); wrap.attrs.set('aria-pressed','false');
  doc.fire('click',wrap); doc.fire('click',node('button','[data-code-block-banner]'));
  assert.deepEqual(h.heard, ['ui_tab_switch','ui_menu_open','ui_click','ui_copy_code']);
  const removed = node('[role="dialog"]'); doc.fire('focusout',removed); removed.isConnected = false;
  h.advance(); assert.equal(h.heard.at(-1),'ui_dialog_close'); h.close();
});
