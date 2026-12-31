/**
 * Settings page view for the HarnessFX sound player.
 *
 * renderSettings(v) replaces the rendering half of the deployed client's
 * Config component (everything from `const controlStyle` to the final
 * return). It receives a plain snapshot object and returns one React
 * element; it holds no state, keeps no references and imports nothing.
 *
 * The caller supplies:
 * - h: React.createElement; t(key): translation for the shared dictionary
 *   keys (choose, enable, mute, bus*, profile*, status keys, ...);
 * - lang: 'en' | 'zh-CN' | 'zh-TW', used only for view-only wording;
 * - state flags (enabled, muted, selected, loading, phase, scopeReady, ...)
 *   and callbacks (enable, disable, toggleMute, choose, testOutput,
 *   toggleLanguage, cancelRestore, setVolume, setProfile, setOption,
 *   preview, retry) that mutate the controller and notify.
 *
 * Test-visible contract that must not drift:
 * - enable/disable button text t('enable')/t('disable'), disabled when
 *   !selected || loading, '重新啟用音效' when status === 'blocked';
 * - mute button text t('mute')/t('unmute') with aria-pressed;
 * - '測試聲音' button never disabled;
 * - profile buttons t(`profile${Cap}`) with aria-pressed;
 * - bus sliders type=range with aria-label t(busLabel);
 * - two hidden file inputs (accept containing 'tgz' and 'json');
 * - exactly one span[aria-live] for feedback, one [role=status] for status;
 * - the first <small> in the tree carries the diagnostics string.
 */

const palette = (selected) => ({
  font: 'inherit',
  color: 'inherit',
  background: selected ? 'color-mix(in srgb, currentColor 16%, transparent)' : 'transparent',
  border: 'none',
  borderRadius: 6,
  padding: '4px 10px',
  cursor: 'pointer',
});

// View-only wording, kept out of the shared dictionaries on purpose: the
// controller owns t(); this file only formats its own chrome.
const chrome = {
  en: {
    noPack: 'Works without a soundpack', test: 'Test sound',
    followSystem: 'Follow system language', systemOn: '繁體中文',
    monitor: 'Monitoring', settings: 'Sound pack & volume', diag: 'Diagnostics',
    mode: 'Follow', modeActive: 'Active first', modeFocused: 'Focused only', modeAll: 'All sessions',
    modeHint: {
      active: 'Active sessions first; the focused session keeps its background.',
      focused: 'Follow the focused session only.',
      all: 'Mix every monitored session.',
    },
    limit: 'Session limit', otherCues: 'Ordinary sounds from other sessions', bridge: 'Agent monitor bridge',
    focusReady: 'Focus available', focusNone: 'No focusable session right now',
    retry: 'Retry', retries: 'Retries', overflow: 'More eligible sessions than the limit; extras are skipped.',
    play: 'Play', phases: { waiting: 'Waiting', executing: 'Executing', thinking: 'Thinking', responding:'Responding' },
    nextBuiltIn: 'Next start: built-in sounds', nextOriginal: 'Next start: original archive',
    autoEnable: 'Auto-enable', manualEnable: 'Manual enable', cancelAuto: 'Cancel auto-enable on next start',
    builtinLoaded: 'Built-in sounds: loaded',
  },
  'zh-CN': {
    noPack: '免载入音效包', test: '测试声音',
    followSystem: '跟随系统语言', systemOn: '繁體中文',
    monitor: '监听', settings: '音效包与音量', diag: '诊断',
    mode: '跟随范围', modeActive: '活跃优先', modeFocused: '只跟焦点', modeAll: '全部混合',
    modeHint: {
      active: '活跃会话优先，焦点会话保留背景音。',
      focused: '只跟随当前焦点会话。',
      all: '混合所有受监听的会话。',
    },
    limit: '会话上限', otherCues: '其他会话一般音效', bridge: '代理监视桥接',
    focusReady: '焦点可用', focusNone: '当前没有可聚焦的会话',
    retry: '重试', retries: '重试次数', overflow: '符合条件的会话超过上限，其余跳过。',
    play: '试听', phases: { waiting: '等待中', executing: '执行中', thinking: '思考中', responding:'回复中' },
    nextBuiltIn: '下次启动：内置音效包', nextOriginal: '下次启动：原始音效包',
    autoEnable: '自动启用', manualEnable: '手动启用', cancelAuto: '取消下次自动启用',
    builtinLoaded: '内置音效：已载入',
  },
  'zh-TW': {
    noPack: '免載入音效包', test: '測試聲音',
    followSystem: '跟隨系統語言', systemOn: '繁體中文',
    monitor: '監聽', settings: '音效包與音量', diag: '診斷',
    mode: '跟隨範圍', modeActive: '活躍優先', modeFocused: '只跟焦點', modeAll: '全部混合',
    modeHint: {
      active: '活躍會話優先，焦點會話保留背景音。',
      focused: '只跟隨目前焦點會話。',
      all: '混合所有受監聽的會話。',
    },
    limit: '會話上限', otherCues: '其他會話一般音效', bridge: '代理監視橋接',
    focusReady: '焦點可用', focusNone: '目前沒有可聚焦的會話',
    retry: '重試', retries: '重試次數', overflow: '符合條件的會話超過上限，其餘跳過。',
    play: '試聽', phases: { waiting: '等待中', executing: '執行中', thinking: '思考中', responding:'回覆中' },
    nextBuiltIn: '下次啟動：內建音效包', nextOriginal: '下次啟動：原始音效包',
    autoEnable: '自動啟用', manualEnable: '手動啟用', cancelAuto: '取消下次自動啟用',
    builtinLoaded: '內建音效：已載入',
  },
};

