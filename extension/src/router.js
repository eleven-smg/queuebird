(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./messages.js'),
      require('../../core/migrations.js')
    );
  } else {
    root.QueuebirdRouter = factory(
      root.QueuebirdMessages,
      root.QueuebirdCore && root.QueuebirdCore.migrations
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (messages, migrations) {
  'use strict';

  /**
   * Pure message router for the extension worker.
   *
   * The worker owns the real chrome APIs; this module owns the decisions so it
   * can be tested under Node with a fake adapter. It never throws on hostile
   * input: every path returns a plain response object.
   */

  if (!messages) throw new Error('QueuebirdMessages is required');

  const INVALID_ROUTER = 'invalid-router';
  const NOT_HYDRATED = 'not-hydrated';
  const UNKNOWN_MESSAGE = 'unknown-message';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function createRouter(deps) {
    const options = isRecord(deps) ? deps : {};
    const store = options.store;
    const adapter = options.adapter;
    const version = typeof options.version === 'string' ? options.version : '0.0.0';

    let usable = false;
    try {
      usable =
        isRecord(store) &&
        typeof store.read === 'function' &&
        typeof store.write === 'function';
    } catch (_) {
      usable = false;
    }

    function hydrated() {
      if (!adapter || typeof adapter.status !== 'function') return true;
      try {
        const status = adapter.status();
        return !!(status && status.hydrated === true);
      } catch (_) {
        return false;
      }
    }

    function keys() {
      if (!adapter || typeof adapter.snapshot !== 'function') return [];
      try {
        const snapshot = adapter.snapshot();
        if (!isRecord(snapshot)) return [];
        return Object.keys(snapshot).sort();
      } catch (_) {
        return [];
      }
    }

    function handle(message) {
      const request = messages.normalizeRequest(message);
      if (!request.ok) {
        return { ok: false, reason: request.reason };
      }
      if (!usable) {
        return { ok: false, reason: INVALID_ROUTER };
      }

      if (request.type === messages.TYPES.PING) {
        return {
          ok: true,
          type: 'queuebird:pong',
          version,
          hydrated: hydrated(),
        };
      }

      // Opening the dashboard is a navigation request, not a storage read, so
      // it must work while hydration is still running.
      if (request.type === messages.TYPES.OPEN) {
        return { ok: true, action: 'open-dashboard' };
      }

      // A publish request is forwarded to the X tab, not answered from storage.
      // The worker owns the tab lookup; the content script owns the DOM gates.
      if (request.type === messages.TYPES.PUBLISH) {
        return { ok: true, action: 'publish', request };
      }

      // Reads and writes before hydration would report empty storage as if it
      // were the truth. Refuse them and let the caller retry.
      if (!hydrated()) {
        return { ok: false, reason: NOT_HYDRATED };
      }

      if (request.type === messages.TYPES.LIST) {
        return { ok: true, keys: keys() };
      }

      if (request.type === messages.TYPES.READ) {
        const result = store.read(request.key);
        if (result.ok !== true) {
          return {
            ok: false,
            value: result.value,
            revision: result.revision,
            reason: result.reason,
          };
        }
        const response = {
          ok: true,
          value: result.value,
          revision: result.revision,
          reason: result.reason,
        };
        // Upgrade a legacy record shape on read. The upgraded value is
        // written back at the revision just read; a concurrent writer wins
        // and this read still returns the upgraded value.
        if (migrations && typeof migrations.migrateRecord === 'function') {
          const upgrade = migrations.migrateRecord(request.key, result.value);
          if (upgrade && upgrade.ok === true && upgrade.migrated === true) {
            response.value = upgrade.value;
            response.migrated = true;
            try {
              const saved = store.write(request.key, upgrade.value, {
                expectedRevision: result.revision,
              });
              if (saved && saved.ok === true) response.revision = saved.revision;
            } catch (_) {
              // The read still returns the migrated value; the next write
              // stores the current shape.
            }
          }
        }
        return response;
      }

      if (request.type === messages.TYPES.WRITE) {
        const optionsForWrite =
          request.expectedRevision === undefined || request.expectedRevision === null
            ? undefined
            : { expectedRevision: request.expectedRevision };
        const result = store.write(request.key, request.value, optionsForWrite);
        return {
          ok: result.ok === true,
          revision: result.revision,
          reason: result.reason,
        };
      }

      return { ok: false, reason: UNKNOWN_MESSAGE };
    }

    return {
      handle,
      status: function status() {
        return { version, hydrated: hydrated(), keys: keys().length };
      },
    };
  }

  return { createRouter };
});
