// Only the three validated audio strings cross the Studio boundary; never run its scripts.
import {readFile, mkdir, writeFile, realpath, lstat} from 'node:fs/promises';
import {dirname, resolve, relative, isAbsolute, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const [studio, output] = process.argv.slice(2);
if (!studio || !output || !/\.html$/i.test(output)) throw Error('Usage: node lab/build.mjs studio.html ../output/index.html');
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const source = await readFile(studio);
if (createHash('sha256').update(source).digest('hex') !== '3cca9197ed7aa8950df2c34daee4abc962757f8a2f0e71bdade8c51caff47c28') {
  throw Error('Expected the original HarnessFX SITL Studio v0.3.1 HTML.');
}
const bank = JSON.parse(source.toString('utf8').split('globalThis.HFXAssets=')[1].split(';')[0]);
const assets = Object.fromEntries(['thinking','executing','waiting'].map(id => [id,bank[id]]));
const load = name => readFile(new URL(name,import.meta.url),'utf8');
const inline = async (name,exposed) => {
  const js = (await load(name)).replace(/^export (?=(?:async )?(?:function|class|const|let) )/gm,'');
  if (/^\s*(?:import|export)\s|<\/script/i.test(js)) throw Error(`Cannot inline ${name}`);
  return `(() => {\n${js}\nreturn {${exposed}};\n})()`;
};
const sections = {
  style:await load('studio.css'), controls:await load('studio.js'), tracks:JSON.stringify(assets),
  pulse:await inline('../src/pulse.js','createPulse'),
  dsp:await inline('../src/resynth.js','analyzeStudio,createResynth,prepareResynth'),
};
const html = (await load('studio.html')).replace(/@@(\w+)@@/g,(_,key)=>sections[key]);
const out = resolve(output), marker='<!-- HarnessFX offline listening lab -->';
await mkdir(dirname(out),{recursive:true});
const outside = relative(root, await realpath(dirname(out)));
if (!isAbsolute(outside) && outside!=='..' && !outside.startsWith('..'+sep)) throw Error('Keep generated media outside the repository.');
// Rebuild only a lab previously created here, not a Studio reference or an unrelated page.
const stat = await lstat(out).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
if (stat && (!stat.isFile() || stat.nlink!==1)) throw Error('Refusing a linked or non-file output.');
const previous = await readFile(out,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
if (previous!==null && !previous.startsWith('<!doctype html>\n'+marker)) throw Error('Output is not a generated listening lab.');
await writeFile(out,html.replace(/\r\n/g,'\n'),{flag:previous===null?'wx':'w'});
console.log(`Offline lab built: ${Buffer.byteLength(html)} bytes, 3 unmodified Studio tracks.`);
