const $ = id=>document.getElementById(id);
const buttons = group=>[...document.querySelectorAll(`[data-${group}]`)];
const selected = (group,value)=>buttons(group).forEach(b=>b.setAttribute('aria-pressed', b.dataset[group]===value));
const text = (id,value)=>{ if ($(id).textContent!==value) $(id).textContent=value; };
const time = t=>`00:${t.toFixed(2).padStart(5,'0')}`;
const percent = n=>Math.round(n*100)+'%';
const size = n=>n>1024*1024 ? (n/1048576).toFixed(1)+' MiB' : Math.round(n/1024)+' KiB';
const output = id=>document.querySelector(`output[for="${id}"]`);
const status = msg=>text('status',msg);
const details = {
  original:'原始立體聲 MP3，以瀏覽器內建保調模式變速。',
  pure:'單聲道頻譜再合成，使用較強的分音重建，不直接播放 MP3。',
  hybrid:'單聲道混合再合成，加入原曲的細部紋理與瞬態相位。',
};
const sequence = Object.keys(tracks);
const phaseLabel = {thinking:'Thinking',executing:'Executing',waiting:'Waiting'};
const songs = {}, sampleRate=48000;
let active='thinking', mode='original', offset=0, playing=false, operation=0;
let ctx, master, analyzer, bins, samples, prepare, voice, animation;
let pulse=Pulse.createPulse(), rate=1, energy=0, demoStart=0;
const spectrum=$('scope'), wave=$('wave');
const channelNames={bass:'低頻',body:'中頻',air:'高頻',attack:'瞬態'};
for(const [id,name] of Object.entries(channelNames)){
  const row=document.createElement('div');
  row.innerHTML=`<label><input type="checkbox" id="on-${id}" checked>${name}</label>
    <input type="range" aria-label="${name}音量" id="${id}" value="100" min="0" max="100"><output for="${id}"></output>`;
  $('layers').append(row);
}
function mix(){
  const auto=$('dynamic').checked && mode!=='original';
  const gains={bass:.48+.52*energy,body:.85+.15*energy,air:.55+.45*energy,attack:.18+.82*energy};
  for(const id in gains){
    gains[id]=(auto?gains[id]:1)*($('on-'+id).checked?Number($(id).value)/100:0);
    output(id).value=percent(gains[id]);
    $(id).disabled=mode==='original' || !$('on-'+id).checked;
    $('on-'+id).disabled=mode==='original';
  }
  return gains;
}
function refresh(){
  const song=songs[active], original=mode==='original';
  selected('song',active); selected('mode',mode); text('song',phaseLabel[active]);
  $('play').disabled=$('seek').disabled=$('restart').disabled=!song?.duration || (!original&&!song.model);
  $('play').querySelector('span').textContent=playing?'暫停':'播放';
  $('play').querySelector('use').setAttribute('href',playing?'#i-pause':'#i-play');
  for(const b of buttons('mode')) b.disabled=b.dataset.mode!=='original'&&!song?.model;
  $('dynamic').disabled=original;
  $('layers').classList.toggle('inactive',original);
  text('mixInfo',original?'切換到 B 或 C，調整頻段及瞬態。':'勾選以開啟各層。數字顯示混音後的音量。');
  text('detail',original && song && !song.pitch?'此瀏覽器無法保證原音變速時音高不變。':details[mode]);
  text('duration',time(song?.duration||0));
  text('bytes',original?`MP3 ${size(song?.bytes||0)}`:song?.model?`參數 ${size(song.model.bytes)}`:'');
  text('simulation',active==='waiting'?'等待時忽略 TPS，速度逐漸降至 0.96×。所有資料皆為模擬，不連線到 DSH。':'TPS 為模擬值，不連線到 DSH。工具與子代理影響活力值，開啟分層混音可聽見差異。');
  status(song?.error || (!song?.model?'正在本機分析音訊…':playing?'播放中 · '+(original&&!song.pitch?'原音':$('adaptive').checked?'保調變速':'固定速度'):'已就緒 · 點選播放試聽'));
  showSpeed(); mix(); drawWave();
}

