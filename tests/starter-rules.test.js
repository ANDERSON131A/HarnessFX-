import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTINS, CUES, createSelector, validatePack } from '../src/pack.js';
import { STARTER_RULES, composeStarterPack } from '../src/starter-rules.js';

const starter = () => Object.fromEntries(BUILTINS.map(id => [id, 'YWJj']));
const base = () => validatePack({ format: 'harnessfx.soundpack', formatVersion: 1, basePack: 'harnessfx.starter@1', assets: {}, rules: {} });

test('every cue inherits a valid starter variant and remains selectable', () => {
  const pack = composeStarterPack(base(), starter());
  assert.deepEqual(Object.keys(STARTER_RULES).sort(), [...CUES].sort());
  assert.deepEqual(pack.inheritedCues, []);
  assert.deepEqual(pack.unsupportedBuiltins, []);
  for (const cue of CUES) assert.equal(createSelector(pack).select(cue).status, 'selected');
  assert.equal(pack.rules['bgm.responding'].variants[0].asset, pack.rules['bgm.thinking'].variants[0].asset);
  assert.ok(pack.rules.response.variants[0].gain < pack.rules.approval.variants[0].gain);
  assert.deepEqual(pack.rules['bgm.thinking'].variants[0].rate, [1, 1]);
  assert.ok(pack.rules.shell.variants[0].rate[1] < pack.rules.result.variants[0].rate[0]);
});

test('preserves custom and muted rules and avoids user asset collisions', () => {
  const raw = { format: 'harnessfx.soundpack', formatVersion: 1, basePack: 'harnessfx.starter@1',
    assets: { a_starter_tool: { data: 'ZGVm' }, a_mine: { data: 'Z2hp' } },
    rules: { shell: { mode: 'custom', selection: 'first', variants: [{ asset: 'tool', gain: .33, rate: [.7, 1.2] }, { asset: 'a_mine' }] }, approval: { mode: 'mute' } } };
  const source = validatePack(raw), merged = composeStarterPack(source, starter());
  assert.equal(merged.assets.a_starter_tool.data, 'ZGVm');
  assert.equal(merged.rules.shell.variants[0].asset, 'a_starter_tool_1');
  assert.equal(merged.rules.shell.variants[0].gain, .33);
  assert.deepEqual(merged.rules.shell.variants[0].rate, [.7, 1.2]);
  assert.equal(merged.rules.shell.variants[1].asset, 'a_mine');
  assert.equal(createSelector(merged).select('approval').status, 'muted');
  assert.equal(source.rules.shell.variants[0].asset, 'tool');
});

test('rejects missing, extra, invalid and oversized starter data', () => {
  const missing = starter(); delete missing.agent;
  assert.throws(() => composeStarterPack(base(), missing), /Missing starter/);
  assert.throws(() => composeStarterPack(base(), { ...starter(), unexpected: 'YWJj' }), /Unexpected/);
  assert.throws(() => composeStarterPack(base(), { ...starter(), tool: 'not base64' }), /Invalid/);
  const raw = { format: 'harnessfx.soundpack', formatVersion: 1, basePack: 'harnessfx.starter@1', assets: Object.fromEntries(Array.from({length: 100}, (_, i) => [`a_user_${i}`, {data: 'YWJj'}])), rules: {} };
  assert.throws(() => composeStarterPack(validatePack(raw), starter()), /Too many assets/);
});
