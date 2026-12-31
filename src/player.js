import { validatePack, createSelector } from './pack.js';
import { importStarter } from './starter.js';
import { composeStarterPack } from './starter-rules.js';
import { createMixer } from './mixer.js';
import { DEFAULT_PROFILE, isProfile, scaleGain, scaleCooldown } from './profiles.js';

// Bounds the JSON itself as well as the decoded assets bounded by validatePack.
export const MAX_PACK_BYTES = 70 * 1024 * 1024;
const ALERT_CUES = new Set(['approval', 'grant', 'complete', 'error', 'cancel', 'offline']);

/** Local, opt-in HFX player. Dependencies are injectable for silent tests.
 * Loading never creates audio, decodes assets, or fetches remote resources.
 */
export function createPackPlayer({ rng = Math.random, now = Date.now, onError = () => {}, parseStarter = importStarter,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id),
  decode = data => Uint8Array.from(atob(data), c => c.charCodeAt(0)),
  makeBlob = (bytes, mime) => new Blob([bytes], { type: mime }),
  createUrl = blob => URL.createObjectURL(blob), revokeUrl = url => URL.revokeObjectURL(url),
  makeAudio = url => new Audio(url), makeMusic } = {}) {
  let pack = null, userPack = null, starter = null, selector = null, generation = 0, loadSerial = 0, disposed = false;
  let profileName = DEFAULT_PROFILE;
  // Mixer replaces the single master volume. The old setVolume(v) call keeps
  // working: it drives the master bus only.
  const mixer = createMixer({ now, setTimer, clearTimer });
  const applyGain = (entry) => { entry.setVolume(mixer.gainFor(entry.cue)); };
  mixer.onBusChange(() => { for (const entry of active) applyGain(entry); });
  const active = new Set(), pending = new Set(), cancellations = new Set(), last = new Map();
  const slotWaiters = new Set();
  let slotCheckQueued = false;
  function notifySlots() {
    if (slotCheckQueued) return;
    slotCheckQueued = true;
    queueMicrotask(() => {
      slotCheckQueued = false;
      if (disposed || active.size >= 5) return;
      for (const waiter of [...slotWaiters]) waiter.wake();
    });
  }
  function waitForSlot(signal) {
    return new Promise(resolve => {
      const finish = value => { slotWaiters.delete(waiter); signal?.removeEventListener('abort', abort); resolve(value); };
      const wake = () => finish(true), abort = () => finish(false), waiter = { wake, abort };
      if (disposed || signal?.aborted) return finish(false);
      slotWaiters.add(waiter);
      signal?.addEventListener('abort', abort, { once: true });
      notifySlots();
    });
  }
  const clampVolume = volume => Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
  function setVolume(volume) {
    mixer.set('master', clampVolume(volume));
  }
  function setBus(bus, value) { mixer.set(bus, clampVolume(value)); }
  function getBus(bus) { return mixer.get(bus); }
  function setProfile(name) {
    if (!isProfile(name) || name === profileName) return;
    profileName = name;
    for (const entry of active) entry.reapplyGain?.();
  }
  function getProfile() { return profileName; }
  function stopAll() {
    for (const cancel of cancellations) cancel();
    for (const entry of [...active]) entry.stop();
    mixer.resetDuck();
    endPreview();
  }
  function clear() {
    loadSerial++; generation++; for (const waiter of [...slotWaiters]) waiter.abort(); stopAll(); pending.clear(); pack = null; userPack = null; starter = null; selector = null; last.clear();
  }
  function commit(nextUserPack, nextStarter) {
    const source = nextUserPack || validatePack({ format: 'harnessfx.soundpack', formatVersion: 1, basePack: 'harnessfx.starter@1', assets: {}, rules: {} });
    const merged = nextStarter ? composeStarterPack(source, nextStarter) : source;
    generation++; for (const waiter of [...slotWaiters]) waiter.abort(); stopAll(); pending.clear(); last.clear();
    userPack = nextUserPack; starter = nextStarter; pack = merged;
    selector = createSelector(pack, { rng });
    return { status: 'loaded', metadata: source.metadata, settings: source.settings, starterLoaded: !!starter, inheritedCues: [...pack.inheritedCues], unsupportedBuiltins: [...pack.unsupportedBuiltins] };
  }
  async function load(file) {
    if (disposed) throw new Error('Player disposed');
    // Preserve the current pack until the replacement has fully validated.
    const ticket = ++loadSerial;
    if (!file || typeof file.text !== 'function' || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_PACK_BYTES) throw new Error('Invalid or oversized local HFX file');
    const text = await file.text();
    if (disposed || ticket !== loadSerial) return { status: 'superseded' };
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_PACK_BYTES) throw new Error('Oversized HFX file');
    const validated = validatePack(JSON.parse(text));
    return commit(validated, starter);
  }
  // Deployment assets were extracted by importStarter at build time. The
  // normal merge still validates every asset, size and rule before use.
  function loadVerifiedStarter(assets) {
    if (disposed) throw new Error('Player disposed');
    loadSerial++;
    return commit(userPack, assets);
  }
  async function loadStarter(file) {
    if (disposed) throw new Error('Player disposed');
    const ticket = ++loadSerial;
    if (!file || typeof file.arrayBuffer !== 'function' || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 8 * 1024 * 1024) throw new Error('Invalid or oversized starter archive');
    const buffer = await file.arrayBuffer();
    if (disposed || ticket !== loadSerial) return { status: 'superseded' };
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== file.size || buffer.byteLength > 8 * 1024 * 1024) throw new Error('Invalid starter archive size');
    const assets = await parseStarter(new Uint8Array(buffer));
    if (disposed || ticket !== loadSerial) return { status: 'superseded' };
    return commit(userPack, assets);
  }
  async function playInternal(cue, { dynamic = true, signal, fadeInMs = 0, preview = false, gain: eventGain = 1, synth } = {}, loop = false) {
    if (disposed) return { status: 'disposed' };
    if (signal?.aborted) return { status: 'aborted' };
    if (!pack) return { status: 'no-pack' };
    const level = clampVolume(eventGain);
    if (!level) return { status: 'muted' }; // Silent events must not duck or evict another voice.
    const key = synth ? `synth:${synth.id}` : cue;
    const time = now(), rule = synth ? {cooldownMs:synth.cooldown} : Object.hasOwn(pack.rules, cue) ? pack.rules[cue] : null;
    if (!loop && !preview && (pending.has(key) || (rule && last.has(key) && time - last.get(key) < scaleCooldown(profileName, rule.cooldownMs)))) return { status: 'cooldown' };
    let victim;
    if (active.size >= 5) {
      if (preview) return { status: 'busy' };
      if (!ALERT_CUES.has(cue)) return { status: 'busy' };
      const candidates = [...active].filter(entry => !entry.alert);
      victim = candidates.find(entry => !entry.loop) || candidates[0];
      if (!victim) return { status: 'busy' };
    }
    const choice = synth ? {status:'selected',variant:{asset:key,gain:synth.gain,rate:[1,1]}} : selector.select(cue, { dynamic });
    if (choice.status !== 'selected') return { status: choice.status };
    const variant = choice.variant, asset = pack.assets[variant.asset];
    // Mutable so a profile switch can re-level a track that is already playing.
    const scaledGain = () => scaleGain(profileName, variant.gain) * level;
    let gain = scaledGain();
    const ticket = generation;
    if (!loop && !preview) pending.add(key);
    let url, audio, entry, mediaError = false, onAbort, cancel;
    try {
      const bytes = synth ? synth.bytes : decode(asset.data);
      url = createUrl(makeBlob(bytes, synth ? 'audio/wav' : asset.mime));
      audio = loop && makeMusic ? makeMusic({url,bytes,asset,makeAudio}) : makeAudio(url);
      // Set initial silence before play(), not after the browser starts audio.
      let fadeFactor = loop && fadeInMs > 0 ? 0 : 1;
      audio.volume = mixer.gainFor(cue) * gain * fadeFactor;
      audio.playbackRate = dynamic ? variant.rate[0] + (variant.rate[1] - variant.rate[0]) * rng() : 1;
      if ('preservesPitch' in audio) audio.preservesPitch = loop;
      audio.loop = loop;
      // Preparation failures must not evict another track or lower the BGM.
      if (victim) victim.cancel();
      // Previews are isolated: they never duck the buses behind them.
      if (!preview && synth?.family!=='mahjong') mixer.duck(mixer.busFor(cue));
      const superseded = new Promise(resolve => { cancel = () => resolve('superseded'); });
      let settleMedia;
      const mediaEnded = new Promise(resolve => { settleMedia = resolve; });
      cancellations.add(cancel);
      let preempted = null;
      // Fade is a 0..1 multiplier on top of the mixer gain so a bus change
      // mid-fade keeps the curve intact. One timer drives the whole curve.
      let fadeTimer = null;
      const applyVolume = () => { audio.volume = mixer.gainFor(cue) * gain * fadeFactor; };
      const stopFade = () => { if (fadeTimer !== null) { clearTimer(fadeTimer); fadeTimer = null; } };
      const fade = (to, ms, done) => {
        stopFade();
        if (!(ms > 0)) { fadeFactor = to; applyVolume(); done?.(); return; }
        const from = fadeFactor, started = now();
        fadeTimer = setTimer(function tick() {
          fadeTimer = null;
          if (!active.has(entry)) return;
          const elapsed = Math.max(0, Math.min(ms, now() - started));
          fadeFactor = from + (to - from) * (elapsed / ms);
          applyVolume();
          if (elapsed < ms) fadeTimer = setTimer(tick, Math.min(40, ms - elapsed));
          else done?.();
        }, Math.min(ms, 40));
      };
      entry = { cue, alert: ALERT_CUES.has(cue), loop, waitForSlot,
        pulse(state) {
          if (!loop || !active.has(entry)) return;
          const rate = Number.isFinite(state.rate) ? Math.min(1.08, Math.max(.96,state.rate)) : 1;
          if (Math.abs(audio.playbackRate-rate)>.0005 || rate===1 && audio.playbackRate!==1) audio.playbackRate=rate;
          audio.setLayers?.(state);
        },
        onPreempt(callback) { preempted = callback; return () => { if (preempted === callback) preempted = null; }; },
        setVolume(busGain) { audio.volume = busGain * gain * fadeFactor; },
        reapplyGain() { gain = scaledGain(); applyVolume(); },
        cancel() { cancel(); entry.release(); preempted?.(); },
        stop(options = {}) {
          const fadeOutMs = Number.isFinite(options?.fadeOutMs) ? options.fadeOutMs : 0;
          // Release on the final tick; disposal cancels the same timer.
          if (fadeOutMs > 0 && active.has(entry)) return fade(0, fadeOutMs, entry.release);
          entry.release();
        },
        release() {
          if (!active.delete(entry)) return;
          stopFade();
          audio.onended = null; audio.onerror = null;
          try { audio.pause(); audio.removeAttribute('src'); audio.load(); } finally { revokeUrl(url); notifySlots(); }
        } };
      active.add(entry);
      audio.onended = () => { entry.release(); settleMedia('ended'); };
      // A preview reports failures through its own result, not the global onError.
      audio.onerror = () => { mediaError = true; entry.release(); settleMedia('playback-error'); if (!preview && ticket === generation && !disposed) onError(); };
      const aborted = signal && new Promise(resolve => {
        onAbort = () => { entry.release(); resolve('aborted'); };
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      });
      if (signal?.aborted) return { status: 'aborted' };
      const playback = audio.play();
      const result = await Promise.race([Promise.resolve(playback).then(() => 'played'), superseded, mediaEnded, ...(aborted ? [aborted] : [])]);
      if (result === 'aborted') return { status: 'aborted' };
      if (result === 'superseded') return { status: 'superseded' };
      if (result === 'ended' || result === 'playback-error') return { status: result };
      if (ticket !== generation || disposed) { entry.release(); return { status: 'superseded' }; }
      if (!active.has(entry)) return { status: 'playback-error' };
      if (loop && fadeInMs > 0) fade(1, fadeInMs);
      if (!preview) last.set(key, time);
      return loop || preview ? { status: 'played', track: entry, asset: variant.asset } : { status: 'played', asset: variant.asset };
    } catch (error) {
      if (entry) entry.release(); else if (url !== undefined) revokeUrl(url);
      if (ticket !== generation || disposed) return { status: 'superseded' };
      return mediaError ? { status: 'playback-error' } : { status: 'playback-error', error };
    } finally {
      if (cancel) cancellations.delete(cancel);
      if (onAbort) signal.removeEventListener('abort', onAbort);
      if (!loop && !preview && ticket === generation) pending.delete(key);
    }
  }
  const playbackOptions = value => typeof value === 'number' ? { gain: value } : value ?? {};
  function play(cue, options) { return playInternal(cue, playbackOptions(options)); }
  // Isolated short preview: uses the current pack sound and bus gains but
  // ignores cooldowns, never ducks other buses, never steals a voice, and is
  // capped by durationMs. Pressing again, an abort signal, stop()/clear()/
  // load()/dispose() or the returned stop() all end it cleanly.
  const PREVIEW_MS = 4000;
  let previewSession = null;
  function endPreview() {
    const session = previewSession;
    if (!session) return;
    previewSession = null;
    session.controller.abort();
    if (session.timer !== null) { clearTimer(session.timer); session.timer = null; }
    if (session.onOuter) { session.signal.removeEventListener('abort', session.onOuter); session.onOuter = null; }
    session.track?.stop();
  }
  async function playPreview(cue, options) {
    const { signal, durationMs = PREVIEW_MS, gain, synth } = playbackOptions(options);
    if (disposed) return { status: 'disposed' };
    if (signal?.aborted) return { status: 'aborted' };
    endPreview(); // Rapid presses replace the previous preview instead of stacking.
    const controller = new AbortController();
    const session = { controller, signal, track: null, timer: null, onOuter: null };
    previewSession = session;
    if (signal) {
      session.onOuter = () => { if (previewSession === session) endPreview(); };
      signal.addEventListener('abort', session.onOuter, { once: true });
    }
    // A preview is a single-shot sound, never a looping BGM track.
    const result = await playInternal(cue, { dynamic: true, signal: controller.signal, preview: true, gain, synth }, false);
    if (result.status !== 'played') {
      if (previewSession === session) endPreview();
      return result.status === 'superseded' && controller.signal.aborted ? { status: 'aborted' } : result;
    }
    session.track = result.track;
    const ms = Number.isFinite(durationMs) ? Math.max(0, durationMs) : PREVIEW_MS;
    if (ms > 0) session.timer = setTimer(() => { if (previewSession === session) endPreview(); }, ms);
    else endPreview();
    return { status: 'played', preview: true, asset: result.asset, stop: () => { if (previewSession === session) endPreview(); } };
  }
  // Returns a stoppable track or null for unavailable/failed/cancelled playback.
  // A normal transition can fade out; immediate stop always releases synchronously.
  async function startLoop(cue, { signal, fadeInMs = 0, gain=1, synth } = {}) {
    const options = { dynamic: false, signal, fadeInMs, gain, synth };
    let result = await playInternal(cue, options, true);
    // A crossfade can coincide with five short effects. Retry only while the phase owns its signal.
    while (result.status==='busy' && signal && await waitForSlot(signal)) {
      result = await playInternal(cue, options, true);
    }
    // Media error events already notify onError; rejected startup needs notification here.
    if (result.status === 'playback-error' && result.error) {
      try { onError(result.error); } catch {} // An observer must not change the null result.
    }
    return result.status === 'played' ? result.track : null;
  }
  function pulse(state) { for (const entry of active) if (entry.loop) entry.pulse(state); }
  return { load, loadStarter, loadVerifiedStarter, play, playPreview, startLoop, pulse, setVolume, setBus, getBus, setProfile, getProfile, clear, stop() { generation++; for (const waiter of [...slotWaiters]) waiter.abort(); stopAll(); pending.clear(); last.clear(); }, dispose() { if (!disposed) { clear(); disposed = true; mixer.dispose(); } } };
}