// Analyze off the audio thread. No source HTML is injected or evaluated.
async function loadSongs(){
  const decoder=new OfflineAudioContext(2,1,sampleRate);
  const js=$('dsp').textContent+`\nonmessage = ({data:{id,channels,sampleRate}})=>{
    try {const model=DSP.analyzeStudio({sampleRate,numberOfChannels:channels.length,
      length:channels[0].length,getChannelData:i=>channels[i]});
      postMessage({id,model});} catch {postMessage({id,failed:true});}
  };`;
  let worker, url;
  try{
    url=URL.createObjectURL(new Blob([js],{type:'text/javascript'})); worker=new Worker(url);
  }catch{ /* File origins may restrict blob workers. Use a one-off local analysis instead. */ }
  const received=({id,model})=>{
    if(model) songs[id].model=model;
    else songs[id].error='再合成不可用，仍可播放原音。';
    if(id===active) refresh();
    if(sequence.every(k=>songs[k]?.model || songs[k]?.error)){worker?.terminate();URL.revokeObjectURL(url);}
  };
  if(worker){
    worker.onmessage=({data})=>received(data);
    worker.onerror=()=>{
      worker.terminate(); worker=null;
      for(const id of sequence) if(songs[id]?.duration&&!songs[id].model) received({id});
    };
  }
  for(const id of sequence){
    try{
      const mp3=Uint8Array.from(atob(tracks[id]),ch=>ch.charCodeAt(0));
      const media=new Audio(URL.createObjectURL(new Blob([mp3],{type:'audio/mpeg'})));
      const pitch='preservesPitch' in media; media.preservesPitch=true; media.loop=true; media.preload='auto';
      const bytes=mp3.byteLength, buffer=await decoder.decodeAudioData(mp3.buffer);
      const channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i).slice());
      const peaks=new Float32Array(960);
      for(const row of channels) for(let j=0;j<row.length;j++){
        const k=Math.floor(j*peaks.length/row.length);
        peaks[k]=Math.max(peaks[k],Math.abs(row[j]));
      }
      songs[id]={media,pitch,peaks,max:Math.max(.01,...peaks),duration:buffer.duration,bytes};
      if(id===active) refresh();
      if(worker) worker.postMessage({id,sampleRate,channels},channels.map(row=>row.buffer));
      else received({id,model:DSP.analyzeStudio(buffer)});
    }catch{ songs[id]??={}; songs[id].error='此瀏覽器無法解碼或分析音樂，請改用最新版 Edge 或 Chrome。'; if(id===active)refresh(); }
  }
}

function audioGraph(){
  if(ctx) return;
  ctx=new AudioContext({sampleRate}); master=ctx.createGain(); master.gain.value=$('volume').value/100;
  analyzer=ctx.createAnalyser(); analyzer.fftSize=4096; analyzer.smoothingTimeConstant=.68;
  bins=new Float32Array(analyzer.frequencyBinCount); samples=new Float32Array(analyzer.fftSize);
  master.connect(analyzer).connect(ctx.destination);
  prepare=Promise.resolve(DSP.prepareResynth(ctx)).catch(()=>false);
}
function position(){
  const song=songs[active];
  return song?.duration ? Math.max(0,(voice?.position()??offset)%song.duration):0;
}
function halt(){
  operation++; offset=position(); playing=false; voice?.stop(); voice=undefined;
}
async function start(){
  const song=songs[active]; if(!song?.duration||playing)return;
  const ticket=++operation; playing=true; refresh();
  try{
    audioGraph(); await ctx.resume();
    if(ticket!==operation)return;
    if(mode==='original'){
      const {media}=song;
      if(!song.source){song.source=ctx.createMediaElementSource(media);song.source.connect(master);}
      media.currentTime=offset; media.playbackRate=rate;
      voice={position:()=>media.currentTime, stop:()=>media.pause(),setRate:v=>{media.playbackRate=v;}};
      await media.play();
    }else{
      await prepare; if(ticket!==operation)return;
      voice=DSP.createResynth(ctx,song.model,{mode,offset,rate,layers:mix(),destination:master});
    }
    if(ticket!==operation)return;
    paint();
  }catch{
    if(ticket!==operation)return;
    halt(); refresh(); status('播放未成功，請檢查瀏覽器的音訊權限後再試。');
  }
}
function change({song=active,version=mode,seek}={}){
  const resume=playing; halt();
  if(active!==song) offset=0;
  active=song; mode=version;
  if(!songs[active]?.model) mode='original';
  if(seek!==undefined) offset=Math.min(seek,Math.max(0,songs[active].duration-.01));
  refresh(); if(resume)start();else drawScope();
}
$('play').onclick=()=>{if(playing){halt();refresh();drawScope();}else start();};
$('restart').onclick=()=>change({seek:0});
$('seek').oninput=()=>text('elapsed',time(songs[active].duration*$('seek').value/1000));
$('seek').onchange=()=>change({seek:songs[active].duration*$('seek').value/1000});
for(const b of buttons('song')) b.onclick=()=>change({song:b.dataset.song});
for(const b of buttons('mode')) b.onclick=()=>change({version:b.dataset.mode});
$('volume').oninput=()=>{
  output('volume').value=$('volume').value+'%';
  if(master)master.gain.setTargetAtTime($('volume').value/100,ctx.currentTime,.012);
};
document.addEventListener('keydown',e=>{
  if(e.repeat||e.metaKey||e.ctrlKey||e.altKey)return;
  if(e.code==='Space' && !e.target.closest('button,input')){e.preventDefault(); $('play').click();}
  const index=['a','b','c'].indexOf(e.key.toLowerCase());
  if(index>=0)buttons('mode')[index].click();
});

