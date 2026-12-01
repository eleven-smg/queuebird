(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdMessages = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Message protocol shared by the extension page, content script and worker.
   *
   * Pure: no chrome.*, no DOM, no network. Validation returns a result object;
   * it never throws on hostile input.
   */

  const TYPES = Object.freeze({
    PING: 'queuebird:ping',
    LIST: 'queuebird:list',
    READ: 'queuebird:read',
    WRITE: 'queuebird:write',
    OPEN: 'queuebird:open',
    HARVEST: 'queuebird:harvest',
  });

  const REASONS = Object.freeze({
    INVALID_MESSAGE: 'invalid-message',
    INVALID_KEY: 'invalid-key',
    INVALID_VALUE: 'invalid-value',
    INVALID_EXPECTED_REVISION: 'invalid-expected-revision',
    UNKNOWN_MESSAGE: 'unknown-message',
  });

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function hasValue(message) {
    try {
      return 'value' in message;
    } catch (_) {
      return false;
    }
  }

  /**
   * normalizeRequest(message) -> { ok: true, type, ... } | { ok: false, reason }
   *
   * Unknown fields are dropped; the router only ever sees a normalized request.
   */
  function normalizeRequest(message) {
    if (!isRecord(message)) {
      return { ok: false, reason: REASONS.INVALID_MESSAGE };
    }

    let type;
    try {
      type = message.type;
    } catch (_) {
      return { ok: false, reason: REASONS.INVALID_MESSAGE };
    }

    if (typeof type !== 'string') {
      return { ok: false, reason: REASONS.INVALID_MESSAGE };
    }

    if (type === TYPES.PING || type === TYPES.LIST || type === TYPES.OPEN) {
      return { ok: true, type };
    }

    if (type === TYPES.HARVEST) {
      const limit = message.limit;
      if (limit === undefined || limit === null) {
        return { ok: true, type, limit: undefined };
      }
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      return { ok: true, type, limit };
    }

    if (type === TYPES.READ) {
      const key = message.key;
      if (typeof key !== 'string' || key.length === 0) {
        return { ok: false, reason: REASONS.INVALID_KEY };
      }
      return { ok: true, type, key };
    }

    if (type === TYPES.WRITE) {
      const key = message.key;
      if (typeof key !== 'string' || key.length === 0) {
        return { ok: false, reason: REASONS.INVALID_KEY };
      }
      if (!hasValue(message)) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      if (message.value === undefined) {
        // chrome.storage cannot persist undefined; treat it as a missing value.
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const expectedRevision = message.expectedRevision;
      if (
        expectedRevision !== undefined &&
        expectedRevision !== null &&
        !Number.isInteger(expectedRevision)
      ) {
        return { ok: false, reason: REASONS.INVALID_EXPECTED_REVISION };
      }
      return {
        ok: true,
        type,
        key,
        value: message.value,
        expectedRevision,
      };
    }

    return { ok: false, reason: REASONS.UNKNOWN_MESSAGE };
  }

  return { TYPES, REASONS, normalizeRequest, isRecord };
});
