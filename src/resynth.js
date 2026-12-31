// Original Studio loop -> compact short-time spectra -> independent synthesis clock.
// No fetch, MP3 playback or persisted score. Layers are masks, not instrument stems.
function studioFFT(n) {
  const reverse = new Uint16Array(n), cos = new Float64Array(n/2), sin = new Float64Array(n/2);
  for (let i=0; i<n; i++) reverse[i] = (reverse[i>>1] >> 1) | ((i & 1) ? n/2 : 0);
  for (let i=0; i<n/2; i++) {
    cos[i] = Math.cos(2*Math.PI*i/n); sin[i] = Math.sin(2*Math.PI*i/n);
  }
  return function transform(re, im, inverse=false) {
    for (let i=0; i<n; i++) {
      const j=reverse[i];
      if (j<=i) continue;
      const r=re[i], q=im[i]; re[i]=re[j]; im[i]=im[j]; re[j]=r; im[j]=q;
    }
    for (let h=1; h<n; h*=2) {
      const stride=n/(2*h);
      for (let i=0; i<n; i+=2*h) for (let j=i, t=0; j<i+h; j++, t+=stride) {
        const k=j+h, a=cos[t], b=inverse ? sin[t] : -sin[t];
        const x=a*re[k]-b*im[k], y=a*im[k]+b*re[k];
        re[k]=re[j]-x; im[k]=im[j]-y; re[j]+=x; im[j]+=y;
      }
    }
  };
}

// Normalized onset autocorrelation. Half/double tempo ambiguity is intentional:
// the estimate is a display hint, never used to quantize the playback speed.
function studioTempo(flux, duration) {
  if (duration<2) return null;
  const mean=flux.reduce((a,b)=>a+b,0)/flux.length;
  if (mean<1e-4 || !flux.some(x=>x>mean*1.8)) return null;
  const scale=60*flux.length/duration, scores=new Float64Array(Math.ceil(scale/60)+2);
  let best=0;
  for (let lag=Math.floor(scale/180); lag<scores.length; lag++) {
    let xy=0, xx=0, yy=0;
    for (let i=lag; i<flux.length; i++) {
      const x=flux[i]-mean, y=flux[i-lag]-mean;
      xy+=x*y; xx+=x*x; yy+=y*y;
    }
    scores[lag]=xy/Math.sqrt(xx*yy+1e-12);
    if (lag>=scale/180 && lag<=scale/60 && scores[lag]>scores[best]) best=lag;
  }
  if (scores[best]<.18) return null;
  const a=scores[best-1], b=scores[best], c=scores[best+1];
  const shift=Math.abs(a+c-2*b)>1e-8 ? .5*(a-c)/(a+c-2*b) : 0;
  return Math.round(10*scale/(best+Math.max(-.5,Math.min(.5,shift))))/10;
}

