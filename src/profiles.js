// Playback profiles from the original HarnessFX. A profile scales every
// variant gain and every cooldown without touching the pack itself, so one
// sound pack can feel like a busy workshop or a quiet minimal theme.
//   workshop: as authored (×1)
//   digital:  quieter, snappier (gain .85, cooldown ×1.05)
//   minimal:  very quiet, sparse (gain .6, cooldown ×1.7)
export const PROFILES = Object.freeze({
  workshop: Object.freeze({ gain: 1, cooldown: 1 }),
  digital: Object.freeze({ gain: 0.85, cooldown: 1.05 }),
  minimal: Object.freeze({ gain: 0.6, cooldown: 1.7 }),
});
export const DEFAULT_PROFILE = 'workshop';

// Reading a missing preference uses the default; an invalid live update
// must instead leave the user's current selection untouched.
export function isProfile(name) {
  return typeof name === 'string' && Object.hasOwn(PROFILES, name);
}
export function resolveProfile(name) {
  return PROFILES[isProfile(name) ? name : DEFAULT_PROFILE];
}
export function profileNames() {
  return Object.keys(PROFILES);
}
export function scaleGain(profile, gain) {
  return Math.max(0, Math.min(1, gain * resolveProfile(profile).gain));
}
export function scaleCooldown(profile, cooldownMs) {
  return Math.round(cooldownMs * resolveProfile(profile).cooldown);
}
