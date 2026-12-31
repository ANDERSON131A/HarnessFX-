// Shared by both ends of the bridge. Never copy arbitrary payload properties.
export function liveMetrics(value) {
  if (!value || typeof value !== 'object') return;
  const out = {};
  for (const key of ['tps','estimatedTps']) {
    const n = value[key];
    if (Number.isFinite(n) && n > 0 && n <= 10000) {
      out[key] = n;
      break;
    }
  }
  if (Number.isInteger(value.agents) && value.agents >= 0 && value.agents <= 4096) out.agents = value.agents;
  if (Object.keys(out).length) return out;
}

// A single cancellable, same-origin request for the current session selection.
export function createLiveClient({keys, receive, status, request = (...args)=>fetch(...args)}) {
  const allowed = new Set(keys);
  let active, selection = '', timer, current = 'idle';
  function report(value) {
    if (current !== value) { current = value; status(value); }
  }
  function stop() {
    clearTimeout(timer);
    active?.abort(); active = null; selection = '';
    report('idle');
  }
  function follow(values, includeGlobals = false) {
    const ids = [...new Set(values)].sort().slice(0,8);
    const key = JSON.stringify([ids,includeGlobals]);
    if (!ids.length && !includeGlobals) { stop(); return; }
    if (key === selection) return;
    stop(); selection = key;
    let cursor, delay = 1500;
    report('connecting');
    async function poll() {
      const ctrl = active = new AbortController();
      const watchdog = setTimeout(()=>ctrl.abort(),22000);
      let wait = 60;
      try {
        const params = new URLSearchParams();
        for (const id of ids) params.append('id',id);
        if (includeGlobals) params.set('global','1');
        if (cursor) params.set('cursor',cursor);
        const r = await request('/harnessfx/v1/live?'+params, {credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',signal:ctrl.signal});
        if (!r.ok) throw Error('Bridge unavailable');
        const data = await r.json();
        if (active !== ctrl || ctrl.signal.aborted) throw Error('Expired');
        if (typeof data?.cursor !== 'string' || !data.cursor || !Array.isArray(data.events)) throw Error('Invalid event frame');
        const fresh = cursor && data.cursor !== cursor;
        cursor = data.cursor; delay = 1500; report('ready');
        if (fresh) for (const row of data.events) {
          if (!Array.isArray(row?.ids) || !(row.id === null ? includeGlobals : ids.includes(row.id))) continue;
          const cues = row.ids.filter(id=>allowed.has(id));
          const metrics = row.id !== null && liveMetrics(row.metrics);
          if (active !== ctrl) break;
          if (metrics) receive(row.id,cues,metrics);
          else if (cues.length) receive(row.id,cues);
        }
      } catch {
        if (active !== ctrl) return;
        cursor = undefined; report('offline'); wait = delay; delay = Math.min(delay*2,30000);
      } finally {
        clearTimeout(watchdog);
        if (active === ctrl) timer = setTimeout(poll,wait);
      }
    }
    void poll();
  }
  return {follow,stop};
}
