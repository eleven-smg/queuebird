(function (root, factory) {
  // Always publish the global: the generated userscript injects this module at
  // top level, where `module` may exist under Node but the browser-style
  // globals are still the contract main.js uses.
  const storageApi = factory();
  if (typeof module === 'object' && module.exports) module.exports = storageApi;
  root.QueuebirdUserScriptStorage = storageApi;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Userscript storage adapter for `core/storage.js`.
   *
   * Tampermonkey's `GM_getValue` / `GM_setValue` are synchronous, so this
   * adapter is thin: it namespaces keys, encodes envelopes as JSON and adds a
   * one-way migration from the legacy array format.
   *
   * No DOM, no network, no clock, no randomness. The two GM functions are
   * injected, so the adapter runs under Node with a Map.
   */

  const DEFAULT_PREFIX = 'qb:';
  const OK = 'ok';
  const MISSING = 'missing';
  const EXISTING = 'existing';
  const MIGRATED = 'migrated';
  const ALREADY_V2 = 'already-v2';
  const UNREADABLE = 'unreadable';
  const UNEXPECTED_SHAPE = 'unexpected-shape';
  const INVALID_KEY = 'invalid-key';
  const INVALID_ENVELOPE = 'invalid-envelope';
  const INVALID_STORAGE = 'invalid-storage';
  const STORAGE_ERROR = 'storage-error';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function isValidKey(key) {
    return typeof key === 'string' && key.length > 0;
  }

  function hasOwn(record, field) {
    return Object.prototype.hasOwnProperty.call(record, field);
  }

  function isEnvelope(value) {
    if (!isRecord(value)) return false;
    try {
      return (
        hasOwn(value, 'value') &&
        hasOwn(value, 'revision') &&
        Number.isInteger(value.revision) &&
        value.revision >= 0
      );
    } catch (_) {
      return false;
    }
  }

  function envelopeOf(value, revision) {
    return { value, revision };
  }

  /**
   * Converts one legacy value into a v2 envelope.
   *
   * A legacy value is a JSON array (the shipped format), an already-encoded
   * envelope, or a JSON string of either. Anything else is refused with a
   * reason; the caller keeps the original value and does not overwrite it.
   */
  function migrateLegacyValue(raw) {
    if (raw === undefined || raw === null) {
      return { ok: false, envelope: null, migrated: false, reason: MISSING };
    }

    if (isEnvelope(raw)) {
      return {
        ok: true,
        envelope: envelopeOf(raw.value, raw.revision),
        migrated: false,
        reason: ALREADY_V2,
      };
    }

    if (Array.isArray(raw)) {
      return {
        ok: true,
        envelope: envelopeOf(raw.slice(), 1),
        migrated: true,
        reason: MIGRATED,
      };
    }

    if (typeof raw === 'string') {
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (_) {
        return { ok: false, envelope: null, migrated: false, reason: UNREADABLE };
      }
      return migrateLegacyValue(parsed);
    }

    return {
      ok: false,
      envelope: null,
      migrated: false,
      reason: UNEXPECTED_SHAPE,
    };
  }

  function createGMAdapter(options) {
    const opts = isRecord(options) ? options : {};
    const getValue = opts.getValue;
    const setValue = opts.setValue;
    const prefix = typeof opts.prefix === 'string' ? opts.prefix : DEFAULT_PREFIX;
    const onError = typeof opts.onError === 'function' ? opts.onError : null;

    let usable = false;
    try {
      usable = typeof getValue === 'function' && typeof setValue === 'function';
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

    // GM values are written as JSON strings by the shipped userscript. A plain
    // string that does not parse is returned untouched so `core/storage.js`
    // can report it as malformed instead of losing it. A stored `null` is
    // returned as null for the same reason: it is a record, not a missing key.
    function decode(raw) {
      if (raw === undefined) return undefined;
      if (raw === null) return null;
      if (typeof raw !== 'string') return raw;
      try {
        return JSON.parse(raw);
      } catch (_) {
        return raw;
      }
    }

    function get(key) {
      if (!isValidKey(key)) return undefined;
      return decode(getValue(prefix + key, undefined));
    }

    function set(key, envelope) {
      if (!isValidKey(key)) {
        throw new TypeError(`storage key must be a non-empty string: ${INVALID_KEY}`);
      }
      if (!isRecord(envelope) || !hasOwn(envelope, 'value') || envelope.value === undefined) {
        // JSON.stringify would silently drop `value` and leave a malformed
        // record on disk, so refuse it here instead.
        throw new TypeError(`envelope must carry a defined value: ${INVALID_ENVELOPE}`);
      }
      if (!usable) {
        throw new Error(INVALID_STORAGE);
      }

      let encoded;
      try {
        encoded = JSON.stringify(envelope);
      } catch (error) {
        reportError('encode', key, error);
        throw error;
      }

      try {
        setValue(prefix + key, encoded);
      } catch (error) {
        reportError('set', key, error);
        throw error;
      }
    }

    function readLegacy(legacyKey) {
      if (!isValidKey(legacyKey)) return undefined;
      return decode(getValue(legacyKey, undefined));
    }

    /**
     * Copies a legacy value to the v2 key exactly once.
     *
     * The legacy key is never written or removed: an older tab that is still
     * running keeps reading the format it understands. A second call sees the
     * v2 key and does nothing.
     */
    function migrate(input) {
      const request = isRecord(input) ? input : {};
      const key = request.key;
      const legacyKey = request.legacyKey;

      if (!isValidKey(key) || !isValidKey(legacyKey)) {
        return { ok: false, migrated: false, envelope: null, reason: INVALID_KEY };
      }

      let existing;
      try {
        existing = get(key);
      } catch (error) {
        reportError('get', key, error);
        return { ok: false, migrated: false, envelope: null, reason: STORAGE_ERROR };
      }
      if (existing !== undefined) {
        return { ok: true, migrated: false, envelope: null, reason: EXISTING };
      }

      const converted = migrateLegacyValue(readLegacy(legacyKey));
      if (!converted.ok) {
        return {
          ok: false,
          migrated: false,
          envelope: null,
          reason: converted.reason,
        };
      }

      try {
        set(key, converted.envelope);
      } catch (_) {
        return { ok: false, migrated: false, envelope: null, reason: STORAGE_ERROR };
      }

      return {
        ok: true,
        migrated: true,
        envelope: converted.envelope,
        reason: MIGRATED,
      };
    }

    function status() {
      return { prefix, usable };
    }

    return { get, set, readLegacy, migrate, status };
  }

  return { createGMAdapter, migrateLegacyValue, DEFAULT_PREFIX };
});
