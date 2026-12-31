import { BUILTINS, CUES, validatePack } from './pack.js';

// Player sound design: pitch by semitone, with stable loops and quiet activity.
const voices = {
  start: ['agent', 3], search: ['scan', 2], read: ['scan', -3],
  shell: ['tool', -2], result: ['tool', 5], agent_return: ['agent', 7],
  retry: ['scan', -5], compact: ['write', -5], grant: ['approval', 4],
  offline: ['cancel', -4], online: ['agent', 5], response: ['write', 3],
  ambient: ['tool', -7], 'bgm.responding': ['thinking', 0],
};
const quiet = new Set(['read', 'write', 'shell', 'search', 'result', 'response', 'ambient']);
export const STARTER_RULES = Object.freeze(Object.fromEntries(CUES.map(cue => {
  const [asset, steps] = voices[cue] ?? [cue.replace(/^bgm\./, ''), 0];
  const pitch = 2 ** (steps / 12);
  const gain = quiet.has(cue) ? 0.45 : cue.startsWith('bgm.') ? 1 : 0.85;
  return [cue, [{ asset, name: asset, weight: 1, gain, rate: [pitch, pitch], rare: false }]];
})));

/** Merge a validated HFX pack with verified starter base64 assets in memory.
 * User asset IDs always win; generated IDs are chosen without collision.
 * Return value is revalidated and can be used by createSelector immediately.
 * Rejects rather than silently exceeding the standard HFX asset limits.
 */
export function composeStarterPack(pack, starterAssets) {
  if (!pack || !starterAssets || typeof starterAssets !== 'object' || Array.isArray(starterAssets)) throw new TypeError('Missing validated pack or starter assets');
  for (const key of BUILTINS) {
    if (!Object.hasOwn(starterAssets, key) || typeof starterAssets[key] !== 'string') throw new Error(`Missing starter asset: ${key}`);
  }
  if (Object.keys(starterAssets).length !== BUILTINS.length) throw new Error('Unexpected starter asset');
  const assets = { ...pack.assets };
  const mapped = new Map();
  const mapAsset = id => {
    if (!BUILTINS.includes(id)) return id;
    if (mapped.has(id)) return mapped.get(id);
    let candidate = `a_starter_${id}`;
    for (let suffix = 1; Object.hasOwn(assets, candidate); suffix++) candidate = `a_starter_${id}_${suffix}`;
    const wav = starterAssets[id].startsWith('UklGR');
    assets[candidate] = { name: `Starter ${id}`, mime: wav ? 'audio/wav' : 'audio/mpeg', source: wav ? 'HarnessFX built-in' : 'User-provided HarnessFX starter', license: '', data: starterAssets[id] };
    mapped.set(id, candidate);
    return candidate;
  };
  const rules = Object.create(null);
  for (const cue of CUES) {
    const rule = pack.rules[cue];
    if (!rule) throw new Error(`Missing validated cue: ${cue}`);
    if (rule.mode === 'mute') { rules[cue] = { ...rule, variants: [] }; continue; }
    const variants = rule.mode === 'inherit' ? STARTER_RULES[cue] : rule.variants;
    if (!variants) throw new Error(`Unknown starter cue: ${cue}`);
    rules[cue] = {
      ...rule,
      mode: 'custom',
      variants: variants.map(variant => ({ ...variant, asset: mapAsset(variant.asset), rate: [...variant.rate] })),
    };
  }
  return validatePack({ ...pack, assets, rules });
}
