// Tracks outstanding approvals without handling or producing audio. Scopes
// keep identical IDs from different sessions independent. The pending map is
// keyed by a composite string but carries the scope as its value, so lookup
// never has to reverse-engineer a key.
export function createReminder({ onReminder = () => {}, interval = 5000, repeat = true,
  scheduler = globalThis } = {}) {
  if (typeof onReminder !== 'function') throw new TypeError('onReminder must be a function');
  if (!Number.isFinite(interval) || interval <= 0) throw new RangeError('interval must be positive');
  if (typeof scheduler?.setTimeout !== 'function' || typeof scheduler?.clearTimeout !== 'function') {
    throw new TypeError('scheduler must provide setTimeout and clearTimeout');
  }
  const pending = new Map();
  let timer = null, generation = 0, disposed = false;
  // Null bytes are rejected: they are the key delimiter, so an ID or scope
  // containing one could otherwise forge a collision with another pair.
  const validId = id => typeof id === 'string' && id.length > 0 && !id.includes('\0');
  const validScope = scope => scope === undefined || typeof scope === 'string' && !scope.includes('\0');
  const key = (id, scope) => `${scope === undefined ? '' : scope}\0${id}`;
  function cancel() {
    generation++;
    if (timer !== null) scheduler.clearTimeout(timer);
    timer = null;
  }
  function schedule() {
    const ticket = generation;
    timer = scheduler.setTimeout(() => {
      if (ticket !== generation || disposed || !pending.size) return;
      timer = null;
      schedule();
      onReminder('reminder');
    }, interval);
  }
  function clearScope(scope) {
    if (!validScope(scope)) throw new TypeError('scope must be a string or undefined');
    let removed = 0;
    for (const [entryKey, entryScope] of [...pending]) {
      if (entryScope === scope) { pending.delete(entryKey); removed++; }
    }
    if (removed && !pending.size) cancel();
    return removed;
  }
  function clear() { pending.clear(); cancel(); }
  return {
    asked(id, scope) {
      if (disposed || !validId(id) || !validScope(scope)) return false;
      const entryKey = key(id, scope);
      if (pending.has(entryKey)) return false;
      const first = pending.size === 0;
      pending.set(entryKey, scope);
      if (first) { if (repeat) schedule(); onReminder('asked'); }
      return true;
    },
    decided(id, scope) {
      if (!validId(id) || !validScope(scope) || !pending.delete(key(id, scope))) return false;
      if (!pending.size) cancel();
      return true;
    },
    get pendingCount() { return pending.size; },
    clearScope,
    clear,
    disconnect: clear,
    stop: clear,
    dispose() { if (!disposed) { clear(); disposed = true; } },
  };
}
