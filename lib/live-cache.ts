// Single-flight TTL cache for the live-room data that every client of a room asks for at the same moment.
// shortcut: cache is per server instance (each instance loads once per room and TTL, and a changed name can take one
// TTL to show), upgrade to a shared cache when a load test with several instances still shows the DB as the limit.
export function liveCache<T>(ttlMs: number, maxEntries: number) {
  const entries = new Map<string, { at: number; value: Promise<T> }>();

  /** The load for `key` started less than `ttlMs` ago (settled or not), else a new one. `replace` = a load to discard. */
  function get(key: string, load: () => Promise<T>, replace?: Promise<T>): Promise<T> {
    const hit = entries.get(key);
    if (hit && hit.value !== replace && Date.now() - hit.at < ttlMs) return hit.value;

    const entry = { at: Date.now(), value: load() };
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);

    // Failures and empty answers (null / false) are never kept.
    const forget = () => {
      if (entries.get(key) === entry) entries.delete(key);
    };
    entry.value.then((value) => {
      if (value === null || value === false) forget();
    }, forget);
    return entry.value;
  }

  /** `get`, loading once more if the value predates the caller (someone who joined after it was loaded). */
  async function getWith(key: string, load: () => Promise<T>, has: (value: T) => boolean): Promise<T> {
    const first = get(key, load);
    const value = await first;
    return has(value) ? value : get(key, load, first);
  }

  return { get, getWith };
}
