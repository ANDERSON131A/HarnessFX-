// Zero-dependency bundling for this deliberately small, known module graph.
// Usage: node scripts/build-client.js [path/to/output.js]
import { readFile } from 'node:fs/promises';
import { atomicWrite, deployment, readLocal } from './local.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const outputPath = resolve(root, 'client.js');
const [client, pack, player, reminder, background, starter, rules, sessionState, mixer, profiles] = await Promise.all(['src/client.template.js', 'src/pack.js', 'src/player.js', 'src/reminder.js', 'src/background.js', 'src/starter.js', 'src/starter-rules.js', 'src/session-state.js', 'src/mixer.js', 'src/profiles.js'].map(p => readFile(resolve(root, p), 'utf8')));
const marker = 'factory(require) {';
if (client.split(marker).length !== 2) throw new Error('Expected exactly one client factory');
const stripImports = source => source.replace(/^import \{ [^\n]+ \} from '\.\/(?:pack|starter|starter-rules|session-state|mixer|profiles)\.js';\r?\n/gm, '');
const transform = source => stripImports(source).replace(/^export (?=(?:async function|const|function|class)\b)/gm, '');
const modules = [transform(pack), `const { importStarter } = (() => {\n${transform(starter)}\nreturn { importStarter };\n})();`, `const { composeStarterPack } = (() => {\n${transform(rules)}\nreturn { composeStarterPack };\n})();`, transform(sessionState), transform(mixer), transform(profiles), transform(player), transform(reminder), transform(background)].join('\n');
if (/^\s*(?:import|export)\s/m.test(modules)) throw new Error('Unsupported module syntax');
export async function bundle(config) {
  const local = await deployment(config);
  return client.replace(marker, () => `${marker}\n${modules}\nconst localDefaults = ${JSON.stringify(local)};\n`);
}
export async function build(output, config) {
  await atomicWrite(output, await bundle(config));
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const clean = process.argv[2] === '--clean';
  const output = !clean && process.argv[2] ? resolve(process.argv[2]) : outputPath;
  await build(output, clean ? {} : await readLocal());
  process.stdout.write(`Built ${output}\n`);
}
