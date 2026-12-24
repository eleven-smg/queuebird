(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/communities.js'));
  } else {
    root.QueuebirdCommunitiesModel = factory(root.QueuebirdCore && root.QueuebirdCore['communities']);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (communities) {
  'use strict';

  /**
   * Communities workspace view model.
   *
   * Pure: no chrome.*, no DOM, no network, no clock. All allocation rules live
   * in `core/communities.js`; this layer only maps stored records and the
   * Library into what the dashboard renders, and turns bad stored data into a
   * visible reason instead of repairing it silently.
   */

  const CORRUPT = 'corrupt-communities';
  const NO_CORE = 'no-core';
  const INVALID_LIBRARY = 'invalid-library';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function handleKey(handle) {
    if (typeof handle !== 'string') return null;
    const name = handle.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(name)) return null;
    return name;
  }

  /** Keys passed to the worker and the router (the worker adds `qb:`). */
  function storeKeys(handle) {
    const name = handleKey(handle);
    if (name === null) return null;
    return {
      state: 'communities:' + name,
      done: 'communities-done:' + name,
    };
  }

  /**
   * readState(record, handle) -> { ok, state, reason }
   *
   * A missing record is an empty state. A present but invalid record is
   * refused (`corrupt-communities`) so the UI can say so instead of letting a
   * later save overwrite it.
   */
  function readState(record, handle) {
    if (!communities) return { ok: false, state: null, reason: NO_CORE };
    if (record === undefined || record === null) {
      return { ok: true, state: communities.emptyState(handle), reason: 'empty' };
    }
    if (!isRecord(record)) return { ok: false, state: null, reason: CORRUPT };
    let version;
    try {
      version = record.version;
    } catch (_) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    if (version !== undefined && version !== 1) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    const parsed = communities.parseState(record);
    if (!parsed.ok) return { ok: false, state: null, reason: CORRUPT };
    return { ok: true, state: parsed.state, reason: 'ok' };
  }

  /**
   * queueFromLibrary(value) -> { ok, queue, reason }
   *
   * The queue for community posting is the same set Plan offers: Library
   * items that are not known-dead and not already used. Each entry keeps the
   * post's URL so the caption can carry its link.
   */
  function queueFromLibrary(value) {
    if (!communities) return { ok: false, queue: [], reason: NO_CORE };
    if (value === null || value === undefined) return { ok: true, queue: [], reason: 'empty' };
    if (!isRecord(value) || !Array.isArray(value.items)) {
      return { ok: false, queue: [], reason: INVALID_LIBRARY };
    }
    const queue = [];
    for (const item of value.items) {
      if (!isRecord(item)) continue;
      if (item.availability === 'unavailable') continue;
      if (item.used === true) continue;
      const id = typeof item.statusId === 'string' ? item.statusId : null;
      if (id === null || !/^[0-9]{1,20}$/.test(id)) continue;
      const url = typeof item.url === 'string' && item.url.length > 0 ? item.url : null;
      queue.push({ id, url });
      if (queue.length >= 5000) break;
    }
    return { ok: true, queue, reason: 'ok' };
  }

  /** summarize(state) -> counts for the workspace stat list. */
  function summarize(state) {
    if (!isRecord(state) || !Array.isArray(state.collections)) {
      return { collections: 0, communities: 0, sessions: 0 };
    }
    let total = 0;
    for (const collection of state.collections) {
      if (isRecord(collection) && Array.isArray(collection.communities)) {
        total += collection.communities.length;
      }
    }
    const sessions = isRecord(state.sessions) ? Object.keys(state.sessions).length : 0;
    return { collections: state.collections.length, communities: total, sessions };
  }

  /** rows(state) -> one flat row per community, for the collections table. */
  function rows(state) {
    if (!isRecord(state) || !Array.isArray(state.collections)) return [];
    const out = [];
    for (const collection of state.collections) {
      if (!isRecord(collection) || !Array.isArray(collection.communities)) continue;
      for (const community of collection.communities) {
        if (!isRecord(community)) continue;
        out.push({
          collection: collection.name,
          id: community.id,
          name: community.name,
          url: community.url,
        });
      }
    }
    return out;
  }

  /**
   * nextSession(state) -> first unused session number (1..12), or null.
   * Purely a convenience for the "Assign" row; the owner can overwrite it.
   */
  function nextSession(state) {
    const used = new Set(
      isRecord(state) && isRecord(state.sessions) ? Object.keys(state.sessions) : []
    );
    for (let n = 1; n <= 12; n += 1) {
      if (!used.has(String(n))) return n;
    }
    return null;
  }

  /** planQueueFor(state, session) -> name of the mapped collection, or null. */
  function collectionForSession(state, session) {
    if (!isRecord(state) || !isRecord(state.sessions)) return null;
    const name = state.sessions[String(Number(session))];
    return typeof name === 'string' && name.length > 0 ? name : null;
  }

  return {
    storeKeys,
    readState,
    queueFromLibrary,
    summarize,
    rows,
    nextSession,
    collectionForSession,
    CORRUPT,
    INVALID_LIBRARY,
    NO_CORE,
  };
});
