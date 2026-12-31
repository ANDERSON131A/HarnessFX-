// A monotonic clock (milliseconds) is supplied by the caller. No playback or timers here.
export function createPulse({baseline=30}={}) {
  const clamp=x=>Math.max(0,Math.min(1,x));
  const valid=x=>Number.isFinite(x)&&x>0&&x<=100000;
  let reference=valid(baseline)?baseline:30, previous, rate=1, tension=0, activity=0, average, quiet=0;
  function update({now,tps,phase='idle',tools=0,agents=0,error=false,progress}={}) {
    const clock=Number.isFinite(now)?Math.max(previous??now,now):previous??0;
    const elapsed=(clock-(previous??clock))/1000;
    previous=clock;
    const dt=Math.min(elapsed,1);
    const follow=(a,b,t)=>a+(b-a)*-Math.expm1(-dt/t);
    const idle=phase==='idle', waiting=phase==='waiting', measuring=valid(tps)&&!idle&&!waiting;
    if(elapsed>8){ average=undefined; activity=0; tension=0; }
    if(measuring){
      quiet=0;
      // Limit the contribution of any single batched network delivery.
      average=average===undefined?tps:follow(average,Math.min(tps,Math.max(4*average,2*reference)),1.5);
      reference=follow(reference,Math.min(2*reference,Math.max(.5*reference,average)),60);
    } else if((quiet+=elapsed)>1.5||waiting||idle) average=undefined;
    const pulse=average===undefined?.5:clamp(.5+Math.log2(average/reference)*.28);
    const complexity=idle?0:clamp(Math.log2(1+(valid(agents)?agents:0))/3);
    const work=clamp((valid(tools)?tools:0)/4);
    tension=error?1:follow(tension,0,3);
    const target=idle?0:waiting?.12:clamp(.16+.34*pulse+.2*complexity+.18*work+(phase==='executing'?.12:0));
    activity=follow(activity,target,target>activity?1:2);
    const speed=idle?1:waiting?.96:1+(pulse-.5)*(pulse>.5?.16:.08);
    const desired=Math.abs(speed-1)<.005?1:speed;
    rate=follow(rate,desired,desired>rate?2:4);
    return {rate,energy:activity,focus:phase==='thinking'?1:idle?0:.35,tension,complexity,pulse,
      progress:Number.isFinite(progress)?clamp(progress):null,baseline:reference};
  }
  return {update};
}

// Media-shaped adapter so resynthesis shares the same voice cap, cancellation, fades and buses.
export function createMusicOutput({mode,prepare,analyze,render,onFallback,context=()=>new AudioContext({sampleRate:48000})}) {
  let ctx, closed=false;
  const models=new Map();
  function makeMusic({url,bytes,asset,makeAudio}) {
    const kind=mode();
    if(kind==='original'||!asset||bytes.length>512*1024)return makeAudio(url);
    let stopped=false, gain, engine, fallback, level=0, speed=1, layers;
    const track={
      get volume(){return level;},set volume(v){
        level=v;if(fallback)fallback.volume=v;
        if(gain)gain.gain.setTargetAtTime(v,ctx.currentTime,.012);
      },
      get playbackRate(){return speed;},set playbackRate(v){speed=v;engine?.setRate(v);if(fallback)fallback.playbackRate=v;},
      setLayers({energy=0,complexity=0,tension=0,focus=0}){
        layers={bass:.66+.34*energy,body:.82+.18*focus,air:.55+.3*energy+.15*complexity,attack:.45+.45*energy+.1*tension};
        engine?.setLayers(layers);
      },
      async play(){
        try{
          ctx??=context();
          if(ctx.state==='suspended') {
            // Autoplay policy can leave resume pending indefinitely. Fall back instead of hanging.
            void ctx.resume().catch(()=>{});
          }
          if(!models.has(asset)){
            if(models.size>=3)models.delete(models.keys().next().value);
            const job=Promise.all([ctx.decodeAudioData(bytes.slice().buffer),prepare(ctx)]).then(([buffer])=>{
              if(closed||buffer.duration>20)throw Error('Outside live analysis budget');
              return analyze(buffer);
            });
            models.set(asset,job);
            job.catch(()=>{if(models.get(asset)===job)models.delete(asset);});
          }
          const model=await models.get(asset);
          if(stopped||closed)return;
          if(ctx.state!=='running')throw Error('Context suspended');
          gain=ctx.createGain();gain.gain.value=level;gain.connect(ctx.destination);
          engine=render(ctx,model,{mode:kind,destination:gain,rate:speed,layers:layers??{}});
        } catch {
          gain?.disconnect();gain=null;
          if(stopped||closed)return;
          onFallback?.();fallback=makeAudio(url);
          Object.assign(fallback,{loop:true,volume:level,playbackRate:speed,preservesPitch:true});
          fallback.onerror=()=>track.onerror?.();return fallback.play();
        }
      },
      pause(){stopped=true;engine?.stop();gain?.disconnect();fallback?.pause();},
      removeAttribute(key){fallback?.removeAttribute(key);},load(){fallback?.load();}
    };
    return track;
  }
  return {makeMusic,dispose(){closed=true;models.clear();if(ctx)void ctx.close().catch(()=>{});}};
}
