// Deterministic short PCM effects, separate from the HFX v1 asset namespace.
export function synthVoice(id) {
  const bed = id.startsWith('bgm.') || id.startsWith('ambient');
  const tick = /typing|_tick|_stream|hover|step_|_token/.test(id);
  const bad = /error|fail|blocked|offline|denied|reject|timeout|limit|expired|lost|warning|unavailable|exceeded/.test(id);
  const down = /cancel|end|stop|close|remove|delete|leave|idle|discard|interrupt|pause|off$/.test(id);
  const ask = /question$|approval$|reminder|waiting|trigger/.test(id);
  const good = /complete|success|grant|answered|ready|return|pass$|recover|online|connected$|delivered/.test(id);
  let hash = 2166136261;
  for (const ch of id) hash = Math.imul(hash ^ ch.charCodeAt(0),16777619) >>> 0;
  const base = bed ? 104 : tick ? 950 : bad ? 265 : ask ? 650 : good ? 570 : down ? 420 :
    /file|read|write|tool|shell|terminal|patch/.test(id) ? 330 : /agent|team/.test(id) ? 490 : 540;
  const cue = id.startsWith('ambient') ? 'ambient' : bed ? 'bgm.thinking' : bad ? 'error' : ask ? 'approval' : good ? 'complete' : 'read';
  return {cue,hash,hz:base * 2**(((hash%901)-450)/1200),
    seconds:bed ? 1.8 : tick ? .044 : bad || ask ? .31 : good ? .245 : .11+(hash%55)/1000,
    sweep:bed ? .04 : bad ? -.42 : tick ? -.28 : good ? .51 : down ? -.32 : ask ? .18 : .09,
    gain:bed ? .055 : tick ? .055 : bad || ask ? .33 : good ? .24 : .15,
    cooldown:tick ? 250 : bad || ask ? 900 : 350,bed,tick,ask};
}

export function synthWav(v) {
  const rate=16000, n=Math.round(rate*v.seconds), bytes=new Uint8Array(44+n*2), view=new DataView(bytes.buffer);
  const tag=(p,s)=>{for(let i=0;i<s.length;i++)bytes[p+i]=s.charCodeAt(i)};
  const u16=(p,x)=>view.setUint16(p,x,true), u32=(p,x)=>view.setUint32(p,x,true);
  tag(0,'RIFF');u32(4,bytes.length-8);tag(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,1);
  u32(24,rate);u32(28,rate*2);u16(32,2);u16(34,16);tag(36,'data');u32(40,n*2);
  const overtone=1.98+((v.hash>>>10)%127)/500;
  for(let i=0;i<n;i++) {
    const x=i/(n-1), t=i/rate, local=v.ask && x>.5 ? (x-.5)*2 : v.ask ? x*2 : x;
    const env=v.bed ? Math.sin(Math.PI*x)**2 : Math.min(1,local*32)*(1-local)**(v.tick?4:2);
    const phase=2*Math.PI*v.hz*t*(1+v.sweep*x/2);
    const sample=.72*Math.sin(phase)+.2*Math.sin(phase*overtone)+.08*Math.sin(phase*3.01);
    view.setInt16(44+i*2,Math.round(sample*env*32767),true);
  }
  return bytes;
}

export function createSynthBank(ids) {
  const voices=new Map(ids.map(id=>[id,synthVoice(id)])), cache=new Map();
  return id=>{
    const voice=voices.get(id);
    if (!voice) return null;
    if (!cache.has(id)) {
      if (cache.size>=32) cache.delete(cache.keys().next().value);
      cache.set(id,{...voice,id,bytes:synthWav(voice)});
    }
    return cache.get(id);
  };
}
