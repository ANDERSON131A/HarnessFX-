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
  function follow(values) {
    const ids = [...new Set(values)].sort().slice(0,8);
    const key = JSON.stringify(ids);
    if (!ids.length) { stop(); return; }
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
        if (cursor) params.set('cursor',cursor);
        const r = await request('/harnessfx/v1/live?'+params, {credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',signal:ctrl.signal});
        if (!r.ok) throw Error('Bridge unavailable');
        const data = await r.json();
        if (active !== ctrl || ctrl.signal.aborted) throw Error('Expired');
        if (typeof data?.cursor !== 'string' || !data.cursor || !Array.isArray(data.events)) throw Error('Invalid event frame');
        const fresh = cursor && data.cursor !== cursor;
        cursor = data.cursor; delay = 1500; report('ready');
        if (fresh) for (const row of data.events) {
          if (!ids.includes(row?.id) || !Array.isArray(row.ids)) continue;
          const cues = row.ids.filter(id=>allowed.has(id));
          if (cues.length && active === ctrl) receive(row.id,cues);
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
