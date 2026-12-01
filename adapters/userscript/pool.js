(function (root, factory) {
  const poolApi = factory();
  if (typeof module === 'object' && module.exports) module.exports = poolApi;
  root.QueuebirdUserScriptPool = poolApi;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Userscript pool wiring for `core/storage.js`.
   *
   * The queue and the posted-id set are list values. This layer gives them
   * revisioned v2 keys under the `qb:` prefix, using `core/queue.js` scope
   * keys, and imports the legacy JSON arrays exactly once. The legacy keys are
   * read but never written or deleted, so an older tab that is still running
   * keeps the format it understands.
   *
   * No DOM, no network, no clock, no randomness. The store, adapter and key
   * functions are injected, so this runs under Node with a Map.
   */

  const BASES = ['queue', 'posted'];
  const MISSING = 'missing';
  const UNUSABLE = 'unusable';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function createPool(options) {
    const opts = isRecord(options) ? options : {};
    const store = opts.store;
    const adapter = opts.adapter;
    const scopeKey = typeof opts.scopeKey === 'function' ? opts.scopeKey : null;
    const account = typeof opts.account === 'function' ? opts.account : () => '';
    const legacyKeyFor =
      typeof opts.legacyKeyFor === 'function' ? opts.legacyKeyFor : (base) => base;
    const legacyBases = isRecord(opts.legacyBases)
      ? opts.legacyBases
      : { queue: 'xbs_queue', posted: 'xbs_posted_ids' };

    let usable = false;
    try {
      usable =
        isRecord(store) &&
        typeof store.read === 'function' &&
        typeof store.write === 'function' &&
        typeof scopeKey === 'function';
    } catch (_) {
      usable = false;
    }

    function key(base) {
      return usable ? scopeKey(base, account()) : base;
    }

    function legacyKey(base) {
      return legacyKeyFor(legacyBases[base] || base);
    }

    function readList(base) {
      if (!usable) return [];
      const result = store.read(key(base));
      if (result.ok) return Array.isArray(result.value) ? result.value : [];
      // A malformed v2 record is preserved: if it still holds a bare legacy
      // array, expose it without rewriting. Anything else reads as empty.
      if (result.reason === 'malformed' && Array.isArray(result.value)) {
        return result.value;
      }
      return [];
    }

    function writeList(base, list) {
      if (!usable) return { ok: false, revision: 0, reason: UNUSABLE };
      return store.write(key(base), Array.isArray(list) ? list : []);
    }

    /**
     * Copies the legacy list for each base into its v2 key once. An existing
     * v2 record wins; a missing or unreadable legacy value is skipped, not
     * guessed. Returns the bases that actually moved.
     */
    function migrate() {
      if (!usable || !adapter || typeof adapter.migrate !== 'function') {
        return { ok: false, migrated: [], skipped: BASES.slice(), reason: UNUSABLE };
      }

      const migrated = [];
      const skipped = [];

      for (const base of BASES) {
        let result;
        try {
          result = adapter.migrate({ key: key(base), legacyKey: legacyKey(base) });
        } catch (_) {
          skipped.push({ base, reason: 'adapter-error' });
          continue;
        }

        if (result.ok && result.migrated) {
          migrated.push(base);
        } else if (!result.ok && result.reason !== MISSING) {
          skipped.push({ base, reason: result.reason });
        }
      }

      return { ok: true, migrated, skipped };
    }

    return {
      key,
      legacyKey,
      readList,
      writeList,
      migrate,
      getQueue() {
        return readList('queue');
      },
      setQueue(list) {
        return writeList('queue', list);
      },
      getPosted() {
        return readList('posted');
      },
      setPosted(list) {
        return writeList('posted', list);
      },
    };
  }

  return { createPool, BASES };
});
