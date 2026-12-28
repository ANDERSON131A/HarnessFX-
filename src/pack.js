// HFX v1 metadata and selection only. Audio bytes are never decoded here.
export const CUES = Object.freeze(['bgm.thinking','bgm.executing','bgm.waiting','bgm.responding','start','search','read','write','shell','result','agent','agent_return','retry','compact','approval','grant','offline','online','complete','error','cancel','response','ambient']);
export const BUILTINS = Object.freeze(['thinking','executing','waiting','tool','complete','error','cancel','scan','write','agent','approval']);
const builtinSet = new Set(BUILTINS);
const MAX_ASSET = 8 * 1024 * 1024, MAX_TOTAL = 48 * 1024 * 1024;
const clean = (x, max, fallback = '') => typeof x === 'string' ? x.slice(0, max) : fallback;
const number = (x, min, max, fallback) => typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fallback;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Validate and normalize an already-parsed HFX pack without decoding audio.
 * Built-in assets are not supplied by this module. `unsupportedBuiltins`
 * identifies explicit references; inherited cues also require a starter pack.
 */
export function validatePack(raw) {
  if (!object(raw) || raw.format !== 'harnessfx.soundpack' || raw.formatVersion !== 1 || raw.basePack !== 'harnessfx.starter@1') throw new Error('Unsupported HFX format or base pack');
  if (!object(raw.assets)) throw new Error('Missing assets object');
  const entries = Object.entries(raw.assets);
  if (entries.length > 100) throw new Error('Too many assets');
  const assets = Object.create(null);
  let total = 0;
  for (const [id, asset] of entries) {
    if (!/^a_[a-z0-9_-]{1,80}$/i.test(id) || !object(asset) || typeof asset.data !== 'string') throw new Error(`Invalid asset: ${id}`);
    const data = asset.data;
    // Check length before scanning; avoid repeated regex groups on large inputs.
    if (!data.length || data.length > Math.ceil(MAX_ASSET / 3) * 4 || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error(`Invalid or oversized asset: ${id}`);
    const size = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    total += size;
    if (size > MAX_ASSET || total > MAX_TOTAL) throw new Error('Asset size limit exceeded');
    assets[id] = { name: clean(asset.name,160,id), mime: clean(asset.mime,80,'audio/mpeg'), source: clean(asset.source,300), license: clean(asset.license,120), data };
  }
  const m = object(raw.metadata) ? raw.metadata : {};
  const settings = object(raw.settings) ? raw.settings : {};
  const reminder = object(settings.approvalReminder) ? settings.approvalReminder : {};
  const rawRules = object(raw.rules) ? raw.rules : {};
  const rules = Object.create(null), unsupported = new Set(), inherited = [];
  for (const cue of CUES) {
    const r = rawRules[cue] === undefined ? { mode:'inherit' } : rawRules[cue];
    if (!object(r) || !['inherit','custom','mute'].includes(r.mode)) throw new Error(`Invalid mode: ${cue}`);
    const list = Array.isArray(r.variants) ? r.variants : [];
    if (list.length > 40) throw new Error(`Too many variants: ${cue}`);
    const variants = list.map(v => {
      if (!object(v) || typeof v.asset !== 'string' || !(builtinSet.has(v.asset) || Object.hasOwn(assets,v.asset))) throw new Error(`Unknown asset: ${cue}`);
      if (builtinSet.has(v.asset)) unsupported.add(v.asset);
      const rate = Array.isArray(v.rate) ? v.rate : [1,1];
      const lo = number(rate[0],.5,2,1), hi = number(rate[1],.5,2,1);
      return { asset:v.asset, name:clean(v.name,120,assets[v.asset]?.name || v.asset), weight:Math.round(number(v.weight,1,10,1)), gain:number(v.gain,0,1,.8), rate:[Math.min(lo,hi),Math.max(lo,hi)], rare:!!v.rare };
    });
    if (r.mode === 'inherit') inherited.push(cue);
    rules[cue] = { mode:r.mode, selection:['shuffle','weighted','first'].includes(r.selection) ? r.selection : 'shuffle', cooldownMs:Math.round(number(r.cooldownMs,0,10000,300)), variants };
  }
  return { format:'harnessfx.soundpack', formatVersion:1, basePack:'harnessfx.starter@1', metadata:{name:clean(m.name,80,'My sound pack') || 'My sound pack',author:clean(m.author,80),version:clean(m.version,24,'1.0.0'),description:clean(m.description,300)}, settings:{rareChance:Math.round(number(settings.rareChance,0,25,4)),approvalReminder:{enabled:typeof reminder.enabled === 'boolean' ? reminder.enabled : true,intervalMs:Math.round(number(reminder.intervalMs,2000,120000,5000))}}, assets, rules, unsupportedBuiltins:[...unsupported], inheritedCues:inherited };
}

/** Summarize cue compatibility for a validated pack, without changing it.
 * A custom cue with both built-in and uploaded variants counts in both categories.
 * Only the first variant is reachable for a `first` selection.
 */
export function summarizeCompatibility(pack) {
  let inheritedCueCount = 0, missingBuiltinCueCount = 0, availableCustomCueCount = 0;
  for (const cue of CUES) {
    const rule = pack.rules[cue];
    if (!rule) continue;
    if (rule.mode === 'inherit') { inheritedCueCount++; continue; }
    if (rule.mode !== 'custom') continue;
    const variants = rule.selection === 'first' ? rule.variants.slice(0,1) : rule.variants;
    if (variants.some(v => builtinSet.has(v.asset))) missingBuiltinCueCount++;
    if (variants.some(v => Object.hasOwn(pack.assets,v.asset))) availableCustomCueCount++;
  }
  return { inheritedCueCount, missingBuiltinCueCount, availableCustomCueCount };
}

/** Stateful choice of custom variants; no timing, playback, or audio decoding.
 * Returns {status, variant}: status is selected, builtin-unsupported,
 * inherit-unsupported, muted, empty, or unknown. Inject rng for tests.
 */
export function createSelector(pack, { rng = Math.random } = {}) {
  const bags = new Map(), last = new Map();
  function random() { const n = rng(); if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n >= 1) throw new RangeError('rng must return a number in [0, 1)'); return n; }
  function select(cue, { dynamic = true, rareChance = pack.settings.rareChance } = {}) {
    const r = pack.rules[cue];
    if (!r) return {status:'unknown',variant:null};
    if (r.mode === 'inherit') return {status:'inherit-unsupported',variant:null};
    if (r.mode === 'mute') return {status:'muted',variant:null};
    if (!r.variants.length) return {status:'empty',variant:null};
    let v;
    if (!dynamic || r.selection === 'first') v = r.variants[0];
    else {
      const rare = r.variants.filter(x => x.rare), normal = r.variants.filter(x => !x.rare);
      if (rare.length && normal.length && random() * 100 < number(rareChance,0,25,4)) v = rare[Math.floor(random() * rare.length)];
      else {
        const pool = normal.length ? normal : r.variants;
        if (r.selection === 'weighted') {
          const eligible = pool.length > 1 ? pool.filter(x => x !== last.get(cue)) : pool;
          let n = random() * eligible.reduce((sum,x) => sum + x.weight,0);
          v = eligible.at(-1);
          for (const item of eligible) { n -= item.weight; if (n < 0) { v = item; break; } }
        } else {
          let bag = bags.get(cue);
          if (!bag?.length) {
            bag = pool.flatMap(x => Array(x.weight).fill(x));
            for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [bag[i],bag[j]] = [bag[j],bag[i]]; }
            bags.set(cue,bag);
          }
          const alternate = bag.findIndex(x => x !== last.get(cue));
          if (alternate > 0) [bag[0],bag[alternate]] = [bag[alternate],bag[0]];
          v = bag.shift();
        }
        last.set(cue,v);
      }
    }
    return {status:builtinSet.has(v.asset) ? 'builtin-unsupported' : 'selected',variant:v};
  }
  return { select, reset() { bags.clear(); last.clear(); } };
}
