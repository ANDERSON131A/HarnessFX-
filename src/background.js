// Lifecycle only: the injected adapter owns audio, looping, and fade timing.
// start(cue, { fadeInMs, signal }) returns a track (or Promise<track>); the
// adapter must promptly release resources for an aborted pending start. Each track
// provides stop({ fadeOutMs }), which releases all resources, even at 0 ms.
const phases = new Set(['thinking', 'executing', 'waiting', 'responding']);
const duration = value => Number.isFinite(value) ? Math.max(0, value) : 0;

export function createBackgroundController({ start, fadeInMs = 0, fadeOutMs = 0, onError = () => {} } = {}) {
  if (typeof start !== 'function') throw new TypeError('start must be a function');
  let phase = null, active = null, pending = null, pendingAbort = null, recoveryAbort = null, removePreempt = null, generation = 0, disposed = false;
  const stopped = new WeakSet();
  const report = error => { try { onError(error); } catch {} };
  function release(track, ms) {
    if (!track || (typeof track !== 'object' && typeof track !== 'function') || stopped.has(track)) return;
    stopped.add(track);
    try { Promise.resolve(track.stop({ fadeOutMs: ms })).catch(report); } catch (error) { report(error); }
  }
  function transition(next) {
    if (disposed) return Promise.resolve({ status: 'disposed' });
    next = phases.has(next) ? next : null;
    if (phase === next) return pending || Promise.resolve({ status: 'unchanged' });
    phase = next;
    const ticket = ++generation;
    const old = active, abort = pendingAbort; active = null; pending = null; pendingAbort = null;
    recoveryAbort?.abort(); recoveryAbort = null;
    removePreempt?.(); removePreempt = null;
    abort?.abort();
    release(old, duration(fadeOutMs));
    if (!next) return Promise.resolve({ status: 'stopped' });
    const controller = new AbortController();
    pendingAbort = controller;
    // Defer adapter invocation so even a synchronous throw is handled uniformly.
    const operation = Promise.resolve().then(() => {
      if (disposed || generation !== ticket) return null;
      return start(`bgm.${next}`, { fadeInMs: duration(fadeInMs), signal: controller.signal });
    }).then(track => {
      if (disposed || generation !== ticket) {
        release(track, 0);
        return { status: 'superseded' };
      }
      // Do not repeatedly retry a missing/muted cue for every unrelated event.
      // A phase transition or explicit stop permits another attempt later.
      if (track == null) return { status: 'unavailable' };
      if (typeof track.stop !== 'function') throw new TypeError('start must return a track with stop()');
      active = track;
      if (typeof track.onPreempt === 'function' && typeof track.waitForSlot === 'function') {
        removePreempt = track.onPreempt(() => {
          if (disposed || generation !== ticket || active !== track) return;
          active = null; removePreempt?.(); removePreempt = null;
          const recovery = new AbortController(); recoveryAbort = recovery;
          Promise.resolve(track.waitForSlot(recovery.signal)).then(available => {
            if (!available || disposed || recovery.signal.aborted || generation !== ticket) return;
            recoveryAbort = null;
            const retry = phase;
            phase = null; // A single retry only when a real slot becomes free.
            transition(retry);
          }).catch(report);
        });
      }
      return { status: 'playing', cue: `bgm.${next}` };
    }).catch(error => {
      if (disposed || generation !== ticket) return { status: 'superseded' };
      phase = null; report(error);
      return { status: 'error', error };
    }).finally(() => { if (generation === ticket) { pending = null; pendingAbort = null; } });
    pending = operation;
    return operation;
  }
  return {
    setPhase: transition,
    stop() { return transition(null); },
    dispose() {
      if (disposed) return;
      disposed = true; generation++; phase = null; pending = null;
      recoveryAbort?.abort(); recoveryAbort = null;
      removePreempt?.(); removePreempt = null;
      const abort = pendingAbort; pendingAbort = null; abort?.abort();
      const old = active; active = null; release(old, 0);
    },
  };
}
