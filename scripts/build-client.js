// Zero-dependency bundling for this deliberately small, known module graph.
// Usage: node scripts/build-client.js [path/to/output.js]
import { readFile } from 'node:fs/promises';
import { atomicWrite, deployment, readLocal } from './local.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveIds } from '../src/live-host.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const outputPath = resolve(root, 'client.js');
const [client, pack, player, reminder, background, starter, rules, sessionState, mixer, profiles] = await Promise.all(['src/client.template.js', 'src/pack.js', 'src/player.js', 'src/reminder.js', 'src/background.js', 'src/starter.js', 'src/starter-rules.js', 'src/session-state.js', 'src/mixer.js', 'src/profiles.js'].map(p => readFile(resolve(root, p), 'utf8')));
const slots = (await Promise.all(['a','b','c'].map(key => readFile(resolve(root, `src/slots-${key}.txt`), 'utf8'))))
  .flatMap(text => text.trim().split(/\r?\n/).map(line => line.trim().split(/\s+/)));
if (slots.length !== 381 || new Set(slots.map(row => row[1])).size !== slots.length ||
    slots.some((row,i) => row.length !== 4 || Number(row[0]) !== i+1)) throw new Error('Invalid event directory');
const view = [await readFile(resolve(root,'src/event-directory.js'),'utf8'),
  `const eventIndex = directoryRows(eventSlots, CUES);`,
  await readFile(resolve(root, 'src/settings-view.js'), 'utf8')].join('\n');
const marker = 'factory(require) {';
if (client.split(marker).length !== 2) throw new Error('Expected exactly one client factory');
const stripImports = source => source.replace(/^import \{ [^\n]+ \} from '\.\/(?:pack|starter|starter-rules|session-state|mixer|profiles)\.js';\r?\n/gm, '');
const transform = source => stripImports(source).replace(/^export (?=(?:async function|const|function|class)\b)/gm, '');
const modules = [transform(pack), `const { importStarter } = (() => {\n${transform(starter)}\nreturn { importStarter };\n})();`, `const { composeStarterPack } = (() => {\n${transform(rules)}\nreturn { composeStarterPack };\n})();`, transform(sessionState), transform(mixer), transform(profiles), transform(player), transform(reminder), transform(background)].join('\n');
if (/^\s*(?:import|export)\s/m.test(modules)) throw new Error('Unsupported module syntax');
export async function bundle(config) {
  const local = await deployment(config);
  const routes = await Promise.all(['rules','event-routing','live-client','synthetic','soundscape','ui-events','pulse','resynth'].map(async name => {
    const source=await readFile(resolve(root,`src/${name}.js`),'utf8');
    const names=[...source.matchAll(/^export (?:async )?(?:function|class|const) (\w+)/gm)].map(m=>m[1]).join(',');
    return `const {${names}} = (() => {\n${transform(source)}\nreturn {${names}};\n})();`;
  }));
  routes.push(`const liveIds = ${JSON.stringify(liveIds)};`);
  return client.replace(marker, () => `${marker}\n${modules}\n${routes.join('\n')}\nconst eventSlots = ${JSON.stringify(slots)};\nconst eventIds = eventSlots.map(row=>row[1]);\nconst renderSettings = (() => {\n${transform(view)}\nreturn renderSettings;\n})();\nconst localDefaults = ${JSON.stringify(local)};\n`);
}
export async function build(output, config) {
  await atomicWrite(output, await bundle(config));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const clean = process.argv[2] === '--clean';
  const output = !clean && process.argv[2] ? resolve(process.argv[2]) : outputPath;
  await build(output, clean ? {} : await readLocal());
  process.stdout.write(`Built ${output}\n`);
}