function showSpeed(){
  text('rate',rate.toFixed(3)+'×');
  const bpm=songs[active]?.model?.bpm;
  text('bpm',bpm?`估計 ${(bpm*rate).toFixed(1)} BPM`:songs[active]?.model?'節拍不明確':'原曲節拍分析中');
}
function update(){
  const now=performance.now(), auto=$('demo').checked;
  if(auto){
    const t=(now-demoStart)*.001;
    $('tps').value=Math.round(4+130*(.5-.5*Math.cos(t*.46))**2);
    $('tools').value=Math.round(3-3*Math.cos(.47*t)); $('agents').value=Math.round(4-4*Math.cos(t*.24));
  }
  const tools=+$('tools').value,agents=+$('agents').value,tps=+$('tps').value;
  output('tps').value=tps?tps+' TPS':'無輸出'; output('tools').value=String(tools); output('agents').value=String(agents);
  const state=pulse.update({now,tps:tps||null,tools,agents,phase:active});
  energy=state.energy;
  const next=$('adaptive').checked?state.rate:1;
  if(Math.abs(next-rate)>.0003||next===1&&next!==rate){rate=next; voice?.setRate(rate);}
  const gains=mix(); voice?.setLayers?.(gains);
  text('energyValue',percent(energy)); $('energy').style.width=percent(energy);
  showSpeed();
}
$('reset').onclick=()=>{
  for(const id of ['agents','tools','tps',...Object.keys(channelNames)]) $(id).value=$(id).defaultValue;
  for(const id in channelNames) $('on-'+id).checked=true;
  $('demo').checked=$('dynamic').checked=false; $('adaptive').checked=true;
  pulse=Pulse.createPulse();update();refresh();
};
$('demo').onchange=()=>{demoStart=performance.now();update();};
$('sliders').oninput=()=>{$('demo').checked=false;update();};
$('adaptive').onchange=()=>{update();refresh();};
$('layers').oninput=$('dynamic').onchange=update;

function surface(canvas){
  const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(2,devicePixelRatio||1);
  if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){
    canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
  }
  const g=canvas.getContext('2d'); g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h);
  return {w,h,g};
}
function drawWave(){
  const song=songs[active],pos=position(),ratio=pos/(song?.duration||1);
  if(!$('seek').matches(':active')){
    $('seek').value=ratio*1000; $('seek').setAttribute('aria-valuetext',time(pos)); text('elapsed',time(pos));
  }
  const {w,h,g}=surface(wave);
  if(!song?.peaks)return;
  for(let x=0;x<w;x+=3){
    const peak=song.peaks[Math.floor(x/w*song.peaks.length)];const height=2+(h-10)*Math.sqrt(peak/song.max);
    g.fillStyle=x<=ratio*w?'#92f8cc':'#51777c'; g.fillRect(x,(h-height)/2,2,height);
  }
  g.fillStyle='#dbffee';g.fillRect(Math.floor(w*ratio),0,1.5,h);
}
function drawScope(){
  const {w,h,g}=surface(spectrum);
  const live=playing&&analyzer;
  if(live){analyzer.getFloatFrequencyData(bins);analyzer.getFloatTimeDomainData(samples);}
  let peak=0;
  const load=voice?.getLoad?.();
  text('load',Number.isFinite(load)?`DSP ${load.toFixed(1)}%`:live&&mode!=='original'?'Worklet':'');
  if(live)for(const x of samples) peak=Math.max(peak,Math.abs(x));
  text('level',(peak>1e-5?(20*Math.log10(peak)).toFixed(1):'−∞')+' dBFS');
  g.fillStyle='#334047'; for(let y=1;y<h;y+=h/4)g.fillRect(0,y,w,1);
  const palette=g.createLinearGradient(0,0,w,0);palette.addColorStop(0,'#98f8c6');palette.addColorStop(1,'#6ab2fa');
  const n=Math.floor(w/6),bin=x=>Math.round(40*400**(x/n)*4096/sampleRate);
  for(let i=0;i<n;i++){
    let db=-88;
    if(live) for(let k=bin(i);k<Math.max(bin(i)+1,bin(i+1));k++)db=Math.max(db,bins[k]);
    const y=2+Math.min(1,(db+88)/78)*(h-2);
    g.fillStyle=live?palette:'#45646c';g.fillRect(i*w/n,h-y,w/n-2,y);
  }
}
let lastFrame=0;
function paint(now=0){
  cancelAnimationFrame(animation);
  if(!playing)return;
  if(now-lastFrame>40){lastFrame=now;drawWave();drawScope();}
  animation=requestAnimationFrame(paint);
}
window.addEventListener('resize',()=>{drawWave();drawScope();});
window.addEventListener('pagehide',()=>{halt();refresh();ctx?.suspend();});
refresh();update();drawScope();setInterval(update,250);
loadSongs().catch(()=>status('無法初始化音訊。請以最新版 Edge 或 Chrome 開啟。'));