// Audition the actual pack and each category's own mixer gain.
const busPreviewCue = { master: 'complete', bgm: 'bgm.thinking', ambience: 'ambient', sfx: 'read', alert: 'approval' };

function section(label, key, h, content) {
  return h('details', { key, open: key === 'settings' ? true : undefined, style: { width: '100%', borderTop: '1px solid color-mix(in srgb, currentColor 14%, transparent)', paddingTop: 9 } },
    h('summary', { style: { cursor: 'pointer', userSelect: 'none', padding: '2px 0', fontWeight: 600, opacity: .85 } }, label),
    h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, padding: '6px 0 2px' } }, content));
}

function optionButton(h, { label, selected, disabled, hint, onPress, testId }) {
  return h('button', {
    key: testId, type: 'button', title: hint, 'aria-pressed': !!selected,
    disabled: !!disabled,
    style: { ...palette(selected), fontWeight: selected ? 600 : 'inherit', opacity: disabled ? .45 : 1, cursor: disabled ? 'not-allowed' : 'pointer' },
    onClick: disabled ? undefined : onPress,
  }, label);
}

function picker(h, accept, label, onPick) {
  let input;
  return h('span', { key: accept },
    h('button', { type: 'button', style: palette(false), onClick: () => input?.click() }, label),
    h('input', { ref: (node) => { input = node; }, hidden: true, type: 'file', accept, 'aria-label': label,
      onChange: (event) => { onPick(event.target.files?.[0]); event.target.value = ''; } }));
}

