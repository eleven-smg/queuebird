(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/general-queue.js'));
  } else {
    root.QueuebirdGeneralQueueModel = factory(
      root.QueuebirdCore && root.QueuebirdCore['general-queue']
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (generalQueue) {
  'use strict';

  /**
   * Dashboard view model for the shared General Queue (rebuild Stage 5).
   *
   * Pure: no chrome.*, no DOM, no network, no clock. Strict record parsing,
   * add/pull/merge arithmetic and the stagger table live in
   * `core/general-queue.js`; this layer maps the stored record to workspace
   * state, builds the pull list for the Plan workspace, and handles the JSON
   * export/import text.
   *
   * The General Queue is a single browser-wide record at `general::shared`,
   * shared by every profile. Pulling never removes: the same post can be
   * planned on several accounts, and each account's own pool tracks what it has
   * posted. Callers pass `at` / `now`; this layer never reads the clock.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const CORRUPT = 'corrupt-queue';
  const NO_CORE = 'no-core';
  const INVALID_INPUT = 'invalid-input';
  const INVALID_TEXT = 'invalid-text';
  const INVALID_JSON = 'invalid-json';
  const STORE_KEY = 'general::shared';
  const MAX_IMPORT_TEXT = 1024 * 1024;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function isPlainObject(value) {
    if (!isRecord(value)) return false;
    try {
      const proto = Object.getPrototypeOf(value);
      return proto === Object.prototype || proto === null;
    } catch (_) {
      return false;
    }
  }

  function emptyStats() {
    return { total: 0, byTag: { all: 0, niche: 0, longform: 0 } };
  }

  /** The worker storage key for the shared General Queue (the worker adds `qb:`). */
  function storeKey() {
    return STORE_KEY;
  }

  /**
   * readState(value) -> { ok, state, reason }
   *
   * A missing record is an empty queue. A present but invalid record is refused
   * (`corrupt-queue`) so the dashboard can say so instead of silently
   * overwriting a shared queue other accounts rely on.
   */
  function readState(value) {
    if (!generalQueue) return { ok: false, state: null, reason: NO_CORE };
    if (value === undefined || value === null) {
      return { ok: true, state: generalQueue.emptyQueue(), reason: EMPTY };
    }
    const parsed = generalQueue.parseQueue(value);
    if (parsed === null) return { ok: false, state: null, reason: CORRUPT };
    return { ok: true, state: parsed, reason: OK };
  }

  function statsFor(state) {
    const stats = emptyStats();
    if (!state || !Array.isArray(state.items)) return stats;
    for (const item of state.items) {
      if (isPlainObject(item) && Object.prototype.hasOwnProperty.call(stats.byTag, item.tag)) {
        stats.byTag[item.tag] += 1;
      }
    }
    stats.total = state.items.length;
    return stats;
  }

  /**
   * buildQueueState({ record }) -> view state for the Library workspace panel.
   *
   * `{ ok, state, reason, stats, items }`. A corrupt record reports
   * `ok: false` with an empty stats block so the renderer can show the reason
   * without inventing counts.
   */
  function buildQueueState(input) {
    const source = isPlainObject(input) ? input : {};
    let record;
    try {
      record = source.record;
    } catch (_) {
      record = null;
    }
    const read = readState(record);
    if (!read.ok) {
      return { ok: false, state: null, reason: read.reason, stats: emptyStats(), items: [] };
    }
    return {
      ok: true,
      state: read.state,
      reason: read.reason,
      stats: statsFor(read.state),
      items: read.state.items,
    };
  }

  /**
   * addToQueue({ state, ids, tag, source, at }) -> core addItems result.
   *
   * Adds status ids to the shared queue under one tag, attributing them to the
   * `source` handle. `at` is the caller's clock.
   */
  function addToQueue(input) {
    const opts = isPlainObject(input) ? input : {};
    if (!generalQueue) {
      return { ok: false, queue: null, added: 0, duplicates: 0, overflow: 0, reason: NO_CORE, index: null };
    }
    return generalQueue.addItems(opts.state, {
      ids: opts.ids,
      tag: opts.tag,
      at: opts.at,
      source: opts.source,
    });
  }

  /**
   * pullForPlan({ state, tag, excludeIds }) -> { ok, ids, items, excluded, filtered, reason }
   *
   * Selects queue entries for an account, skipping ids it already holds
   * (`excludeIds`, typically the active profile's Library ids). The returned
   * `ids` are what the Plan workspace textarea receives. Pulling never mutates
   * the queue.
   */
  function pullForPlan(input) {
    const opts = isPlainObject(input) ? input : {};
    if (!generalQueue) {
      return { ok: false, ids: [], items: [], excluded: 0, filtered: 0, reason: NO_CORE };
    }
    const result = generalQueue.pullItems(opts.state, {
      tag: opts.tag,
      excludeIds: opts.excludeIds,
    });
    if (!result.ok) {
      return { ok: false, ids: [], items: [], excluded: 0, filtered: 0, reason: result.reason };
    }
    return {
      ok: true,
      ids: result.items.map((item) => item.statusId),
      items: result.items,
      excluded: result.excluded,
      filtered: result.filtered,
      reason: OK,
    };
  }

  /**
   * mergeImport({ state, imported, at }) -> core importMerge result.
   *
   * Merges a parsed imported queue into the local one; local ids win.
   */
  function mergeImport(input) {
    const opts = isPlainObject(input) ? input : {};
    if (!generalQueue) {
      return { ok: false, queue: null, merged: 0, duplicates: 0, overflow: 0, reason: NO_CORE, index: null };
    }
    return generalQueue.importMerge(opts.state, opts.imported, { at: opts.at });
  }

  /** exportText(state) -> { ok, text, reason } for the download. */
  function exportText(state) {
    if (!generalQueue) return { ok: false, text: null, reason: NO_CORE };
    const exported = generalQueue.exportQueue(state);
    if (!exported.ok) return { ok: false, text: null, reason: exported.reason };
    return { ok: true, text: JSON.stringify(exported.value, null, 2), reason: OK };
  }

  /** parseImport(text) -> { ok, queue, reason } for a pasted export. */
  function parseImport(text) {
    if (!generalQueue) return { ok: false, queue: null, reason: NO_CORE };
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_IMPORT_TEXT) {
      return { ok: false, queue: null, reason: INVALID_TEXT };
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      return { ok: false, queue: null, reason: INVALID_JSON };
    }
    const queue = generalQueue.parseQueue(parsed);
    if (queue === null) return { ok: false, queue: null, reason: CORRUPT };
    return { ok: true, queue, reason: OK };
  }

  /**
   * stagger(handles, stepDays) -> core staggerOffsets result.
   *
   * Cross-account scheduling guidance: the account at position i is planned
   * `i * stepDays` days after the first. Read-only; it changes no schedule.
   */
  function stagger(handles, stepDays) {
    if (!generalQueue) return { ok: false, offsets: [], reason: NO_CORE, index: null };
    return generalQueue.staggerOffsets(handles, stepDays);
  }

  return {
    OK,
    EMPTY,
    CORRUPT,
    NO_CORE,
    INVALID_INPUT,
    INVALID_TEXT,
    INVALID_JSON,
    STORE_KEY,
    MAX_IMPORT_TEXT,
    storeKey,
    readState,
    buildQueueState,
    addToQueue,
    pullForPlan,
    mergeImport,
    exportText,
    parseImport,
    stagger,
  };
});
