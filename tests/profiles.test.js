import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILES, resolveProfile, profileNames, scaleGain, scaleCooldown, DEFAULT_PROFILE } from '../src/profiles.js';

test('exposes the three original profiles with the authored multipliers', () => {
  assert.deepEqual(profileNames(), ['workshop', 'digital', 'minimal']);
  assert.deepEqual(PROFILES.workshop, { gain: 1, cooldown: 1 });
  assert.deepEqual(PROFILES.digital, { gain: 0.85, cooldown: 1.05 });
  assert.deepEqual(PROFILES.minimal, { gain: 0.6, cooldown: 1.7 });
});

test('unknown profiles fall back to workshop instead of throwing', () => {
  assert.equal(resolveProfile('nope'), PROFILES[DEFAULT_PROFILE]);
  assert.equal(resolveProfile(undefined), PROFILES[DEFAULT_PROFILE]);
  for (const key of ['__proto__', 'constructor', 'toString', ['digital']]) {
    assert.equal(resolveProfile(key), PROFILES[DEFAULT_PROFILE]);
  }
  assert.equal(resolveProfile('minimal'), PROFILES.minimal);
});

test('gain scaling clamps to the 0..1 range and cooldown scales per profile', () => {
  assert.equal(scaleGain('workshop', 0.8), 0.8);
  assert.ok(Math.abs(scaleGain('digital', 0.8) - 0.68) < 1e-12);
  assert.ok(Math.abs(scaleGain('minimal', 0.8) - 0.48) < 1e-12);
  assert.equal(scaleGain('digital', 2), 1, 'never exceeds 1');
  assert.equal(scaleGain('minimal', -1), 0, 'never below 0');
  assert.equal(scaleCooldown('workshop', 300), 300);
  assert.equal(scaleCooldown('digital', 300), 315);
  assert.equal(scaleCooldown('minimal', 300), 510);
});
