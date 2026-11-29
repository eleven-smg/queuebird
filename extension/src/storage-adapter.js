(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdStorageAdapter = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * MV3 storage adapter for `core/storage.js`.
   *
   * `chrome.storage.local` is asynchronous; the core store expects a
   * synchronous adapter. This adapter keeps a synchronous mirror of one
   * storage area, hydrated once at startup, and writes through to the real
   * area. Changes made by other contexts arrive through
   * `chrome.storage.onChanged` and are mirrored and forwarded to subscribers.
   *
   * Every persisted key is namespaced with `prefix` so the extension never
   * reads or rewrites unrelated storage entries.
   *
   * No DOM, no network, no credentials. The storage area is injected so the
   * adapter can be tested without a browser.
   */

  const DEFAULT_PREFIX = 'qb:';
  const OK = 'ok';
  const INVALID_STORAGE = 'invalid-storage';
  const INVALID_SNAPSHOT = 'invalid-snapshot';
  const STORAGE_ERROR = 'storage-error';
  const INVALID_KEY = 'invalid-key';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function isValidKey(key) {
    return typeof key === 'string' && key.length > 0;
  }

  function sameEnvelope(left, right) {
    if (left === right) return true;
    if (!isRecord(left) || !isRecord(right)) return false;
    if (left.revision !== right.revision) return false;
    try {
      return JSON.stringify(left.value) === JSON.stringify(right.value);
    } catch (_) {
      return false;
    }
  }

  function createStorageAdapter(options) {
    const opts = isRecord(options) ? options : {};
    const storage = opts.storage;
    const area =
      typeof opts.area === 'string' && opts.area.length > 0 ? opts.area : 'local';
    const prefix = typeof opts.prefix === 'string' ? opts.prefix : DEFAULT_PREFIX;
    const onError = typeof opts.onError === 'function' ? opts.onError : null;

    const mirror = new Map();
    const listeners = new Set();
    const writes = [];
    let hydrated = false;
    let watching = false;

    let usable = false;
    try {
      usable =
        isRecord(storage) &&
        typeof storage.get === 'function' &&
        typeof storage.set === 'function';
    } catch (_) {
      usable = false;
    }

    function reportError(op, key, error) {
      if (onError === null) return;
      try {
        onError({ op, key, error });
      } catch (_) {
        // An error handler must never break storage.
      }
    }

    function emit(change) {
      for (const listener of Array.from(listeners)) {
        try {
          listener(change);
        } catch (_) {
          // A listener must never break the adapter or its peers.
        }
      }
    }

    function get(key) {
      if (!isValidKey(key)) return undefined;
      return mirror.get(prefix + key);
    }

    function track(write, key, envelope) {
      if (!write || typeof write.then !== 'function') return;
      const tracked = write.then(
        () => true,
        (error) => {
          const stored = prefix + key;
          // Roll back only if no newer write replaced this envelope meanwhile.
          if (mirror.get(stored) === envelope) mirror.delete(stored);
          reportError('set', key, error);
          throw error;
        }
      );
      // Callers are not required to await persistence; keep the rejection
      // observable through flush() without producing an unhandled rejection.
      tracked.catch(() => {});
      writes.push(tracked);
    }

    function set(key, envelope) {
      if (!isValidKey(key)) {
        throw new TypeError(`storage key must be a non-empty string: ${INVALID_KEY}`);
      }
      if (!usable) {
        throw new Error(INVALID_STORAGE);
      }

      const stored = prefix + key;
      mirror.set(stored, envelope);

      let write;
      try {
        write = storage.set({ [stored]: envelope });
      } catch (error) {
        mirror.delete(stored);
        reportError('set', key, error);
        throw error;
      }

      track(write, key, envelope);
    }

    function subscribe(listener) {
      if (typeof listener !== 'function') {
        return function unsubscribe() {};
      }
      listeners.add(listener);
      let active = true;
      return function unsubscribe() {
        if (!active) return;
        active = false;
        listeners.delete(listener);
      };
    }

    async function hydrate() {
      if (!usable) {
        return { ok: false, keys: [], reason: INVALID_STORAGE };
      }

      let snapshot;
      try {
        snapshot = await storage.get(null);
      } catch (error) {
        reportError('hydrate', null, error);
        return { ok: false, keys: [], reason: STORAGE_ERROR };
      }

      if (!isRecord(snapshot)) {
        return { ok: false, keys: [], reason: INVALID_SNAPSHOT };
      }

      const keys = [];
      for (const stored of Object.keys(snapshot)) {
        if (!stored.startsWith(prefix)) continue;
        const key = stored.slice(prefix.length);
        if (key.length === 0) continue;
        mirror.set(stored, snapshot[stored]);
        keys.push(key);
      }

      hydrated = true;
      return { ok: true, keys, reason: OK };
    }

    function handleChanges(changes, areaName) {
      if (typeof areaName === 'string' && areaName !== area) return;
      if (!isRecord(changes)) return;

      for (const stored of Object.keys(changes)) {
        if (!stored.startsWith(prefix)) continue;
        const key = stored.slice(prefix.length);
        if (key.length === 0) continue;

        const change = changes[stored];
        if (!isRecord(change)) continue;

        const previous = mirror.get(stored);

        if (change.newValue === undefined) {
          if (previous === undefined) continue;
          mirror.delete(stored);
          emit({ key, value: null, revision: 0, removed: true });
          continue;
        }

        const next = change.newValue;
        // chrome.storage.onChanged also fires in the writing context. Skip an
        // echo of a write that is already mirrored so subscribers see one
        // change per write.
        if (sameEnvelope(previous, next)) continue;

        mirror.set(stored, next);
        emit({
          key,
          value: isRecord(next) ? next.value : next,
          revision: isRecord(next) ? next.revision : 0,
          removed: false,
        });
      }
    }

    function startWatching() {
      if (watching || !usable) return false;
      let changed;
      try {
        changed = storage.onChanged;
      } catch (_) {
        return false;
      }
      if (!changed || typeof changed.addListener !== 'function') return false;
      changed.addListener(handleChanges);
      watching = true;
      return true;
    }

    function stopWatching() {
      if (!watching) return;
      watching = false;
      try {
        const changed = storage.onChanged;
        if (changed && typeof changed.removeListener === 'function') {
          changed.removeListener(handleChanges);
        }
      } catch (_) {
        // Detaching must never throw.
      }
    }

    async function flush() {
      const pending = writes.splice(0, writes.length);
      const results = await Promise.allSettled(pending);
      const failed = results.filter((result) => result.status === 'rejected');
      return { ok: failed.length === 0, failed: failed.length, total: results.length };
    }

    function snapshot() {
      const copy = {};
      for (const [stored, envelope] of mirror) {
        copy[stored.slice(prefix.length)] = envelope;
      }
      return copy;
    }

    function status() {
      return {
        area,
        prefix,
        usable,
        hydrated,
        watching,
        keys: mirror.size,
        listeners: listeners.size,
      };
    }

    return {
      get,
      set,
      subscribe,
      hydrate,
      startWatching,
      stopWatching,
      flush,
      snapshot,
      status,
    };
  }

  return { createStorageAdapter, DEFAULT_PREFIX };
});
