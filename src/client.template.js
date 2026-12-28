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
        waiting: 'Monitoring recent sessions; disconnects may lose events.', connecting: 'Connecting to live events…', disabled: 'Sound monitoring is disabled.',
        loading: 'Loading soundpack…', loaded: 'Soundpack loaded. Enable to listen.', invalid: 'Invalid soundpack; previous pack retained.',
        unsupported: 'This cue needs an unavailable starter sound, or has no sound.',
        reconnect: 'Sound disabled after disconnect or stream failure. Enable again to listen.',
        partial: 'Some sessions are not fully monitored (fixed limit or stream fault).',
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
        waiting: '正在监听最近的会话；断线期间可能遗漏事件。', connecting: '正在连接实时事件…', disabled: '音效监听已停用。',
        loading: '正在加载音效包…', loaded: '音效包已加载，请启用。', invalid: '音效包无效；保留之前的音效包。',
        unsupported: '该事件需要不可用的内置音效，或没有音效。',
        reconnect: '连接重置或事件流失败后音效已停用，请重新启用。',
        partial: '部分会话未完整监听（数量上限或事件流故障）。',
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
        waiting: '正在監聽最近的會話；斷線期間可能遺漏事件。', connecting: '正在連接即時事件…', disabled: '音效監聽已停用。',
        loading: '正在載入音效包…', loaded: '音效包已載入，請啟用。', invalid: '音效包無效；保留之前的音效包。',
        unsupported: '此事件需要不可用的內建音效，或沒有音效。',
        reconnect: '連線重置或事件流失敗後音效已停用，請重新啟用。',
        partial: '部分會話未完整監聽（數量上限或事件流故障）。',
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
        const player = createPackPlayer({ onError: () => fail('blocked') });
        const background = createBackgroundController({ fadeInMs: 350, fadeOutMs: 450, start: player.startLoop });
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
        let partial = false;
        let refreshBackground = () => {};
        const sessions = new Map(); // sessionId -> { state, controller, running }
        const faulted = new Set(); // sessions dropped for runaway pending events
        let rosterTicket = null;
        let rosterInfo = '';
        let refreshQueued = false;
        const listeners = new Set();
        const notify = () => listeners.forEach((fn) => fn());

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
        function diagnostics() {
          const ready = [...sessions.values()].filter(entry => entry.ready).length;
          return `已連線 ${ready}/${sessions.size} 個會話 · 收到事件 ${received} · 已播放提示音 ${played}` + (enabled && rosterInfo ? ` · ${rosterInfo}` : '');
        }
        async function preferencesView() {
          const result = unwrap(await ctx.remote.settings.describe());
          const view = result.namespaces.find(v => v.ns === entryId || v.ns === `include:${entryId}`);
          if (!view || !result.writable) throw Error('Settings unavailable');
          return view;
        }
        const version = key => localDefaults.keys[key] ?? '';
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
            for (const key of [...BUS_NAMES, 'enabled', 'muted', 'profile', 'systemLanguage']) {
              const item = saved?.[key];
              if (item?.version !== version(key)) continue;
              const value = item.value;
              if (BUS_NAMES.includes(key) ? Number.isFinite(value) && value >= 0 && value <= 1
                : key === 'profile' ? isProfile(value) : typeof value === 'boolean') {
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
          useSystemLanguage = prefs.systemLanguage === true;
          restoreEnabled = prefs.enabled === true;
          restoring = false;
          if (localDefaults.assets) {
            try {
              const personal = localDefaults.thinking && ctx.remote?.$host?.isLoopback === true;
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
          reminder?.clearScope(id);
        }
        function stopAllSessions() {
          for (const id of [...sessions.keys()]) stopSession(id);
        }
        function aggregateBackground() {
          if (muted) return background.setPhase(null);
          const rank = { waiting: 3, executing: 2, thinking: 1 };
          let phase = null;
          for (const entry of sessions.values()) {
            const snap = entry.state.snapshot();
            // Degraded sessions joined mid-turn: fall back to the coarse
            // running flag instead of an unproven projection phase.
            const p = snap.degraded ? (entry.running ? 'executing' : null) : snap.phase;
            if (p && (rank[phase] ?? 0) < rank[p]) phase = p;
          }
          background.setPhase(phase);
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

        function startStream(id) {
          const controller = new AbortController();
          const state = createSessionState();
          sessions.set(id, { state, controller, running: false });
          (async () => {
            try {
              const stream = ctx.remote.session.observeEvent({ address: { kind: 'session', sessionId: id } }, controller.signal);
              for await (const frame of stream) {
                if (controller.signal.aborted || !enabled || disposed) break;
                if (frame.type === 'ready') {
                  sessions.get(id).ready = true;
                  if (!partial) status = 'waiting';
                  notify(); continue;
                }
                if (frame.type !== 'event' || !frame.event) continue;
                received++;
                if (listeners.size) notify();
                const outcome = state.accept(frame.event);
                if (outcome.fault) {
                  // Runaway pending events in one session must not silence
                  // the others: drop it, keep the rest, say so honestly.
                  stopSession(id);
                  faulted.add(id); partial = true; status = 'partial';
                  aggregateBackground(); notify();
                  break;
                }
                if (!outcome.accepted) continue;
                const action = outcome.approval;
                if (action?.action === 'asked') reminder?.asked(action.id, id);
                if (action?.action === 'decided') reminder?.decided(action.id, id);
                if (action?.action === 'clear') reminder?.clearScope(id);
                aggregateBackground();
                if (outcome.cue && !muted) {
                  player.play(outcome.cue).then((result) => {
                    if (result.status === 'played' && !controller.signal.aborted) { played++; notify(); }
                    if (result.status === 'playback-error' && !controller.signal.aborted && !disposed && enabled) fail('blocked');
                  });
                }
              }
              if (!controller.signal.aborted && sessions.has(id) && enabled && !disposed) {
                sessions.delete(id);
                reminder?.clearScope(id);
                partial = true; status = 'partial';
                aggregateBackground(); notify();
              }
            } catch (_) {
              if (!controller.signal.aborted && sessions.has(id) && enabled && !disposed) {
                sessions.delete(id);
                reminder?.clearScope(id);
                partial = true; status = 'partial';
                aggregateBackground(); notify();
              }
            }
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
          const eligible = items.filter((s) => s && typeof s.sessionId === 'string' && s.origin !== 'subagent' && (!s.blank || s.running))
            .sort((a,b) => Number(!!b.running) - Number(!!a.running) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
          rosterInfo = `清單 ${items.length} · 符合 ${eligible.length}`;
          const truncated = eligible.length > MAX_SESSIONS;
          const chosen = new Set(eligible.slice(0, MAX_SESSIONS).map((s) => s.sessionId));
          for (const id of [...sessions.keys()]) if (!chosen.has(id)) stopSession(id);
          for (const id of chosen) if (!sessions.has(id) && !faulted.has(id)) startStream(id);
          partial = truncated || faulted.size > 0;
          if (!eligible.length) status = 'emptyRoster';
          else if (partial || !sessions.size) status = 'partial';
          else status = [...sessions.values()].some(s => s.ready) ? 'waiting' : 'connecting';
          aggregateBackground(); notify();
        }
        function queueRefresh() {
          if (refreshQueued || disposed) return;
          refreshQueued = true;
          queueMicrotask(() => { refreshQueued = false; refreshRoster(); });
        }

        async function choose(file, starterArchive = false) {
          if (!file || disposed) return;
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
            if (starterArchive) builtIn = false;
            loaded(result, starterArchive);
          } catch (_) {
            if (disposed || request !== loadEpoch) return;
            loading = false;
            status = starterArchive ? 'starterInvalid' : 'invalid';
          }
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
              onReminder: () => {
                if (enabled && !muted) player.play('approval').then((result) => {
                  if (result.status === 'playback-error' && !disposed && enabled) fail('blocked');
                });
              },
            });
            status = starterArchive ? 'starterLoaded' : 'loaded';
        }
        function enable(automatic = false) {
          if (!selected || disposed || loading || enabled) return;
          enabled = true;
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

        function Config(props) {
          const [, refresh] = React.useState(0);
          React.useEffect(() => {
            const update = () => refresh((n) => n + 1);
            listeners.add(update);
            const stopLocale = ctx.locale.subscribe(update);
            return () => { listeners.delete(update); stopLocale(); };
          }, []);
          const translate = useSystemLanguage ? ctx.locale.bind(namespace) : key => dictionaries['zh-TW'][key];
          const t = key => key === 'emptyRoster' ? '目前沒有可監聽的會話，等待會話開始。' : translate(key);
          if (restoring) return h('span', { role: 'status' }, '正在還原音效設定…');
          const controlStyle = { font: 'inherit', color: 'inherit', background: 'transparent', border: '1px solid currentColor', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' };
          const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 };
          function picker(accept, starterArchive, label) {
            let input;
            return h('span', null,
              h('button', { type: 'button', style: controlStyle, onClick: () => input?.click() }, label),
              h('input', { ref: node => { input = node; }, hidden: true, type: 'file', accept, 'aria-label': label,
                onChange: (event) => { choose(event.target.files?.[0], starterArchive); event.target.value = ''; } }));
          }
          if (props.view === 'summary') {
            return h('span', { style: { fontSize: '0.9em' } }, selected ? t(enabled ? status : status === 'disabled' ? 'disabled' : status) : t('noFile'));
          }
          return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }, title: t('scope') },
            h('div', { style: row },
              h('button', { type: 'button', style: { ...controlStyle, fontWeight: 600 }, onClick: testOutput }, '測試聲音'),
              h('span', null, '免載入音效包'),
              h('button', { type: 'button', style: controlStyle, onClick: () => { useSystemLanguage = !useSystemLanguage; remember('systemLanguage', useSystemLanguage); notify(); } }, useSystemLanguage ? '繁體中文' : '跟隨系統語言')),
            h('span', { 'aria-live': 'polite' }, feedback),
            h('div', { style: row }, picker('.tgz,.tar.gz,application/gzip', true, t('chooseStarter')), picker('.json,application/json', false, t('choose'))),
            h('div', { style: row },
              h('button', { type: 'button', style: !selected || loading ? { ...controlStyle, opacity: .55, cursor: 'not-allowed' } : controlStyle, disabled: !selected || loading, onClick: enabled ? disable : () => enable(), title: t(status) }, status === 'blocked' ? '重新啟用音效' : t(enabled ? 'disable' : 'enable')),
              h('button', { type: 'button', style: controlStyle, 'aria-pressed': muted,
                onClick: () => { muted = !muted; remember('muted', muted); stopPreview(); feedback = ''; if (muted) { background.stop(); player.stop(); } else refreshBackground(); notify(); } }, t(muted ? 'unmute' : 'mute')),
              h('span', { style: { fontSize: '0.75em' } }, builtIn && starterLoaded ? '內建音效：已載入' : t(starterLoaded ? 'starterPresent' : 'starterAbsent'))),
            h('div', { role: 'status', style: { maxWidth: 480 } }, t(status), partial && enabled && status !== 'partial' ? ` ${t('partial')}` : ''),
            h('small', null, diagnostics()),
            h('small', null, localDefaults.builtIn ? '下次啟動：內建音效包' : '下次啟動：原始音效包', ' · ', restoreEnabled ? '自動啟用' : '手動啟用', saveNotice ? ` · ${saveNotice}` : ''),
            !enabled && restoreEnabled && localDefaults.assets ? h('button', { type: 'button', style: controlStyle, onClick: () => { restoreEnabled = false; remember('enabled', false); notify(); } }, '取消下次自動啟用') : null,
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('span', { style: { fontSize: '0.8em' } }, t('profile')),
              ...profileNames().map((name) =>
                h('button', { key: name, type: 'button', style: controlStyle, 'aria-pressed': player.getProfile() === name,
                  onClick: () => { player.setProfile(name); remember('profile', name); notify(); } }, t(`profile${name[0].toUpperCase()}${name.slice(1)}`)))),
            h('div', { style: { display: 'grid', gridTemplateColumns: 'auto 1fr auto', columnGap: 8, rowGap: 2, alignItems: 'center' } },
              buses.flatMap(([bus, label]) => [
                h('span', { style: { fontSize: '0.8em' } }, t(label)),
                h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: player.getBus(bus), 'aria-label': t(label),
                  style: { width: 160 }, onChange: (event) => { player.setBus(bus, Number(event.target.value)); remember(bus, player.getBus(bus), true); notify(); } }),
                h('span', { style: { fontSize: '0.75em', minWidth: 32, textAlign: 'right' } }, `${Math.round(player.getBus(bus) * 100)}%`),
              ])));
        }

        ctx.effect(() => {
          for (const bus of BUS_NAMES) player.setBus(bus, 1);
          const disposeLocales = Object.entries(dictionaries).map(([locale, dict]) => ctx.locale.register(namespace, locale, dict));
          const stopReset = ctx.on('connection/reset', () => {
            if (disposed || (!enabled && status !== 'reconnect')) return;
            if (enabled) fail('reconnect');
            enable(true);
          });
          // Forwarded Host events reach the Client only through $on; ctx.on
          // validates against the Client catalog and rejects these names.
          const offRoster = [];
          if (typeof ctx.remote?.$on === 'function') {
            offRoster.push(ctx.remote.$on('api-session/added', () => queueRefresh()));
            offRoster.push(ctx.remote.$on('api-session/removed', (sessionId) => {
              if (sessions.has(sessionId)) { stopSession(sessionId); aggregateBackground(); notify(); }
              queueRefresh();
            }));
            offRoster.push(ctx.remote.$on('api-session/status', (sessionId, running) => {
              const entry = sessions.get(sessionId);
              if (entry) { entry.running = !!running; aggregateBackground(); }
              else if (enabled && running && !faulted.has(sessionId)) queueRefresh();
            }));
          }
          const disposeSlot = ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
            name: 'plugins.bundle.config', key: 'dsh-harnessfx-player',
          }, Config));
          if (config?.playback || ctx.remote?.settings) void restore();
          return () => {
            disposed = true;
            if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; void flushPrefs(); }
            stopPreview();
            enabled = false;
            stopReset();
            offRoster.forEach((off) => off());
            disposeSlot();
            disposeLocales.forEach((dispose) => dispose());
            stopAllSessions();
            rosterTicket?.abort();
            player.dispose();
            background.dispose();
            reminder?.dispose();
            listeners.clear();
          };
        });
      },
    };
  },
});
