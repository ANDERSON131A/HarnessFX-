// Browser actions are local. Only event identifiers leave this adapter; do not
// read input values, keys, clipboard payloads, file data, text or URLs.
export const uiEventIds = Object.freeze([
  'connected', 'offline', 'online', 'reconnecting', 'network_offline', 'network_online', 'slots_change',
  'ui_startup', 'ui_exit', 'ui_click', 'ui_hover', 'ui_toggle_on', 'ui_toggle_off',
  'ui_menu_open', 'ui_menu_close', 'ui_dialog_open', 'ui_dialog_close', 'ui_tab_switch',
  'ui_sidebar_open', 'ui_sidebar_close', 'ui_settings_open', 'ui_settings_close', 'ui_search',
  'ui_input_focus', 'ui_typing', 'ui_backspace', 'ui_paste', 'ui_copy', 'ui_copy_code',
  'ui_drag_enter', 'ui_attachment_add', 'ui_attachment_remove', 'ui_upload_complete', 'ui_upload_error',
  'ui_preview', 'ui_thinking_open', 'ui_thinking_close', 'ui_tool_open', 'ui_tool_close',
  'ui_focus', 'ui_blur', 'ui_hidden', 'ui_visible', 'user_inactive', 'user_return',
]);

export function installUiEvents({ ctx, React, emit, active = () => true, networkActive = active,
  win = globalThis.window, doc = win?.document,
  now = Date.now, idleMs = 60000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const cleanups = [], recent = new Map(), pending = new Set();
  let disposed = false, ready = false, started = false, idle = false, idleTimer = null, lastActivity = now();
  function send(id, delay = 0, fallback) {
    const network = /^(?:connected|offline|online|reconnecting|network_offline|network_online)$/.test(id);
    if (disposed || !(network ? networkActive() : active())) return;
    if (delay) {
      const time = now();
      if (time - recent.get(id) < delay) return;
      recent.set(id, time);
    }
    emit(fallback ? [id, fallback] : [id]);
  }
  function keep(dispose) { if (typeof dispose === 'function') cleanups.push(dispose); }
  function listen(target, type, handler, wanted = active) {
    if (!target?.addEventListener) return;
    const listener = event => { if (!disposed && event.isTrusted !== false && wanted()) handler(event); };
    target.addEventListener(type, listener, { capture: true, passive: true });
    keep(() => target.removeEventListener(type, listener, true));
  }
  function watch(source, select, change) {
    if (!source?.subscribe || !source.getSnapshot) return;
    let last = select(source.getSnapshot());
    keep(source.subscribe(() => {
      if (disposed) return;
      const prior = last;
      last = select(source.getSnapshot());
      if (prior !== last) change(last, prior);
    }));
  }
  function startup() {
    if (ready && !started) { started = true; send('ui_startup'); }
  }
  function checkIdle() {
    idleTimer = null;
    if (disposed || !active()) return;
    const left = lastActivity + idleMs - now();
    if (left > 0) idleTimer = setTimer(checkIdle, left);
    else { idle = true; send('user_inactive'); }
  }
  function activity() {
    lastActivity = now();
    if (idle) { idle = false; send('user_return', 500); }
    if (ready && idleTimer === null) idleTimer = setTimer(checkIdle, idleMs);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (idleTimer !== null) clearTimer(idleTimer);
    for (const timer of pending) clearTimer(timer);
    pending.clear();
    while (cleanups.length) { try { cleanups.pop()(); } catch { /* independent disposers */ } }
  }
  dispose.ready = () => {
    if (disposed || !doc?.addEventListener) return;
    if (!active()) {
      if (idleTimer !== null) clearTimer(idleTimer);
      idleTimer = null; idle = ready = false;
      return;
    }
    if (ready && (idle || idleTimer !== null)) return;
    ready = true;
    activity();
    if (win?.navigator?.userActivation?.hasBeenActive) startup();
  };

  // A reset and the observed 'connected' state describe the same generation.
  let recovering = false;
  const service = key => {
    try { return ctx?.get?.(key); } catch { return undefined; }
  };
  const connection = service('connection')?.state;
  watch(connection, state => state, (state, prior) => {
    if (state === 'disconnected' || (state === 'connecting' && prior === 'connected')) {
      recovering = true; send('offline');
    }
    if (state === 'connecting' && recovering) send('reconnecting');
  });
  keep(ctx?.on?.('connection/reset', () => {
    if (recovering) send('online', 0, 'connected'); else send('connected');
    recovering = false;
  }));
  keep(ctx?.on?.('slots/changed', () => { if (ready) send('slots_change', 750); }));
  watch(service('layout')?.panelInfo, state => state?.activePanelId, () => send('ui_tab_switch', 100));
  watch(service('sidebarRight')?.openTabs, tabs => new Set(tabs.filter(tab => tab.kind === 'text').map(tab => tab.tabId)),
    (tabs, prior) => { for (const tab of tabs) if (!prior.has(tab)) { send('ui_preview'); break; } });
  // Keep only status strings, never receipt data, error messages or file metadata.
  watch(service('conversation')?.fileUploads,
    rows => new Map(Object.keys(rows).map(id => [id, rows[id].status])), (rows, prior) => {
      for (const [id, status] of rows) if (prior.get(id) === 'uploading') {
        if (status === 'ready') send('ui_upload_complete', 200);
        if (status === 'error') send('ui_upload_error', 200);
      }
    });
  if (!doc?.addEventListener) return dispose;

  // Additive list slots, not replacements for DSH controls. No visible nodes.
  if (React?.useRef && React?.useEffect && ctx?.slots?.inject) {
    const seat = (name, component) => keep(ctx.slots.inject(name, () =>
      ctx.slots.register({ name, id: 'harnessfx-observer' }, component)));
    seat('sidebar.footer.action', function Sidebar({ wide }) {
      const previous = React.useRef(wide);
      React.useEffect(() => {
        if (previous.current !== wide) send(wide ? 'ui_sidebar_open' : 'ui_sidebar_close');
        previous.current = wide;
      }, [wide]);
      return null;
    });
    let settingsVisible = false;
    seat('settings.action', function Settings() {
      React.useEffect(() => {
        if (!settingsVisible) send('ui_settings_open');
        // Ignore StrictMode's immediate teardown/remount.
        const ticket = {};
        settingsVisible = ticket;
        return () => queueMicrotask(() => {
          if (settingsVisible === ticket) { settingsVisible = false; send('ui_settings_close'); }
        });
      }, []);
      return null;
    });
    seat('conversation.composer.dock', function Attachments({ useInput, sessionId }) {
      const ids = useInput(state => state.attachmentIds);
      const phase = useInput(state => state.phase);
      const previous = React.useRef(null);
      React.useEffect(() => {
        const old = previous.current;
        const next = new Set(ids);
        previous.current = { sessionId, ids: next, phase };
        if (!old || old.sessionId !== sessionId) return;
        if (ids.some(id => !old.ids.has(id))) send('ui_attachment_add');
        if (old.phase === 'plain' && phase === 'plain' && [...old.ids].some(id => !next.has(id))) send('ui_attachment_remove');
      }, [sessionId, ids, phase]);
      return null;
    });
  }

  for (const name of ['focus', 'blur', 'online', 'offline', 'pagehide']) {
    listen(win, name, event => {
      if (event.target !== win) return; // Focus/blur are also captured from individual inputs.
      send(({ focus:'ui_focus', blur:'ui_blur', online:'network_online', offline:'network_offline', pagehide:'ui_exit' })[name]);
    }, name === 'online' || name === 'offline' ? networkActive : active);
  }
  listen(doc, 'visibilitychange', () => {
    send(doc.hidden ? 'ui_hidden' : 'ui_visible');
    if (!doc.hidden) activity();
  });
  for (const event of ['pointerdown', 'keydown', 'touchend']) listen(doc, event, () => { activity(); startup(); });
  for (const event of ['wheel','pointermove']) listen(doc, event, activity);

  // Examine only the immediate event's semantic control and its state. Never
  // enumerate the document or watch the conversation tree for mutations.
  const near = (target, selector) => target?.closest?.(selector);
  const button = 'button,[role="button"],[role="switch"],[role="tab"],[role="menuitem"]';
  const sensitive = t => near(t, 'input[type="password"],[autocomplete*="password"],[autocomplete="one-time-code"]');
  const editable = t => !sensitive(t) &&
    near(t, 'textarea,input:not([type]),input[type="text"],input[type="search"],[contenteditable="true"],[contenteditable=""],[role="textbox"],[role="searchbox"]');
  // A microtask in a capture listener can run *before* the target's React handler.
  const after = callback => {
    const timer = setTimer(() => { pending.delete(timer); if (!disposed && active()) callback(); }, 0);
    pending.add(timer);
  };
  function changed(element, attr, yes, no) {
    const before = element.getAttribute(attr);
    // React commits the chosen state after capture; no sound for a rejected click.
    after(() => {
      const value = element.getAttribute(attr);
      if (value !== before && (value === 'true' || value === 'false')) {
        if (value === 'true') send(yes, 100); else if (no) send(no, 100);
      }
    });
  }
  listen(doc, 'click', ({ target }) => {
    const control = near(target, button);
    if (!control || control.disabled || control.getAttribute('aria-disabled') === 'true') return;
    if (control.matches('[role="switch"]')) return changed(control, 'aria-checked', 'ui_toggle_on', 'ui_toggle_off');
    if (control.matches('[role="tab"]')) return changed(control, 'aria-selected', 'ui_tab_switch');
    if (near(control, '[data-code-block-banner]') && !control.hasAttribute('aria-pressed')) return send('ui_copy_code', 150, 'ui_copy');
    if (control.hasAttribute('aria-expanded')) {
      if (control.matches('[aria-haspopup="menu"]')) return changed(control, 'aria-expanded', 'ui_menu_open', 'ui_menu_close');
      if (near(control, '[data-disclosure-row]')) {
        if (near(control, '[data-variant="think"]')) return changed(control, 'aria-expanded', 'ui_thinking_open', 'ui_thinking_close');
        if (near(control, '[data-tool]')) return changed(control, 'aria-expanded', 'ui_tool_open', 'ui_tool_close');
      }
    }
    if (!near(control, '[data-sidebar-toggle],[data-sidebar-opener]')) send('ui_click', 90);
  });
  listen(doc, 'pointerover', ({ target, relatedTarget, pointerType }) => {
    if (pointerType === 'touch') return;
    const control = near(target, button);
    if (control && !control.disabled && !(relatedTarget?.nodeType && control.contains(relatedTarget))) send('ui_hover', 400);
  });
  listen(doc, 'change', ({ target }) => {
    if (target?.type === 'checkbox') send(target.checked ? 'ui_toggle_on' : 'ui_toggle_off', 100);
  });
  const surface = '[role="dialog"],[role="alertdialog"],dialog,[role="menu"]';
  function focusSurface(target, other, open) {
    const node = near(target, surface);
    if (!node || (other?.nodeType && node.contains(other)) || node.matches('[data-shortcut-modal="settings"]')) return;
    const type = node.matches('[role="menu"]') ? 'menu' : 'dialog';
    send(`ui_${type}_${open ? 'open' : 'close'}`, 100);
  }
  listen(doc, 'focusin', ({ target, relatedTarget }) => {
    focusSurface(target, relatedTarget, true);
    if (editable(target)) send(near(target, '[type="search"],[role="searchbox"],[data-search-field],[data-files-search]') ? 'ui_search' : 'ui_input_focus');
  });
  listen(doc, 'focusout', ({ target, relatedTarget }) => {
    if (relatedTarget) focusSurface(target, relatedTarget, false);
    else {
      const node = near(target, surface);
      if (node) after(() => { if (!node.isConnected) focusSurface(node, null, false); });
    }
  });
  listen(doc, 'close', ({ target }) => { if (target?.tagName === 'DIALOG') send('ui_dialog_close', 100); });
  listen(doc, 'input', ({ target, inputType }) => {
    if (editable(target) && /^(insertText|insertCompositionText|insertLineBreak|insertParagraph)$/.test(inputType)) send('ui_typing', 160);
  });
  listen(doc, 'beforeinput', ({ target, inputType }) => {
    if (editable(target) && /^delete/.test(inputType)) send('ui_backspace', 160);
  });
  listen(doc, 'paste', ({ target }) => { if (editable(target)) send('ui_paste'); });
  listen(doc, 'copy', ({ target }) => {
    if (sensitive(target)) return;
    if (near(target, 'pre,code,[data-code-block-content]')) send('ui_copy_code', 150, 'ui_copy');
    else send('ui_copy', 150);
  });
  listen(doc, 'dragenter', event => {
    if (!event.relatedTarget && event.dataTransfer?.types?.includes('Files')) send('ui_drag_enter', 800);
  });
  return dispose;
}
