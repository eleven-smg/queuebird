(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/log.js'));
  } else {
    root.QueuebirdAuditModel = factory(root.QueuebirdCore.log);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (log) {
  'use strict';

  /**
   * Local audit log for state-changing dashboard actions.
   *
   * Wraps `core/log.js`: the log owns sequence numbers and eviction, this model
   * only validates the event and returns the next value. A missing record is an
   * empty log, not corruption. It stores no captions, links or credentials.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const CORRUPT = 'corrupt';
  const INVALID_INPUT = 'invalid-input';
  const MAX_ROWS = 50;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /** Reads a stored `{ value, revision }` entry into view state. */
  function buildAuditState(record) {
    if (record === undefined || record === null) {
      return {
        ok: true,
        state: EMPTY,
        entries: [],
        total: 0,
        dropped: 0,
        reason: EMPTY,
      };
    }

    const value = isRecord(record) ? record.value : null;
    const current = log.readLog(value);
    if (current === null) {
      return {
        ok: false,
        state: CORRUPT,
        entries: [],
        total: 0,
        dropped: 0,
        reason: CORRUPT,
      };
    }

    return {
      ok: true,
      state: current.entries.length === 0 ? EMPTY : OK,
      entries: current.entries.slice(-MAX_ROWS).reverse(),
      total: current.entries.length,
      dropped: current.dropped,
      reason: OK,
    };
  }

  /**
   * Appends one event.
   *
   * Input: `{ at, type, level, message, data? }`. Returns
   * `{ ok, log, dropped, reason }`; `log` is the value to persist. A null
   * current log starts a fresh one.
   */
  function appendAudit(currentValue, event) {
    if (!isRecord(event)) {
      return { ok: false, log: null, dropped: 0, reason: INVALID_INPUT };
    }

    let base;
    if (currentValue === undefined || currentValue === null) {
      base = log.createLog().log;
    } else {
      base = log.readLog(currentValue);
      if (base === null) {
        return { ok: false, log: null, dropped: 0, reason: CORRUPT };
      }
    }

    const result = log.appendEntry(base, event);
    if (!result.ok) {
      return { ok: false, log: null, dropped: 0, reason: result.reason };
    }
    return {
      ok: true,
      log: result.log,
      dropped: result.dropped,
      reason: OK,
    };
  }

  /** Empties the entries but keeps the sequence and drop count. */
  function clearAudit(currentValue) {
    if (currentValue === undefined || currentValue === null) {
      return { ok: true, log: log.createLog().log, reason: OK };
    }
    const current = log.readLog(currentValue);
    if (current === null) {
      return { ok: false, log: null, reason: CORRUPT };
    }
    return log.clearLog(current);
  }

  /** A readable local time for one entry. */
  function formatAt(entry) {
    if (!isRecord(entry) || !Number.isSafeInteger(entry.at)) return null;
    try {
      return new Date(entry.at).toLocaleTimeString();
    } catch (_) {
      return null;
    }
  }

  return {
    buildAuditState,
    appendAudit,
    clearAudit,
    formatAt,
    OK,
    EMPTY,
    CORRUPT,
    INVALID_INPUT,
    MAX_ROWS,
  };
});
