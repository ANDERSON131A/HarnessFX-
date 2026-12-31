window.__ModuleLoader__.load({
  id: 'dsh-harnessfx-player',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const namespace = 'dsh-harnessfx-player';
    const MAX_SESSIONS = 8;
    const dictionaries = {
      en: {
        choose: 'Choose soundpack', chooseStarter: 'Choose original starter archive', enable: 'Enable / test', disable: 'Disable', mute: 'Mute', unmute: 'Unmute',
        volume: 'Sound volume', noFile: 'Choose a local soundpack or starter archive first.',
        busMaster: 'Master', busBgm: 'BGM', busAmbience: 'Ambience', busSfx: 'SFX', busAlert: 'Alert',
        profile: 'Profile', profileWorkshop: 'Workshop', profileDigital: 'Digital', profileMinimal: 'Minimal',
        waiting: 'Monitoring', connecting: 'Connecting to live events…', disabled: 'Sound monitoring is disabled.',
        loading: 'Loading soundpack…', loaded: 'Soundpack loaded. Enable to listen.', invalid: 'Invalid soundpack; previous pack retained.',
        unsupported: 'This cue needs an unavailable starter sound, or has no sound.',
        reconnect: 'Sound disabled after disconnect or stream failure. Enable again to listen.',
        partial: 'Some event streams are unavailable.', emptyRoster: 'Waiting for a session.', noFocus: 'Open a conversation to start monitoring.',
        unavailable: 'Live event streams unavailable. Automatic sound is disabled.',
        blocked: 'Playback failed or was blocked by the browser.',
        starterLoaded: 'Starter loaded locally. Enable to listen.', starterInvalid: 'Starter archive not recognized; previous soundpack retained.', starterPresent: 'Starter: loaded', starterAbsent: 'Starter: not loaded',
        scope: 'Runs while enabled: up to 8 recent ordinary sessions. Starter audio is loaded only from your selected local archive.',
      },
      'zh-CN': {
        choose: '选择音效包', chooseStarter: '选择原始音效包压缩档', enable: '启用 / 测试', disable: '停用', mute: '静音', unmute: '取消静音',
        volume: '音效音量', noFile: '请先选择本地 HFX 音效包或原始压缩档。',
        busMaster: '主音量', busBgm: '背景音乐', busAmbience: '环境音', busSfx: '操作音效', busAlert: '通知音效',
        profile: '风格', profileWorkshop: '工坊', profileDigital: '电子', profileMinimal: '精简',
        waiting: '正在监听', connecting: '正在连接实时事件…', disabled: '音效监听已停用。',
        loading: '正在加载音效包…', loaded: '音效包已加载，请启用。', invalid: '音效包无效；保留之前的音效包。',
        unsupported: '该事件需要不可用的内置音效，或没有音效。',
        reconnect: '连接重置或事件流失败后音效已停用，请重新启用。',
        partial: '部分会话事件流异常。', emptyRoster: '暂无可监听的会话。', noFocus: '请切换至一个对话以开始监听。',
        unavailable: '实时事件流不可用，自动音效已停用。',
        blocked: '播放失败或被浏览器阻止。',
        starterLoaded: '已从本地载入原始音效，请启用。', starterInvalid: '无法识别原始压缩档；保留之前的音效包。', starterPresent: '原始音效：已载入', starterAbsent: '原始音效：未载入',
        scope: '启用后监听最多 8 个最近的一般会话；原始音效仅从您选择的本地压缩档加载。',
      },
      'zh-TW': {
        choose: '選擇自訂音效包（.json）', chooseStarter: '選擇原始音效包（.tgz）', enable: '啟用自動音效', disable: '停用自動音效', mute: '靜音', unmute: '取消靜音',
        volume: '音效音量', noFile: '要啟用自動音效，請先選擇原始壓縮檔或自訂音效包。',
        busMaster: '主音量', busBgm: '背景音樂', busAmbience: '環境音', busSfx: '操作音效', busAlert: '通知音效',
        profile: '風格', profileWorkshop: '工坊', profileDigital: '電子', profileMinimal: '精簡',
        waiting: '正在監聽', connecting: '正在連接即時事件…', disabled: '音效監聽已停用。',
        loading: '正在載入音效包…', loaded: '音效包已載入，請啟用。', invalid: '音效包無效；保留之前的音效包。',
        unsupported: '此事件需要不可用的內建音效，或沒有音效。',
        reconnect: '連線重置或事件流失敗後音效已停用，請重新啟用。',
        partial: '部分會話事件流異常。', emptyRoster: '目前沒有可監聽的會話，等待會話開始。', noFocus: '請切換到一個對話以開始監聽。',
        unavailable: '即時事件流不可用，自動音效已停用。',
        blocked: '播放失敗或被瀏覽器阻止。',
        starterLoaded: '已從本機載入原始音效，請啟用。', starterInvalid: '無法識別原始壓縮檔；保留之前的音效包。', starterPresent: '原始音效：已載入', starterAbsent: '原始音效：未載入',
        scope: '啟用後監聽最多 8 個最近的普通會話；原始音效僅從您選擇的本機壓縮檔載入。',
      },
    };
    return {
      // Cordis checks namespace access independently of the parent service.
      inject: ['slots', 'remote', 'remote:session', 'remote:settings', 'locale'],
      apply(ctx, config) {
        // Monitoring lives at plugin scope, not inside a page component, so it
        // survives leaving the settings page. Only an explicit output test
        // can play without a pack. It never subscribes to sessions.
        let fallback=false;
        const music=createMusicOutput({mode:()=>options.renderer,prepare:prepareResynth,analyze:analyzeStudio,render:createResynth,onFallback(){fallback=true;notifyActivity();}});
        const player = createPackPlayer({ makeMusic:music.makeMusic, onError: () => fail('blocked') });
        let loopRule=null;
        const background = createBackgroundController({ fadeInMs: 350, fadeOutMs: 450, start(cue,opts){
          if(!loopRule)return null;
          return player.startLoop(loopRule.cue,{...opts,gain:loopRule.gain,synth:loopRule.synth});
        }});
        let reminder = null;
        let disposed = false;
        let muted = false;
        // First install uses unity gain on all buses. Saved choices take precedence.
        let builtIn = !!localDefaults.builtIn;
        const buses = [['master', 'busMaster'], ['bgm', 'busBgm'], ['ambience', 'busAmbience'], ['sfx', 'busSfx'], ['alert', 'busAlert']];
        let selected = false;
        let starterLoaded = false;
        let loading = false;
        let enabled = false;
        let restoring = false, saveNotice = '', settingsView, saving = false, saveTimer = null;
        let pendingPrefs = {}, savedPrefs = {}, restoreEnabled = false;
        let loadEpoch = 0;
        let status = 'noFile';
        let partial = false, personal = false, customPack = false;
        const options = { mode: 'active', limit: MAX_SESSIONS, otherCues: false, monitor: false, expandedSounds: true,
          adaptive:true,renderer:'original',classic:!localDefaults.builtIn,systemSounds:false };
        const validOption = (key, value) => key === 'mode' ? ['active','focused','all'].includes(value)
          : key === 'renderer' ? ['original','pure','hybrid'].includes(value)
          : key === 'limit' ? [1,4,8].includes(value) : typeof value === 'boolean';
        let focused = null, phase = null, overflow = 0, chosen = new Map();
        const retries = new Map(), views = new Map(), viewListeners = new Set();
        let lastBackground = null, monitorAvailable = false;
        const important = new Set(['complete','cancel','error','approval','grant']);
        let refreshBackground = () => {};
        const sessions = new Map(); // sessionId -> { state, controller, running }
        const faulted = new Set(); // sessions dropped for runaway pending events
        let rosterTicket = null;
        let rosterInfo = '';
        let refreshQueued = false;
        const listeners = new Set();
        const notify = () => listeners.forEach((fn) => fn());
        let uiTimer = null;
        function notifyActivity() {
          if (listeners.size && uiTimer === null) uiTimer = setTimeout(() => {
            uiTimer = null; notify();
          }, 125);
        }

        // DSH desktop may change its HTTP port at restart. Keep only small
        // preferences in the profile via the official revisioned settings API.
        const entryId = 'harnessfx-player';
        // Client unary RPCs return RemoteResult<T>, not the Host's raw T.
        // Stream frames, by contrast, arrive directly from the async iterator.
        function unwrap(result) {
          if (result?.ok !== true) throw result?.error ?? Error('Invalid remote result');
          return result.value;
        }
        let received = 0, played = 0;
        function diagnostics(lang) {
          const ready = [...sessions.values()].filter(entry => entry.ready).length;
          const ratio = `${ready}/${chosen.size}`;
          const text = lang === 'en' ? `Connected ${ratio} · Events ${received} · Cues ${played}`
            : lang === 'zh-CN' ? `已连接 ${ratio} 个会话 · 收到事件 ${received} · 已播放提示音 ${played}`
            : `已連線 ${ratio} 個會話 · 收到事件 ${received} · 已播放提示音 ${played}`;
          return text + (enabled && rosterInfo ? ` · ${rosterInfo}` : '');
        }
        async function preferencesView() {
          const result = unwrap(await ctx.remote.settings.describe());
          const view = result.namespaces.find(v => v.ns === entryId || v.ns === `include:${entryId}`);
          if (!view || !result.writable) throw Error('Settings unavailable');
          return view;
        }
        const version = key => localDefaults.keys[key] ?? '';
        const eventRules = createEventRules(eventIds, CUES);
        const synthetic = createSynthBank(eventIds);
        let lastAuto = -Infinity;
        const sc=createSoundscape();
        let lastFocus=null, approvalIds=['approval'], pulseTimer=null, pulseView=null,stopUi,uiEnabled=false;
        const wired = new Set([...supportedEvents,...liveIds,...soundscapeIds,...uiEventIds,'ui_session_switch','approval_reminder','theme_change','locale_change','session_status','session_add','session_remove']);
        function tickPulse(){
          if(disposed||muted||!enabled)return;
          const now=performance.now(), entry=sessions.get(lastBackground);
          const ids=sc.tick({focused,mode:options.mode,otherCues:options.otherCues});
          if(ids.length)notifyEvent(ids,null);
          if(!entry||!phase){pulseView=null;return;}
          const fresh=now-entry.sampleAt<1800;
          const tps=fresh?entry.tps:null;
          const state=entry.pulse.update({now,tps,phase,agents:entry.agents,tools:entry.state.snapshot().tools,error:entry.error,progress:entry.progress});
          entry.error=false;
          if(!options.adaptive)state.rate=1;
          pulseView={...state,tps,estimated:fresh&&entry.estimated};
          player.pulse(options.adaptive?state:{rate:1,energy:1,focus:1,complexity:1,tension:1});
          notifyActivity();
        }
        function syncPulse(){
          const run=enabled&&!muted&&!disposed&&sessions.size>0;
          if(run&&pulseTimer===null&&typeof setInterval==='function')pulseTimer=setInterval(tickPulse,250);
          if(!run){if(pulseTimer!==null)clearInterval(pulseTimer);pulseTimer=null;pulseView=null;}
        }
        function systemEvent(ids){
          if(!enabled||muted||disposed)return;
          const rules=eventRules.snapshot();
          const candidates=sc.event(null,ids,{focused});
          if(ids.some(k=>/^(network_)?(offline|online)$/.test(k)))aggregateBackground();
          if(options.systemSounds||candidates.some(id=>rules[id]))notifyEvent(candidates,null);
        }
        let liveStatus = 'idle';
        const live = createLiveClient({keys:liveIds,status(value){liveStatus=value; if(!disposed) notify();},
          receive(id,ids,metrics){
            if(id===null)return systemEvent(ids);
            const entry = sessions.get(id);
            if (!entry || !chosen.has(id)) return;
            const speed=metrics?.tps??metrics?.estimatedTps;
            if(Number.isFinite(speed)&&speed>0){entry.sampleAt=performance.now();entry.tps=speed;entry.estimated=metrics.tps==null;}
            if(Number.isFinite(metrics?.agents))entry.agents=metrics.agents;
            if(!ids.length)return;
            if(ids.includes('response_start')||ids.includes('typing'))entry.responding=true;
            if(ids.some(key=>['model_finish','model_request','thinking_start','agent_idle','agent_error','tool_prepare'].includes(key)))entry.responding=false;
            ids=sc.event(id,ids,{focused});
            aggregateBackground();
            if (focused && focused !== id && options.mode !== 'all' && (options.mode === 'focused' || (!options.otherCues && !ids.includes('question')))) return;
            notifyEvent(ids,null,entry.controller.signal);
          }});
        function syncLive(){
          const rules = eventRules.snapshot();
          const nextUi=options.systemSounds||uiEventIds.some(id=>rules[id]);
          uiEnabled=nextUi;stopUi?.ready?.();
          const wanted = enabled && !muted && !disposed && (options.adaptive || options.systemSounds || options.expandedSounds || [...liveIds,...soundscapeIds].some(id=>rules[id]));
          if (wanted && (typeof fetch !== 'function' || typeof URLSearchParams !== 'function')) {
            live.stop(); liveStatus = 'offline'; return;
          }
          live.follow(wanted ? [...sessions.keys()].filter(id=>chosen.has(id)) : [],wanted);
        }
        function notifyEvent(ids, base, signal) {
          if (muted || !enabled || disposed || signal?.aborted) return;
          const sound = eventRules.resolve(ids, base, options.expandedSounds);
          if (!sound) return;
          const savedRule=sound.id && eventRules.snapshot()[sound.id];
          const automatic=sound.id && (!savedRule||savedRule.cue==='default');
          if(automatic&&!savedRule&&['session_saved','tool_check','tool_execute','tool_post','session_status'].includes(sound.id))return;
          const classic=automatic && options.classic && !isKeyStroke(sound.id) && classicCue(sound.id);
          const synth = !classic && sound.id && synthetic(sound.id);
          const fileSearch=sound.id==='file_glob'||sound.id==='file_grep';
          if (automatic && !fileSearch && !isKeyStroke(sound.id) && options.expandedSounds && (synth?.cue==='read'||classic&&!important.has(classic))) {
            const time=Date.now();
            if (time-lastAuto<180) return;
            lastAuto=time;
          }
          player.play(classic || synth?.cue || sound.cue,{gain:sound.gain,synth}).then(result => {
            if (disposed || signal?.aborted || !enabled) return;
            if (result.status === 'played') { played++; notifyActivity(); }
            if (result.status === 'playback-error') fail('blocked');
          });
        }
        async function flushPrefs() {
          if (saving || !settingsView || !Object.keys(pendingPrefs).length) return;
          saving = true;
          const next = { ...savedPrefs, ...pendingPrefs };
          pendingPrefs = {};
          try {
            if (!settingsView.ns) {
              const current = await preferencesView();
              if ((current.value.playback || '') !== settingsView.original) throw Error('Settings conflict');
              settingsView = current;
            }
            const result = unwrap(await ctx.remote.settings.update(settingsView.ns, { playback: JSON.stringify(next) }, settingsView.revision));
            settingsView = result;
            savedPrefs = next;
            saveNotice = '偏好已儲存';
          } catch {
            settingsView = null;
            saveNotice = '偏好未儲存，請重新載入插件再試。';
          } finally {
            saving = false;
            if (!disposed) notify();
            if (saveTimer === null) void flushPrefs();
          }
        }
        function remember(key, value, slider = false) {
          if (!settingsView) return;
          pendingPrefs[key] = { value, version: version(key) };
          if (saveTimer !== null) clearTimeout(saveTimer);
          saveTimer = null;
          saveNotice = '儲存中…';
          if (slider) saveTimer = setTimeout(() => { saveTimer = null; void flushPrefs(); }, 300);
          else void flushPrefs();
        }
        async function restore() {
          restoring = true;
          const prefs = { ...localDefaults.prefs };
          try {
            const view = config?.playback ? { original: config.playback.get() || '' } : await preferencesView();
            if (disposed) return;
            const saved = JSON.parse((view.original ?? view.value.playback) || '{}');
            if (saved?.eventRules?.version === version('eventRules')) {
              eventRules.restore(saved.eventRules.value);
              savedPrefs.eventRules = {value:eventRules.snapshot(),version:version('eventRules')};
            }
            for (const key of [...BUS_NAMES, 'enabled', 'muted', 'profile', 'systemLanguage', ...Object.keys(options)]) {
              const item = saved?.[key];
              if (item?.version !== version(key)) continue;
              const value = item.value;
              if (BUS_NAMES.includes(key) ? Number.isFinite(value) && value >= 0 && value <= 1
                : key === 'profile' ? isProfile(value) : validOption(key,value)) {
                prefs[key] = value;
                savedPrefs[key] = item;
              }
            }
            settingsView = view;
          } catch { prefs.enabled = false; saveNotice = '無法讀取偏好，變更僅限本次。'; }
          if (disposed) return;
          for (const key of BUS_NAMES) if (key in prefs) player.setBus(key, prefs[key]);
          player.setProfile(prefs.profile);
          muted = prefs.muted === true;
          for (const key of Object.keys(options)) if (key in prefs) options[key] = prefs[key];
          viewListeners.forEach(update => update());
          useSystemLanguage = prefs.systemLanguage === true;
          restoreEnabled = prefs.enabled === true;
          restoring = false;
          if (localDefaults.assets) {
            try {
              personal = !!localDefaults.thinking && ctx.remote?.$host?.isLoopback === true;
              const assets = personal ? { ...localDefaults.assets, thinking: localDefaults.thinking } : localDefaults.assets;
              loaded(player.loadVerifiedStarter(assets), true);
              if (restoreEnabled) enable(true);
            } catch { status = 'starterInvalid'; }
          }
          notify();
        }

        let preview = null, feedback = '', useSystemLanguage = false;
        function stopPreview() {
          if (!preview) return;
          const context = preview;
          preview = null;
          context.close().catch(() => {});
        }
        // One short, locally synthesized diagnostic beep. No file, network,
        // permanent AudioContext or permission to turn on event monitoring.
        async function testOutput() {
          if (disposed) return;
          stopPreview();
          const master = player.getBus('master');
          if (muted || !master) {
            feedback = muted ? '目前已靜音，請先取消靜音。' : '主音量為零，請先調高主音量。';
            notify(); return;
          }
          let context;
          try {
            context = new AudioContext();
            preview = context;
            feedback = '正在測試聲音…'; notify();
            await context.resume();
            if (preview !== context) return;
            const tone = context.createOscillator(), gain = context.createGain();
            const start = context.currentTime;
            tone.frequency.value = 660;
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(master * 0.3, start + 0.015);
            gain.gain.linearRampToValueAtTime(0, start + 0.42);
            tone.connect(gain); gain.connect(context.destination);
            tone.onended = () => {
              if (context !== preview) return;
              stopPreview();
              feedback = '試音結束。若沒聽到，請檢查 Windows 音量混音器和輸出裝置。'; notify();
            };
            tone.start(start); tone.stop(start + 0.43);
          } catch (_) {
            if (disposed || (context && preview !== context)) return;
            stopPreview(); feedback = '無法播放測試音，請確認音訊輸出裝置可用後再試。'; notify();
          }
        }

        function stopSession(id) {
          const entry = sessions.get(id);
          if (!entry) return;
          entry.controller.abort();
          sessions.delete(id);
          sc.forget(id);syncPulse();
          reminder?.clearScope(id);
        }
        function stopAllSessions() {
          live.stop();
          if (!enabled && !disposed) viewListeners.forEach(update => update());
          for (const id of [...sessions.keys()]) stopSession(id);
          for (const row of retries.values()) clearTimeout(row.timer);
          retries.clear(); chosen.clear(); overflow = 0; phase = null; lastBackground = null;
          sc.reset();syncPulse();
          clearTimeout(uiTimer); uiTimer = null;
        }
        function aggregateBackground() {
          syncPulse();
          if (muted || !enabled) { phase = null; return background.setPhase(null); }
          const rank = { waiting: 4, executing: 3, responding:2, thinking: 1 };
          let next = null, owner = null;
          for (const [id,entry] of sessions) {
            if (options.mode !== 'all' && focused && id !== focused) continue;
            const snap = entry.state.snapshot();
            const p = snap.phase === 'waiting' ? 'waiting' :
              options.monitor && id === focused && entry.running && [...views.values()].some(v => v.id === id && v.busy) ? 'executing' :
              entry.responding && !snap.tools ? 'responding' : snap.phase || (entry.running && entry.ready ? 'thinking' : null);
            if (!p) continue;
            if (options.mode === 'active' && !focused && id === lastBackground) { next = p; owner = id; break; }
            if ((rank[next] ?? 0) < rank[p]) { next = p; owner = id; }
          }
          lastBackground = owner; phase = next;
          const detail=sc.detail(owner,phase),base=phase?`bgm.${phase}`:null;
          const rules=eventRules.snapshot();
          const key=[detail,base].find(k=>k&&rules[k]);
          const choice=rules[key];
          const cue=choice && choice.cue!=='default'?choice.cue:base;
          const synth=cue==='synth'?synthetic(key):null;
          const nextRule=cue&&cue!=='mute'&&choice?.gain!==0?{cue:synth?.cue??cue,gain:choice?.gain??1,synth}:null;
          if(loopRule?.cue!==nextRule?.cue||loopRule?.gain!==nextRule?.gain||loopRule?.synth?.id!==nextRule?.synth?.id)background.stop();
          loopRule=nextRule;
          background.setPhase(loopRule?(phase||'waiting'):null);
        }
        refreshBackground = aggregateBackground;

        function fail(kind) {
          if (disposed || !enabled) return;
          enabled = false;
          stopAllSessions();
          rosterTicket?.abort();
          faulted.clear(); partial = false;
          reminder?.clear();
          background.stop(); player.stop();
          status = kind; notify();
        }

        function updateHealth() {
          if (!enabled || loading || disposed) return;
          syncLive();
          partial = [...chosen.keys()].some(id => faulted.has(id) || retries.has(id));
          status = partial ? 'partial' : !chosen.size ? (options.mode === 'focused' && !focused ? 'noFocus' : 'emptyRoster')
            : [...sessions.values()].filter(s => s.ready).length === chosen.size ? 'waiting' : 'connecting';
          aggregateBackground(); notify();
        }
        function streamLost(id, controller, attempt) {
          if (controller.signal.aborted || disposed || !enabled || sessions.get(id)?.controller !== controller) return;
          stopSession(id);
          if (attempt >= 3) faulted.add(id);
          else {
            const timer = setTimeout(() => {
              retries.delete(id);
              if (!disposed && enabled && chosen.has(id) && !sessions.has(id)) startStream(id, attempt + 1);
            }, 1000 * (2 ** attempt));
            retries.set(id, {timer, attempt});
          }
          updateHealth();
        }
        function startStream(id, attempt = 0) {
          const controller = new AbortController();
          let lastSequence = -1;
          const state = createSessionState();
          const routeFrame=createFrameRouter();
          const entry = { state, controller, pulse:createPulse(),running: chosen.get(id) === true, ready: false };
          sessions.set(id, entry);
          sc.sync(id,entry.running);
          const watchdog = setTimeout(() => streamLost(id, controller, attempt), 10000);
          controller.signal.addEventListener('abort', () => clearTimeout(watchdog), {once:true});
          (async () => {
            try {
              const stream = ctx.remote.session.observeEvent({ address: { kind: 'session', sessionId: id } }, controller.signal);
              for await (const frame of stream) {
                if (controller.signal.aborted || !enabled || disposed) break;
                if (frame.type === 'ready') {
                  clearTimeout(watchdog); entry.ready = true;
                  updateHealth(); continue;
                }
                if (frame.type !== 'event' || !frame.event) continue;
                if (!Number.isSafeInteger(frame.event.seq) || frame.event.seq <= lastSequence) continue;
                lastSequence = frame.event.seq;
                received++;
                attempt = 0;
                notifyActivity();
                if (frame.event.type === 'turn/end' || frame.event.type === 'turn/start') {
                  entry.running = frame.event.type === 'turn/start';
                  chosen.set(id, entry.running);
                }
                const outcome = state.accept(frame.event);
                if (outcome.fault) {
                  // Runaway pending events in one session must not silence
                  // the others: drop it, keep the rest, say so honestly.
                  stopSession(id);
                  faulted.add(id); partial = true; status = 'partial';
                  aggregateBackground(); notify();
                  break;
                }
                if(['turn/end','turn/start','tool/call'].includes(frame.event.type))entry.responding=false;
                if(frame.event.type==='turn/start'){entry.sampleAt=undefined;entry.progress=null;entry.agents=0;}
                const candidates=routeFrame(frame.event,outcome.cue,outcome.accepted);
                const action = outcome.approval;
                if(action?.action==='asked'&&!candidates.includes('approval'))candidates.push('approval');
                const ids=sc.event(id,candidates,{event:frame.event,base:outcome.cue,accepted:outcome.accepted,focused});
                const progress=ids.find(k=>/^progress_\d+$/.test(k));
                if(progress)entry.progress=Number(progress.slice(9))/100;
                if(ids.includes('retry_success'))entry.error=false;
                else if(ids.some(k=>/error|fail|retry/.test(k)))entry.error=true;
                if (!outcome.accepted && frame.event.type === 'turn/end') aggregateBackground();
                if (action?.action === 'asked') {
                  approvalIds=['approval',...ids.filter(k=>k!=='approval')];
                  reminder?.asked(action.id, id);
                  if(ids.includes('approval_multiple')&&eventRules.snapshot().approval_multiple)notifyEvent(['approval_multiple'],null,controller.signal);
                }
                if (action?.action === 'decided') reminder?.decided(action.id, id);
                if (action?.action === 'clear') reminder?.clearScope(id);
                if (outcome.accepted||ids.length) aggregateBackground();
                const audible = !focused || focused === id || options.mode === 'all' ||
                  (options.mode !== 'focused' && (options.otherCues || important.has(outcome.cue)));
                if (audible && !muted && action?.action!=='asked' && (outcome.accepted || !['turn/start','turn/end','tool/call','tool/result','approval/asked','approval/decided','compaction/start','compaction/end'].includes(frame.event.type))) {
                  // The real request supersedes the legacy tool-name approximation.
                  if (liveStatus === 'ready' && ids.includes('question') && (options.expandedSounds || ['synth',...CUES].includes(eventRules.snapshot().question?.cue))) continue;
                  notifyEvent(ids,outcome.cue,controller.signal);
                }
              }
            } catch { /* A terminal stream error follows the same bounded retry path as EOF. */ }
            finally { streamLost(id, controller, attempt); }
          })();
        }

        async function refreshRoster(retry = false) {
          if (!enabled || disposed) return;
          let api;
          try {
            if (typeof ctx.remote?.$on === 'function') api = ctx.remote.session;
          } catch { /* Cordis may reject an unavailable namespace before RPC. */ }
          if (!api?.list || !api.observeEvent) {
            enabled = false;
            stopAllSessions();
            rosterTicket?.abort();
            faulted.clear(); partial = false;
            reminder?.clear();
            background.stop(); player.stop();
            status = 'unavailable'; notify();
            return;
          }
          rosterTicket?.abort();
          const controller = new AbortController();
          rosterTicket = controller;
          rosterInfo = retry ? '清單逾時，重試中' : '讀取會話清單中';
          notify();
          const timeout = setTimeout(() => {
            if (controller.signal.aborted || disposed || !enabled) return;
            controller.abort();
            if (!retry) void refreshRoster(true);
            else if (!sessions.size) fail('reconnect');
            else { rosterInfo = '更新清單逾時'; notify(); }
          }, 8000);
          controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
          let items;
          try {
            items = unwrap(await api.list({}, controller.signal)).items;
            if (!Array.isArray(items)) throw Error('Invalid session list');
          } catch (_) {
            if (!controller.signal.aborted && enabled && !disposed) {
              if (!sessions.size) fail('reconnect');
              else { rosterInfo = '更新清單失敗'; notify(); }
            }
            return;
          } finally { clearTimeout(timeout); }
          if (controller.signal.aborted || !enabled || disposed) return;
          const eligible = items.filter((s) => s && typeof s.sessionId === 'string' && s.origin !== 'subagent' &&
            (!s.blank || s.running || s.sessionId === focused) && (options.mode !== 'focused' || s.sessionId === focused))
            .sort((a,b) => Number(b.sessionId === focused) - Number(a.sessionId === focused) || Number(!!b.running) - Number(!!a.running) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
          rosterInfo = `清單 ${items.length} · 符合 ${eligible.length}`;
          chosen = new Map(eligible.slice(0,options.limit).map(s => [s.sessionId,!!s.running]));
          overflow = Math.max(0, eligible.length - chosen.size);
          for (const [id,row] of retries) if (!chosen.has(id)) { clearTimeout(row.timer); retries.delete(id); }
          for (const id of faulted) if (!chosen.has(id)) faulted.delete(id);
          for (const id of [...sessions.keys()]) if (!chosen.has(id)) stopSession(id);
          for (const [id,running] of chosen) {
            if (sessions.has(id)) sessions.get(id).running = running;
            else if (!faulted.has(id) && !retries.has(id)) startStream(id);
          }
          updateHealth();
        }
        function queueRefresh() {
          if (refreshQueued || disposed) return;
          refreshQueued = true;
          queueMicrotask(() => { refreshQueued = false; refreshRoster(); });
        }

        let resumeAfterLoad = false;
        async function choose(file, starterArchive = false) {
          if (!file || disposed) return;
          if (!loading) resumeAfterLoad = enabled;
          enabled = false;
          stopAllSessions();
          rosterTicket?.abort();
          faulted.clear(); partial = false;
          loading = true;
          background.stop();
          player.stop();
          reminder?.clear();
          const request = ++loadEpoch;
          status = 'loading'; notify();
          try {
            const result = await (starterArchive ? player.loadStarter(file) : player.load(file));
            if (disposed || request !== loadEpoch || result.status === 'superseded') return;
            if (starterArchive) { builtIn = false; personal = false; }
            else customPack = true;
            loaded(result, starterArchive);
            feedback = '';
          } catch (_) {
            if (disposed || request !== loadEpoch) return;
            loading = false;
            status = starterArchive ? 'starterInvalid' : 'invalid';
            if (resumeAfterLoad) feedback = dictionaries['zh-TW'][status];
          }
          if (resumeAfterLoad) enable(true);
          notify();
        }
        function loaded(result, starterArchive) {
            selected = true;
            starterLoaded = result.starterLoaded;
            loading = false;
            reminder?.dispose();
            reminder = createReminder({
              interval: result.settings.approvalReminder.intervalMs,
              repeat: result.settings.approvalReminder.enabled,
              onReminder: kind => notifyEvent(kind === 'asked' ? approvalIds : sc.event(null,['approval_reminder','approval'],{focused}),'approval'),
            });
            status = starterArchive ? 'starterLoaded' : 'loaded';
        }
        function enable(automatic = false) {
          if (!selected || disposed || loading || enabled) return;
          enabled = true;
          stopUi?.ready?.();
          viewListeners.forEach(update => update());
          received = played = 0;
          status = 'connecting'; notify();
          if (!automatic) { restoreEnabled = true; remember('enabled', true); notify(); }
          if (!automatic && !muted) player.play('complete').then((result) => {
            if (disposed || !enabled) return;
            if (result.status === 'playback-error') fail('blocked');
            else if (['inherit-unsupported', 'builtin-unsupported', 'empty'].includes(result.status)) { status = 'unsupported'; notify(); }
          });
          refreshRoster();
        }
        function disable() {
          if (!enabled || disposed) return;
          restoreEnabled = false; remember('enabled', false);
          enabled = false;
          stopAllSessions();
          rosterTicket?.abort();
          faulted.clear(); partial = false;
          reminder?.clear();
          background.stop(); player.stop();
          status = 'disabled'; notify();
        }

        function syncViews() {
          if (disposed) return;
          const ids = new Set([...views.values()].map(v => v.id));
          const next = ids.size === 1 ? ids.values().next().value : null;
          const changed = next !== focused;
          if(next&&lastFocus&&lastFocus!==next)systemEvent(['ui_session_switch']);
          if(next)lastFocus=next;
          focused = next;
          monitorAvailable = !!focused && [...views.values()].some(v => v.id === focused && v.available);
          if (changed && enabled) {
            if (options.mode === 'focused') stopAllSessions();
            queueRefresh();
          }
          aggregateBackground(); notifyActivity();
        }
        function MonitorHint({useProjection, token}) {
          const data = useProjection('localAgentMonitor');
          const available = Array.isArray(data?.calls), busy = available && data.calls.length > 0;
          React.useEffect(() => {
            Object.assign(token, {available, busy}); syncViews();
            return () => { Object.assign(token,{available:false,busy:false}); syncViews(); };
          }, [available,busy,token]);
          return null;
        }
        const Guard = React.Component && class extends React.Component {
          state = {failed:false};
          static getDerivedStateFromError() { return {failed:true}; }
          render() { return this.state.failed ? null : this.props.children; }
        };
        function Conversation({sessionId,useProjection}) {
          const [token] = React.useState({});
          const [,rerender] = React.useState(0);
          React.useEffect(() => {
            if (!sessionId) return;
            const update = () => rerender(n => n+1);
            token.id = sessionId; views.set(token,token); viewListeners.add(update); syncViews();
            return () => { views.delete(token); viewListeners.delete(update); syncViews(); };
          }, [sessionId,token]);
          return enabled && options.monitor && Guard && typeof useProjection === 'function'
            ? h(Guard,{key:sessionId},h(MonitorHint,{token,useProjection})) : null;
        }
        function setOption(key,value) {
          if (!Object.hasOwn(options,key) || !validOption(key,value)) return;
          options[key] = value; remember(key,value);
          if (['expandedSounds','adaptive','systemSounds'].includes(key)) syncLive();
          if(key==='renderer'){fallback=false;background.stop();}
          if (key === 'monitor') viewListeners.forEach(update => update());
          if (enabled && ['mode','limit'].includes(key)) {
            if (options.mode === 'focused') stopAllSessions();
            queueRefresh();
          }
          aggregateBackground(); notify();
        }
        function Config(props) {
          const [, refresh] = React.useState(0);
          React.useEffect(() => {
            const update = () => refresh((n) => n + 1);
            listeners.add(update);
            const stopLocale = ctx.locale.subscribe(update);
            return () => { listeners.delete(update); stopLocale(); if (!listeners.size) { clearTimeout(uiTimer); uiTimer = null; } };
          }, []);
          const locale = useSystemLanguage ? ctx.locale.getLocale?.().active || 'en' : 'zh-TW';
          const lang = /^zh-(tw|hk|hant)/i.test(locale) ? 'zh-TW' : /^zh/i.test(locale) ? 'zh-CN' : 'en';
          const t = key => dictionaries[lang][key];
          if (restoring) return h('span', { role: 'status' }, '正在還原音效設定…');
          if (props.view === 'summary') {
            return h('span', { style: { fontSize: '0.9em' } }, selected ? t(enabled ? status : status === 'disabled' ? 'disabled' : status) : t('noFile'));
          }
          async function previewCue(cue,gain=1,id) {
            if (muted || disposed || loading) return;
            const synth = cue==='synth' ? synthetic(id) : null;
            if (!synth && !CUES.includes(cue)) return;
            stopPreview(); const result = await player.playPreview(synth?.cue ?? cue,{gain,synth});
            if (!disposed) { feedback = result.status === 'played' ? '' : t(result.status === 'playback-error' ? 'blocked' : 'unsupported'); notify(); }
          }
          const routing = {rules:eventRules.snapshot(),supported:wired,preview:previewCue,canPreview:selected&&!loading&&!muted,classic:options.classic,expanded:options.expandedSounds,toggle:()=>setOption('expandedSounds',!options.expandedSounds),
            change(id,rule) {
              if (!eventRules.set(id,rule)) return;
              remember('eventRules',eventRules.snapshot(),true); syncLive(); if(id.startsWith('bgm.'))aggregateBackground(); notify();
            }};
          return renderSettings({h,t,lang,routing,liveStatus,status,pulseView,fallback,diagnostics:diagnostics(lang),enabled,loading,selected,muted,feedback,saveNotice,
            builtIn,starterLoaded,customPack,restoreEnabled,nextBuiltIn:!!localDefaults.builtIn,useSystemLanguage,buses,player,
            profileNames,phase,personal,...options,monitorAvailable,scopeReady:!!focused,overflow,retryCount:retries.size,
            connected:[...sessions.values()].filter(s=>s.ready).length, targetCount:chosen.size,
            enable:()=>enable(),disable,choose,testOutput,setOption,
            toggleLanguage(){ useSystemLanguage = !useSystemLanguage; remember('systemLanguage',useSystemLanguage); notify(); },
            toggleMute(){ muted = !muted; remember('muted', muted); syncLive();syncPulse(); stopPreview(); feedback = ''; if (muted) { background.stop(); player.stop(); phase = null; } else refreshBackground(); notify(); },
            cancelRestore(){ restoreEnabled = false; remember('enabled',false); notify(); },
            setVolume(bus,value){ player.setBus(bus,value); remember(bus,player.getBus(bus),true); notify(); },
            setProfile(name){ player.setProfile(name); remember('profile',name); notify(); },
            preview:previewCue,
            retry(){ for (const row of retries.values()) clearTimeout(row.timer); retries.clear(); faulted.clear(); queueRefresh(); }
          });
        }

        ctx.effect(() => {
          for (const bus of BUS_NAMES) player.setBus(bus, 1);
          const disposeLocales = Object.entries(dictionaries).map(([locale, dict]) => ctx.locale.register(namespace, locale, dict));
          stopUi=installUiEvents({ctx,React,emit:systemEvent,active:()=>enabled&&!muted&&uiEnabled,networkActive:()=>enabled&&!muted});
          const stopReset = ctx.on('connection/reset', () => {
            if (disposed || (!enabled && status !== 'reconnect')) return;
            if (enabled) fail('reconnect');
            enable(true);
          });
          // Forwarded Host events reach the Client only through $on; ctx.on
          // validates against the Client catalog and rejects these names.
          const offRoster = [];
          offRoster.push(ctx.on('theme/change',()=>notifyEvent(['theme_change'])));
          offRoster.push(ctx.on('locale/change',()=>notifyEvent(['locale_change'])));
          if (typeof ctx.remote?.$on === 'function') {
            offRoster.push(ctx.remote.$on('api-session/added', () => { notifyEvent(['session_add']); queueRefresh(); }));
            offRoster.push(ctx.remote.$on('api-session/removed', (sessionId) => {
              if (sessions.has(sessionId)) notifyEvent(['session_remove']);
              if (sessions.has(sessionId)) { stopSession(sessionId); aggregateBackground(); notify(); }
              queueRefresh();
            }));
            offRoster.push(ctx.remote.$on('api-session/status', (sessionId, running) => {
              const entry = sessions.get(sessionId);
              if (entry) {sc.sync(sessionId,!!running);notifyEvent(['session_status']);}
              if (entry) { entry.running = !!running; if(!entry.running)entry.responding=false; chosen.set(sessionId,entry.running); aggregateBackground(); notifyActivity(); }
              else if (enabled && running && !faulted.has(sessionId)) queueRefresh();
            }));
          }
          const header = 'conversation.session.header.actions';
          const disposeHeader = ctx.slots.inject(header, () => ctx.slots.register({name:header,id:'harnessfx-session-scope'},Conversation));
          const disposeSlot = ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
            name: 'plugins.bundle.config', key: 'dsh-harnessfx-player',
          }, Config));
          if (config?.playback || ctx.remote?.settings) void restore();
          return () => {
            disposed = true;
            if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; void flushPrefs(); }
            stopPreview();
            enabled = false;
            stopUi();
            stopReset();
            offRoster.forEach((off) => off());
            disposeSlot();
            disposeHeader(); views.clear(); viewListeners.clear();
            disposeLocales.forEach((dispose) => dispose());
            stopAllSessions();
            rosterTicket?.abort();
            player.dispose();
            music.dispose();
            background.dispose();
            reminder?.dispose();
            listeners.clear();
          };
        });
      },
    };
  },
});