export function analyzeStudio(buffer) {
  const {sampleRate:sr, length, numberOfChannels:channels}=buffer;
  if (!Number.isInteger(sr) || sr<8000 || sr>192000 || !Number.isInteger(length) ||
      length<sr/8 || length>Math.min(sr*30,2200000) || !Number.isInteger(channels) || channels<1 || channels>8)
    throw new RangeError('Expected a short decoded Studio loop');
  const n=2**Math.round(Math.log2(sr*.043)), half=n/2, bins=half+1;
  const duration=length/sr, frames=Math.round(length/Math.min(n/4,Math.round(sr/100)));
  const samples=new Float32Array(length);
  for (let c=0; c<channels; c++) {
    const src=buffer.getChannelData(c);
    for (let i=0; i<length; i++) samples[i]+=Number.isFinite(src[i]) ? src[i]/channels : 0;
  }
  // Square-root magnitude companding keeps quiet partials without retaining PCM.
  const mag=new Uint16Array(frames*bins), phase=new Int16Array(frames*bins);
  const flux=new Float32Array(frames), attack=new Float32Array(frames);
  const re=new Float64Array(n), im=new Float64Array(n), win=new Float64Array(n), fft=studioFFT(n);
  for (let i=0; i<n; i++) win[i]=.5-.5*Math.cos(2*Math.PI*i/n);
  for (let j=0; j<frames; j++) {
    const start=Math.round(j*length/frames)-half+length;
    for (let i=0; i<n; i++) re[i]=samples[(start+i)%length]*win[i];
    im.fill(0); fft(re,im);
    for (let k=0; k<bins; k++) {
      const p=j*bins+k, amplitude=Math.sqrt(re[k]*re[k]+im[k]*im[k]);
      mag[p]=Math.min(65535,Math.round(65535*Math.sqrt(amplitude/half)));
      phase[p]=Math.round(Math.atan2(im[k],re[k])*32767/Math.PI);
    }
  }
  for (let j=0; j<frames; j++) {
    const a=j*bins, b=(j||frames)*bins-bins;
    let sum=0;
    for (let k=1; k<bins; k++) sum+=Math.max(0,mag[a+k]-mag[b+k]);
    flux[j]=sum/65535;
  }
  const sorted=flux.slice().sort(), floor=sorted[frames>>1]+.002;
  for (let j=0; j<frames; j++) {
    const strength=Math.min(1,Math.max(0,(flux[j]/floor-1.8)/3));
    for (let t=-1; t<=4; t++) {
      const p=(j+t+frames)%frames;
      attack[p]=Math.max(attack[p],strength*(t<0 ? .4 : Math.exp(-.38*t)));
    }
  }
  return {sr,length,n,frames,duration,mag,phase,attack,bpm:studioTempo(flux,duration),
    bytes:mag.byteLength+phase.byteLength+attack.byteLength};
}

