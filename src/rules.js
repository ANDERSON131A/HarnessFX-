// Sparse, validated overrides. Event data never enters persisted preferences.
export function createEventRules(ids, cues, now = Date.now) {
  const valid = new Set(ids), allowed = new Set(['default','mute','synth',...cues]);
  const recent = new Map();
  let rules = Object.create(null);
  function set(id, rule) {
    if (!valid.has(id) || !rule || !allowed.has(rule.cue) || !Number.isFinite(rule.gain) ||
        rule.gain < 0 || rule.gain > 1 || !Number.isInteger(rule.cooldown) || rule.cooldown < 0 || rule.cooldown > 60000) return false;
    const {cue,gain,cooldown} = rule;
    recent.delete(id);
    if (cue === 'default' && gain === 1 && cooldown === 0) delete rules[id];
    else rules[id] = {cue,gain,cooldown};
    return true;
  }
  return {
    restore(saved) {
      recent.clear(); rules = Object.create(null);
      if (saved && typeof saved === 'object') for (const id of valid) if (Object.hasOwn(saved,id)) set(id,saved[id]);
    },
    snapshot: () => ({...rules}), set,
    resolve(candidates, base, expanded=false) {
      // First explicit mapping wins. A muted or cooling rule must never fall through.
      const id = candidates.find(key => rules[key]);
      const rule = rules[id];
      const target = id ?? candidates[0];
      const auto = expanded && valid.has(target) && (target !== base || !base);
      const cue = !rule || rule.cue === 'default' ? (auto ? 'synth' : base) : rule.cue;
      if (!cue || cue === 'mute' || rule?.gain === 0) return null;
      if (rule?.cooldown) {
        const time = now();
        if (time - recent.get(id) < rule.cooldown) return null;
        recent.set(id,time);
      }
      return {cue,gain:rule?.gain ?? 1,...(cue==='synth'?{id:target}:{})};
    },
  };
}
