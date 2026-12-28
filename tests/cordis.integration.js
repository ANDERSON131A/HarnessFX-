// Run with the installed DSH Electron Node runtime. Real service access checks;
// synthetic transport, no profile access, conversation data or audio output.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const req = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
const { Context, Service } = req('@deepseek-ai/cordis');
let plugin;
globalThis.window = { __ModuleLoader__: { load(m) { plugin = m.factory(() => ({})); } } };
await import('../client.js');
const root = new Context();
let lists = 0, streams = 0, aborted = 0;
const services = root.plugin({ apply(ctx) {
  class Remote extends Service { $on() { return () => {}; } }
  class Sessions extends Service {
    async list() { lists++; return {ok:true,value:{items:[{sessionId:'test',blank:false}]}}; }
    async *observeEvent(request, signal) {
      assert.equal(request.address.sessionId,'test'); streams++;
      const done = new Promise(resolve => signal.addEventListener('abort', () => { aborted++; resolve(); }, {once:true}));
      yield {type:'ready'}; await done;
    }
  }
  class Settings extends Service { async describe() { return {ok:true,value:{writable:true,namespaces:[{ns:'harnessfx-player',value:{playback:''}}]}}; } }
  class Slots extends Service { inject(_,fn) { return fn(); } register() { return () => {}; } }
  class Locale extends Service { register() { return () => {}; } }
  new Remote(ctx,'remote'); new Sessions(ctx,'remote:session'); new Settings(ctx,'remote:settings');
  new Slots(ctx,'slots'); new Locale(ctx,'locale');
} });
await services;
const fiber = root.plugin(plugin);
try {
  await fiber; await new Promise(setImmediate);
  assert.deepEqual([lists,streams],[1,1]);
  root.emit('connection/reset'); await new Promise(setImmediate);
  assert.deepEqual([lists,streams,aborted],[2,2,1]);
} finally { await fiber.dispose(); await services.dispose(); }
assert.equal(aborted,2);
console.log('Cordis access + deployed local pack: list, subscribe, reconnect, dispose OK');