export function renderSettings(v) {
  const {
    h, t, lang, status, diagnostics, enabled, loading, selected, muted, feedback, saveNotice,
    builtIn, starterLoaded, customPack, restoreEnabled, nextBuiltIn, useSystemLanguage,
    buses, player, profileNames, phase, limit, mode, otherCues, monitor, monitorAvailable,
    scopeReady, overflow, retryCount,
    enable, disable, toggleMute, choose, testOutput, toggleLanguage, cancelRestore,
    setVolume, setProfile, setOption, preview, retry,
  } = v;
  const c = chrome[lang] ?? chrome['zh-TW'];
  const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 };
  const modes = [
    ['active', c.modeActive], ['focused', c.modeFocused], ['all', c.modeAll],
  ];
  const limits = [1, 4, 8];
  const [adaptive,classic,system,original,pure,hybrid,estimate,report,standby,fallback]=lang==='en'
    ? ['Adaptive tempo','Classic cue palette','Interface & global sounds','Original','Spectral','Hybrid','estimated','request average','Waiting for activity','Using original audio']
    :lang==='zh-CN'?['跟随输出速度','经典音色映射','界面与全局音效','原音','频谱再合成','混合','估算','请求均值','等待活动','已退回原音']
    :['跟隨輸出速度','經典音色映射','介面與全域音效','原音','頻譜再合成','混合','估算','請求均值','等待活動','已退回原音'];
  const state=v.pulseView;

  return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 10, width: '100%', maxWidth:540, lineHeight:1.5 } },
    h('div', { style: { ...row, width:'100%', padding:'10px 12px', boxSizing:'border-box', borderRadius:10, background:'color-mix(in srgb, currentColor 6%, transparent)' } },
      h('span',{style:{width:8,height:8,borderRadius:'50%',background:enabled?'AccentColor':'currentColor',opacity:enabled?1:.5}}),
      h('div', { role: 'status', style: { flex:1 } }, t(status)),
      enabled && v.targetCount > 0 ? h('span',{style:{fontVariantNumeric:'tabular-nums'}},`${v.connected}/${v.targetCount}`) : null,
      phase && !muted ? h('strong', null, c.phases[phase]) : null),
    h('span', { 'aria-live': 'polite', style:feedback?{}:{display:'none'} }, feedback),
    h('div', { style: row },
      h('button', {
        type: 'button', title: t(status), disabled: !selected || loading,
        style: { ...palette(false), fontWeight: 600, opacity: !selected || loading ? .45 : 1, cursor: !selected || loading ? 'not-allowed' : 'pointer' },
        onClick: enabled ? disable : enable,
      }, status === 'blocked' ? '重新啟用音效' : t(enabled ? 'disable' : 'enable')),
      h('button', { type: 'button', style: palette(muted), 'aria-pressed': muted, onClick: toggleMute }, t(muted ? 'unmute' : 'mute')),
      h('button', { type: 'button', style: palette(false), onClick: testOutput, title:c.noPack }, c.test)),

    section('Pulse · '+(lang==='en'?'Adaptive music':lang==='zh-CN'?'适应性音乐':'適應性音樂')+' · '+(state?`${state.rate.toFixed(3)}×`:standby),'pulse',h,[
      h('small',{key:'help'},lang==='en'?'Tempo and rendering affect live background loops only. Previews use source audio. Classic maps events to the current pack. Explicit rules override automatic choices.':lang==='zh-CN'?'变速与再合成仅影响工作背景音乐，试听播放原素材。经典映射使用当前音效包，自定义规则优先。':'變速與再合成只影響工作背景音樂，試聽播放原素材。經典映射使用目前音效包，自訂規則優先。'),
      h('div',{key:'music',style:row},['original','pure','hybrid'].map((mode,i)=>h('button',{key:mode,type:'button',style:palette(v.renderer===mode),'aria-pressed':v.renderer===mode,onClick:()=>setOption('renderer',mode)},[original,pure,hybrid][i]))),
      h('div',{key:'controls',style:row},[['adaptive',adaptive],['classic',classic],['systemSounds',system]].map(([key,label])=>h('button',{type:'button',key,style:palette(v[key]),'aria-pressed':!!v[key],onClick:()=>setOption(key,!v[key])},`${label} · ${v[key]?'ON':'OFF'}`))),
      h('small',{key:'pulseStatus',style:{fontVariantNumeric:'tabular-nums'}},state?.tps?`${state.tps.toFixed(1)} TPS (${state.estimated?estimate:report})`:'TPS —',state?` · Energy ${Math.round(state.energy*100)}%`:'',v.fallback?` · ${fallback}`:''),
    ]),
    section(c.monitor, 'monitor', h, [
      h('small',{key:'live'},'Host · ',(lang==='en' ? {idle:'On demand',connecting:'Connecting',ready:'Live',offline:'Unavailable · using session events'} : lang==='zh-CN' ? {idle:'按需连接',connecting:'连接中',ready:'实时监听中',offline:'未连接 · 使用会话事件'} : {idle:'按需連線',connecting:'連線中',ready:'即時監聽中',offline:'未連線 · 使用會話事件'})[v.liveStatus]),
      phase ? h('span', { key: 'phase', style: { opacity: .85 } }, c.phases[phase] ?? phase) : null,
      h('div', { key: 'mode', style: row },
        h('span', { style: { opacity: .75 } }, c.mode),
        modes.map(([value, label]) => optionButton(h, {
          key: value, testId: value, label, selected: mode === value,
          disabled: false,
          hint: c.modeHint[value], onPress: () => setOption('mode', value),
        }))),
      !scopeReady ? h('span', { key: 'focus', style: { opacity: .7 } }, c.focusNone) : h('span', { key: 'focus', style: { opacity: .7 } }, c.focusReady),
      h('div', { key: 'limit', style: row },
        h('span', { style: { opacity: .75 } }, c.limit),
        limits.map((value) => optionButton(h, {
          key: value, testId: `limit${value}`, label: String(value), selected: limit === value,
          onPress: () => setOption('limit', value),
        }))),
      mode === 'active' ? optionButton(h, { testId: 'otherCues', label: c.otherCues, selected: otherCues, onPress: () => setOption('otherCues', !otherCues) }) : null,
      optionButton(h, { testId: 'bridge', label: `AgentMonitor · ${monitor ? monitorAvailable ? 'ON' : lang==='en'?'Fallback':lang==='zh-CN'?'使用原生监听':'使用原生監聽' : 'OFF'}`, selected: monitor, onPress: () => setOption('monitor', !monitor) }),
      overflow ? h('span', { key: 'overflow', style: { opacity: .8 } }, `${c.overflow} (${overflow})`) : null,
    ]),

    section(c.settings, 'settings', h, [
      h('div', { key: 'profile', style: row },
        h('span', { style: { opacity: .75 } }, t('profile')),
        ...profileNames().map((name) => optionButton(h, {
          key: name, testId: name, label: t(`profile${name[0].toUpperCase()}${name.slice(1)}`),
          selected: player.getProfile() === name, onPress: () => setProfile(name),
        }))),
      ...buses.map(([bus, label]) => h('div', { key: bus, style: { display: 'grid', gridTemplateColumns: '5em minmax(0, 1fr) 3.5em auto', columnGap: 8, rowGap: 2, alignItems: 'center', width: '100%', maxWidth: 520 } },
        h('span', { style: { opacity: .75 } }, t(label)),
        h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: player.getBus(bus), 'aria-label': t(label),
          style: { width: '100%',minWidth:0,margin:0,accentColor:'auto' }, onChange: (event) => setVolume(bus, Number(event.target.value)) }),
        h('span', { style: { opacity: .75, minWidth: 36, textAlign: 'right' } }, `${Math.round(player.getBus(bus) * 100)}%`),
        h('button', { type: 'button', style: palette(false), disabled:muted||loading||!selected, 'aria-label':`${c.play} ${t(label)}`, onClick: () => preview(busPreviewCue[bus]) }, c.play))),
      h('strong',{key:'source'},customPack ? 'HFX JSON' : builtIn && starterLoaded ? c.builtinLoaded : t(starterLoaded ? 'starterPresent' : 'starterAbsent'),v.personal ? ' · MP3' : ''),
      h('div', { key: 'packs', style: row },
        picker(h, '.tgz,.tar.gz,application/gzip', t('chooseStarter'), (file) => choose(file, true)),
        picker(h, '.json,application/json', t('choose'), (file) => choose(file, false))),
      !enabled && restoreEnabled ? h('button', { key: 'cancel', type: 'button', style: palette(false), onClick: cancelRestore }, c.cancelAuto) : null,
      h('span', { key: 'next',style:{opacity:.8,fontSize:'.9em'} },
        nextBuiltIn ? c.nextBuiltIn : c.nextOriginal, ' · ',
        restoreEnabled ? c.autoEnable : c.manualEnable,
        saveNotice ? ` · ${saveNotice}` : ''),
    ]),

    h(EventDirectory, {key:'event-directory',lang,routing:v.routing,saveNotice}),
    section(c.diag, 'diagnostics', h, [
      h('small', {key:'counts'}, diagnostics),
      h('button', { key:'locale',type: 'button', style: palette(false), onClick: toggleLanguage }, useSystemLanguage ? c.systemOn : c.followSystem),
      retryCount > 0 ? h('span', { key: 'retries', style: { opacity: .75 } }, `${c.retries}: ${retryCount}`) : null,
      !enabled ? null : h('button', { key: 'retry', type: 'button', style: palette(false), onClick: retry }, c.retry),
    ]));
}
