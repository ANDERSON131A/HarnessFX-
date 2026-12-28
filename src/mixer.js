// Four-bus mixer: master × bus × duck × variant gain. Pure state; the player
// applies the resulting gain to each audio element. Ducking follows the
// original HarnessFX: SFX lowers BGM to 0.68 for 320 ms, alerts to 0.48 for
// 700 ms. Time is injected so tests never wait on real timers.
export const BUS_NAMES = Object.freeze(['master', 'bgm', 'ambience', 'sfx', 'alert']);
const BGM_DUCK = { sfx: { factor: 0.68, ms: 320 }, alert: { factor: 0.48, ms: 700 } };

export function createMixer({ now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) } = {}) {
  const levels = { master: 0.75, bgm: 0.36, ambience: 0.26, sfx: 0.75, alert: 0.75 };
  let duckUntil = 0, duckFactor = 1, duckTimer = null, dirty = null;
  const clamp = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
  const isDucked = () => now() < duckUntil;
  const bgmMultiplier = () => (isDucked() ? duckFactor : 1);
  function busGain(bus) {
    const base = levels.master * levels[bus];
    return bus === 'bgm' ? base * bgmMultiplier() : base;
  }
  function resetDuck() {
    if (duckTimer !== null) clearTimer(duckTimer);
    duckTimer = null;
    duckUntil = 0;
    duckFactor = 1;
  }
  function scheduleDuckRestore() {
    if (duckTimer !== null) clearTimer(duckTimer);
    duckTimer = setTimer(() => {
      duckTimer = null;
      // End the duck explicitly so a restore fired early (or on a clock that
      // has not advanced) still returns BGM to its normal level.
      duckUntil = 0;
      dirty?.('bgm');
    }, Math.max(0, duckUntil - now()));
  }
  return {
    get(bus) { return levels[bus]; },
    set(bus, value) {
      if (!BUS_NAMES.includes(bus)) throw new RangeError(`Unknown bus: ${bus}`);
      levels[bus] = clamp(value);
      dirty?.(bus);
    },
    /** Cue → bus routing. Mirrors the original alertCues / ambient split. */
    busFor(cue) {
      if (['approval', 'grant', 'complete', 'error', 'cancel', 'offline'].includes(cue)) return 'alert';
      if (cue === 'ambient') return 'ambience';
      if (cue.startsWith('bgm.')) return 'bgm';
      return 'sfx';
    },
    gainFor(cue) { return busGain(this.busFor(cue)); },
    /** Lower BGM while a louder bus plays. Call once per triggered cue. */
    duck(bus) {
      const rule = BGM_DUCK[bus];
      if (!rule) return;
      duckFactor = rule.factor;
      duckUntil = now() + rule.ms;
      scheduleDuckRestore();
      dirty?.('bgm');
    },
    isDucked,
    onBusChange(listener) { dirty = listener; return () => { if (dirty === listener) dirty = null; }; },
    resetDuck,
    dispose() { resetDuck(); dirty = null; },
  };
}
