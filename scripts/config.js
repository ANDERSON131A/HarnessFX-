import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { atomicWrite, localPath, readLocal } from './local.js';
import { build, outputPath } from './build-client.js';
import { BUS_NAMES } from '../src/mixer.js';

async function main(args) {
  const config = await readLocal();
  if (!args.length || args[0] === 'status') return console.log({ archive: config.archive ?? null, defaults: config.defaults ?? {} });
  if (args[0] === 'reset' && args.length === 1) {
    await build(outputPath, {});
    await atomicWrite(localPath, '{}\n');
    return;
  }
  if (args.length % 2) throw Error('Expected --option value pairs');
  config.defaults ??= {}; config.versions ??= {};
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i], arg = args[i + 1];
    if (option === '--starter') { config.archive = resolve(arg); continue; }
    if (option === '--thinking') {
      if (arg === 'reset') delete config.thinking;
      else config.thinking = resolve(arg);
      continue;
    }
    if (!option.startsWith('--')) throw Error(`Invalid option: ${option}`);
    const key = option.slice(2);
    let value;
    if (['enabled','muted'].includes(key) && ['on','off'].includes(arg)) value = arg === 'on';
    else if (BUS_NAMES.includes(key) && arg.trim()) value = Number(arg);
    else if (key === 'profile') value = arg;
    else throw Error(`Invalid option or value: ${option}`);
    config.defaults[key] = value;
    // Only explicitly changed fields supersede older UI preferences.
    config.versions[key] = randomUUID();
  }
  await build(outputPath, config);
  await atomicWrite(localPath, JSON.stringify(config, null, 2) + '\n');
  console.log('本機預設已更新，下次載入插件時套用。');
}
main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