// This DSP core runs identically on the rendering thread and in offline tests.
// Fixed synthesis hop, variable analysis clock. Propagate instantaneous frequency
// at spectral peaks, lock surrounding partials to those peaks, then overlap-add.
export function studioRenderer(model, options={}) {
  const {sr,n,length,frames,mag,phase,attack}=model, half=n/2, bins=half+1;
  const hop=Math.round(length/frames), tau=2*Math.PI, ph=Math.PI/32767;
  const fft=studioFFT(n), win=new Float64Array(n), norm=new Float64Array(hop);
  const re=new Float64Array(n), im=new Float64Array(n), ola=new Float64Array(n);
  const angle=new Float64Array(bins), amplitude=new Float64Array(bins), peaks=new Int32Array(bins);
  const low=new Float32Array(bins), high=new Float32Array(bins), hybrid=options.mode==='hybrid';
  const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
  const wrap=x=>x-tau*Math.round(x/tau);
  for (let k=0; k<bins; k++) {
    const hz=k*sr/n;
    low[k]=1/(1+(hz/160)**4); high[k]=1/(1+(3200/(hz||1))**4);
  }
  for (let i=0; i<n; i++) {
    win[i]=.5-.5*Math.cos(tau*i/n); norm[i%hop]+=win[i]*win[i]*n;
  }
  for (let i=0; i<n; i++) win[i]/=norm[i%hop];
  let speed=1, target=1, first=true;
  const gains={bass:1,body:1,air:1,attack:1}, levels={...gains};
  function update({rate,layers}) {
    if (Number.isFinite(rate)) target=clamp(rate,.8,1.2);
    if (layers) for (const key in levels) if (Number.isFinite(layers[key])) levels[key]=clamp(layers[key],0,1);
  }
  update(options); speed=target; Object.assign(gains,levels);
  const offset=Number.isFinite(options.offset) ? options.offset%model.duration : 0;
  const preroll=Math.ceil(half/hop)*hop;
  let cursor=(offset*sr+2*length-preroll*speed)%length, readAt=0, available=0, head=0;
  function synthesize() {
    const index=cursor*frames/length, j=Math.floor(index), frac=index-j, next=(j+1)%frames;
    const a=j*bins, b=next*bins, origin=frac<.5 ? a : b;
    const span=Math.round((j+1)*length/frames)-Math.round(j*length/frames);
    const startShift=cursor-Math.round((j+(frac<.5 ? 0 : 1))*length/frames);
    const hit=attack[j]+(attack[next]-attack[j])*frac;
    for (const key in levels) gains[key]+=(levels[key]-gains[key])*.35;
    let max=0, count=0;
    for (let k=0; k<bins; k++) {
      const x=mag[a+k], y=mag[b+k];
      amplitude[k]=(x*x+(y*y-x*x)*frac)*half/(65535**2);
      if (max<amplitude[k]) max=amplitude[k];
    }
    for (let k=1; k<half; k++) if (amplitude[k]>amplitude[k-1] && amplitude[k]>=amplitude[k+1]) peaks[count++]=k;
    if (!count) peaks[count++]=1;
    // Derive the next phase from the preceding analysis interval at unity speed.
    // At non-unit rates the synthesis increment remains independent of the cursor.
    const prior=((j+frames-1)%frames)*bins;
    const prevSpan=Math.round(j*length/frames)-Math.round((j-1)*length/frames);
    let group=0, lastGroup=-1, delta=0;
    for (let k=1; k<half; k++) {
      const carrier=tau*k/n;
      const before=wrap((phase[a+k]-phase[prior+k])*ph-carrier*prevSpan)/prevSpan;
      const after=wrap((phase[b+k]-phase[a+k])*ph-carrier*span)/span;
      const advance=hop*(carrier+before+(after-before)*frac);
      angle[k]=first ? wrap(phase[origin+k]*ph+advance*startShift/hop) : wrap(angle[k]+advance);
    }
    for (let k=1; k<half; k++) {
      while (group+1<count && 2*k>peaks[group]+peaks[group+1]) group++;
      const peak=peaks[group], amp=amplitude[k];
      // Hybrid retains the measured diffuse residual and restores transient phase.
      // Pure uses only the strongest partials above an adaptive -34 dB knee.
      const mask=hybrid ? 1 : clamp(amp/(max*.02+1e-12)-.5,0,1);
      const band=low[k]*gains.bass+high[k]*gains.air+(1-low[k]-high[k])*gains.body;
      const level=amp*mask*((1-hit)*band+hit*gains.attack);
      if (group!==lastGroup) {
        lastGroup=group;
        delta=wrap(angle[peak]-phase[origin+peak]*ph);
        if (hybrid) delta*=1-hit*high[peak];
      }
      const p=wrap(phase[origin+k]*ph+delta);
      angle[k]=p;
      re[n-k]=re[k]=level*Math.cos(p); im[n-k]=-(im[k]=level*Math.sin(p));
    }
    first=false; fft(re,im,true);
    for (let i=0; i<n; i++) ola[(head+i)&(n-1)]+=re[i]*win[i];
    re[0]=im[0]=re[half]=im[half]=0;
    readAt=head; available=hop; head=(head+hop)&(n-1);
    speed+=(target-speed)*.15;
    cursor=(cursor+hop*speed)%length;
  }
  function render(output) {
    for (let i=0; i<output.length; i++) {
      if (!available) synthesize();
      output[i]=clamp(ola[readAt],-1,1); ola[readAt]=0;
      readAt=(readAt+1)&(n-1); available--;
    }
  }
  // Align both the first audible source sample and the analysis frame grid.
  // At unity, a centered frame begins half a window before its timestamp.
  render(new Float32Array(preroll+half));
  return {render,update,position:()=>((cursor-(available+half)*speed+length)%length)/sr};
}

