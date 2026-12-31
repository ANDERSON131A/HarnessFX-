import { randomUUID } from 'node:crypto';
import { liveMetrics } from './live-client.js';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin' };
const fail = status => new Response(null, {status,headers});
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\x00-\x20\x7f]/.test(id);

// One opaque cursor per browser subscription. Queue only the short gap between
// consecutive polls; an old token can never retrieve a new device's history.
export function installTransport(ctx, liveIds) {
  const allowed = new Set(liveIds), clients = new Map();
  let disposed = false;
  function drop(client) {
    clearTimeout(client.timer);
    clients.delete(client.cursor);
    client.queue.length = 0;
    client.wake?.(false);
  }
  function reply(client) {
    clients.delete(client.cursor);
    client.cursor = randomUUID();
    clients.set(client.cursor,client);
    client.timer = setTimeout(() => drop(client), 20000);
    client.timer.unref?.();
    const events = client.queue.splice(0).filter(item => Date.now()-item.at < 3000).map(item=>item.event);
    return Response.json({cursor:client.cursor,events},{headers});
  }
  async function resource(request, peer) {
    if (peer?.principal?.kind !== 'owner') return fail(403);
    if (request.method !== 'GET') return fail(405);
    // The DSH resource URL uses a placeholder authority. Use Fetch Metadata
    // and the original HTTP Host for origin checks, not request.url.origin.
    const site = request.headers.get('sec-fetch-site'), origin = request.headers.get('origin');
    if (site && site !== 'same-origin') return fail(403);
    if (origin && !['http:','https:'].some(protocol => origin === `${protocol}//${request.headers.get('host')}`)) return fail(403);
    if (disposed || request.signal.aborted || peer.signal?.aborted) return fail(503);
    const params = new URL(request.url).searchParams, ids = params.getAll('id');
    const global = params.get('global') === '1';
    if (params.getAll('global').length > 1 || (params.has('global') && !global) ||
        (!global && !ids.length) || ids.length > 8 || !ids.every(validId) || params.getAll('cursor').length > 1) return fail(400);
    const scope = JSON.stringify([ids.sort(),global]);
    const client = clients.get(params.get('cursor'));
    if (!client || client.scope !== scope) {
      // Missing, expired, restarted, or changed subscription: baseline only.
      if (clients.size >= 64) return fail(429);
      return reply({scope,ids:new Set(ids),global,queue:[]});
    }
    if (client.wake) return fail(409);
    clearTimeout(client.timer);
    if (client.queue.length) return reply(client);
    return new Promise(resolve => {
      const cancel = () => drop(client);
      client.wake = success => {
        clearTimeout(client.timer);
        request.signal.removeEventListener('abort',cancel);
        peer.signal?.removeEventListener('abort',cancel);
        client.wake = null;
        resolve(success ? reply(client) : fail(503));
      };
      request.signal.addEventListener('abort',cancel,{once:true});
      peer.signal?.addEventListener('abort',cancel,{once:true});
      client.timer = setTimeout(() => client.wake(true),15000);
      client.timer.unref?.();
    });
  }
  ctx.effect(() => {
    const unregister = ctx.webServer.register({kind:'exact',path:'/harnessfx/v1/live',auth:'required',resource});
    return () => {
      disposed = true;
      for (const client of clients.values()) drop(client);
      unregister();
    };
  });
  return (id,ids,rawMetrics) => {
    if (disposed || !clients.size || (id !== null && !validId(id)) || !Array.isArray(ids)) return;
    const keys = [...new Set(ids.filter(key=>typeof key === 'string' && allowed.has(key)))];
    const metrics = id !== null && liveMetrics(rawMetrics);
    if (!keys.length && !metrics) return;
    const item = {at:Date.now(),event:{id,ids:keys,...(metrics ? {metrics} : {})}};
    // reply rotates the cursor, so iterate a snapshot rather than the live Map.
    for (const client of [...clients.values()]) {
      if (id === null ? !client.global : !client.ids.has(id)) continue;
      if (client.queue.length >= 64) client.queue.shift();
      client.queue.push(item);
      client.wake?.(true);
    }
  };
}