const studioContexts=new WeakMap();
// Optional preparation. Only our fixed DSP code goes into the blob (never asset data).
export function prepareResynth(ctx) {
  const existing=studioContexts.get(ctx);
  if (existing) return existing.ready;
  if (!ctx.audioWorklet || typeof AudioWorkletNode!=='function') return Promise.resolve(false);
  const state={enabled:false}; studioContexts.set(ctx,state);
  state.ready=(async()=>{
    let url;
    try {
      const code=[studioFFT.toString(),studioRenderer.toString(),`
        class StudioSpectralPlayer extends AudioWorkletProcessor {
          constructor({processorOptions}) {
            super();
            this.dsp=studioRenderer(processorOptions.model,processorOptions.options);
            this.frames=0;
            this.port.onmessage=({data})=>{
              if (data.stop) this.dsp=null;
              else this.dsp?.update(data);
            };
          }
          process(_,outputs) {
            if (!this.dsp) return false;
            const channel=outputs[0][0];
            this.dsp.render(channel);
            this.frames+=channel.length;
            if (this.frames>=sampleRate/20) {
              this.frames=0;
              this.port.postMessage({position:this.dsp.position(),time:currentTime+channel.length/sampleRate});
            }
            return true;
          }
        }
        registerProcessor('hfx-studio-spectrum-v1', StudioSpectralPlayer);`].join('\n');
      url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
      await ctx.audioWorklet.addModule(url);
      state.enabled=true;
    } catch { /* Older engines or blob-blocking CSP: use the compatible path. */ }
    finally { if (url) URL.revokeObjectURL(url); }
    return state.enabled;
  })();
  return state.ready;
}

export function createResynth(ctx,model,{destination=ctx.destination,mode='pure',rate=1,layers={},offset=0}={}) {
  if (ctx.sampleRate!==model.sr || !['hybrid','pure'].includes(mode)) throw new RangeError('Unexpected Studio render configuration');
  const options={mode,rate,layers,offset};
  let node, dsp, load=null, stopped=false, time=ctx.currentTime, pos=Number.isFinite(offset) ? offset : 0;
  let speed=Number.isFinite(rate) ? Math.min(1.2,Math.max(.8,rate)) : 1;
  if (studioContexts.get(ctx)?.enabled) {
    node=new AudioWorkletNode(ctx,'hfx-studio-spectrum-v1',{
      numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[1],processorOptions:{model,options}
    });
    node.port.onmessage=({data})=>{ if (!stopped) { time=data.time; pos=data.position; } };
  } else {
    // ScriptProcessor is a fallback only, e.g. for older browsers or locked-down contexts.
    dsp=studioRenderer(model,options);
    node=ctx.createScriptProcessor(2048,0,1);
    node.onaudioprocess=event=>{
      if (stopped) return;
      time=event.playbackTime; pos=dsp.position();
      const output=event.outputBuffer.getChannelData(0), before=performance.now();
      dsp.render(output);
      // Share of this callback's frame budget, not system or AudioWorklet CPU usage.
      const percent=(performance.now()-before)*ctx.sampleRate/(10*output.length);
      load=load===null ? percent : .9*load+.1*percent;
    };
  }
  const position=()=>{
    const now=pos+(stopped ? 0 : (ctx.currentTime-time)*speed);
    return ((now%model.duration)+model.duration)%model.duration;
  };
  function update(message) {
    if (stopped) return;
    if (dsp) dsp.update(message);
    else node.port.postMessage(message);
  }
  function stop() {
    if (stopped) return;
    pos=position(); stopped=true;
    if (dsp) node.onaudioprocess=null;
    else { node.port.onmessage=null; node.port.postMessage({stop:true}); node.port.close(); }
    node.disconnect(); node=null; dsp=null;
  }
  try { node.connect(destination); } catch (error) { stop(); throw error; }
  return {position,stop,getLoad:()=>stopped ? null : load,
    setLayers(value){ update({layers:value}); },
    setRate(value){
      if (!Number.isFinite(value) || stopped) return;
      pos=position(); time=ctx.currentTime; speed=Math.min(1.2,Math.max(.8,value)); update({rate:speed});
    }
  };
}
