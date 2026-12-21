(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/photo-pool.js'));
  } else {
    root.QueuebirdPhotoPoolModel = factory(
      root.QueuebirdCore && root.QueuebirdCore['photo-pool']
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (photoPool) {
  'use strict';

  /**
   * Dashboard view model for the parked photo pool.
   *
   * Pure: no chrome.*, no DOM, no network, no clock. Strict record parsing and
   * the mix arithmetic live in `core/photo-pool.js`; this layer maps stored
   * records to workspace state, turns the Library's photo rows into pool
   * entries, and builds the ordered list `Send available to Plan` hands over.
   */

  const CORRUPT = 'corrupt-photos';
  const NO_CORE = 'no-core';
  const INVALID_HANDLE = 'invalid-handle';
  const INVALID_RATIO = 'invalid-ratio';
  const INVALID_INPUT = 'invalid-input';
  const STATUS_ID = /^\d{1,25}$/;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function handleKey(handle) {
    if (typeof handle !== 'string') return null;
    const name = handle.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(name)) return null;
    return name;
  }

  /** Key passed to the worker and the router (the worker adds `qb:`). */
  function storeKey(handle) {
    const name = handleKey(handle);
    return name === null ? null : 'photos:' + name;
  }

  function emptyState(handle) {
    if (!photoPool) return null;
    const name = handleKey(handle);
    return name === null ? null : photoPool.emptyPool(name);
  }

  /**
   * readState(value, handle) -> { ok, state, reason }
   *
   * A missing record is an empty pool. A present but invalid record, or one
   * belonging to another handle, is refused (`corrupt-photos`) so the
   * dashboard can say so instead of overwriting parked photos.
   */
  function readState(value, handle) {
    if (!photoPool) return { ok: false, state: null, reason: NO_CORE };
    const name = handleKey(handle);
    if (name === null) return { ok: false, state: null, reason: INVALID_HANDLE };
    if (value === undefined || value === null) {
      return { ok: true, state: photoPool.emptyPool(name), reason: 'empty' };
    }
    const parsed = photoPool.parsePool(value);
    if (parsed === null || parsed.handle !== name) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    return { ok: true, state: parsed, reason: 'ok' };
  }

  /** readRatio(input) -> { ok, value, reason } for the ratio input. */
  function readRatio(input) {
    const text = typeof input === 'number' ? String(input) : input;
    if (typeof text !== 'string') return { ok: false, value: null, reason: INVALID_RATIO };
    const trimmed = text.trim();
    if (!/^\d+$/.test(trimmed)) return { ok: false, value: null, reason: INVALID_RATIO };
    const value = Number(trimmed);
    const min = photoPool ? photoPool.MIN_RATIO : 1;
    const max = photoPool ? photoPool.MAX_RATIO : 10;
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      return { ok: false, value: null, reason: INVALID_RATIO };
    }
    return { ok: true, value, reason: 'ok' };
  }

  /**
   * photosFromLibrary(library) -> item[]
   *
   * Library state in, strict photo items out. Non-photo rows are ignored; a
   * malformed row is kept as-is so `core/photo-pool.js` counts it invalid
   * instead of this layer quietly inventing a photo.
   */
  function photosFromLibrary(library) {
    const items =
      library && typeof library === 'object' && Array.isArray(library.items)
        ? library.items
        : [];
    return items.filter((item) => isRecord(item) && item.media === 'photo');
  }

  /** mergeFromLibrary({ record, library, handle, now }) -> core merge result. */
  function mergeFromLibrary(source) {
    if (!photoPool) {
      return {
        ok: false,
        value: null,
        added: 0,
        duplicates: 0,
        invalid: 0,
        truncated: false,
        reason: NO_CORE,
      };
    }
    if (!isRecord(source)) {
      return {
        ok: false,
        value: null,
        added: 0,
        duplicates: 0,
        invalid: 0,
        truncated: false,
        reason: INVALID_INPUT,
      };
    }
    return photoPool.mergePhotos({
      record: source.record === undefined ? null : source.record,
      photos: photosFromLibrary(source.library),
      handle: source.handle,
      now: source.now,
    });
  }

  function linkItems(library) {
    const items =
      library && typeof library === 'object' && Array.isArray(library.items)
        ? library.items
        : [];
    const links = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      let statusId;
      let media;
      let availability;
      let used;
      try {
        statusId = item.statusId;
        media = item.media;
        availability = item.availability;
        used = item.used;
      } catch (_) {
        continue;
      }
      if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) continue;
      if (media === 'photo') continue;
      if (availability === 'unavailable' || used === true) continue;
      links.push(item);
    }
    return links;
  }

  /**
   * composePlan({ library, pool, mixPics, ratio, cursor }) -> {
   *   ok, items, ids, links, mixed, parked, cursor, photoIds, reason
   * }
   *
   * `library` is the parsed Library state, `pool` a parsed photo pool (or
   * null when it is unreadable, which means no photos may be mixed). Links
   * keep their Library order; photos are folded in by `core/photo-pool.js`.
   */
  function composePlan(source) {
    if (!photoPool) {
      return {
        ok: false,
        items: [],
        ids: [],
        links: 0,
        mixed: 0,
        parked: 0,
        cursor: 0,
        photoIds: [],
        reason: NO_CORE,
      };
    }
    if (!isRecord(source)) {
      return {
        ok: false,
        items: [],
        ids: [],
        links: 0,
        mixed: 0,
        parked: 0,
        cursor: 0,
        photoIds: [],
        reason: INVALID_INPUT,
      };
    }

    let library;
    let pool = null;
    let mixPics;
    let ratio;
    let cursor;
    try {
      library = source.library;
      pool = source.pool && isRecord(source.pool) ? source.pool : null;
      mixPics = source.mixPics;
      ratio = source.ratio;
      cursor = source.cursor;
    } catch (_) {
      return {
        ok: false,
        items: [],
        ids: [],
        links: 0,
        mixed: 0,
        parked: 0,
        cursor: 0,
        photoIds: [],
        reason: INVALID_INPUT,
      };
    }

    const links = linkItems(library);
    const photos = pool && Array.isArray(pool.photos) ? pool.photos : [];
    if (typeof mixPics !== 'boolean') mixPics = pool ? pool.mixPics === true : false;
    if (ratio === undefined || ratio === null) {
      ratio = pool && Number.isSafeInteger(pool.mixRatio) ? pool.mixRatio : photoPool.DEFAULT_RATIO;
    }
    if (cursor === undefined || cursor === null) {
      cursor = pool && Number.isSafeInteger(pool.cursor) ? pool.cursor : 0;
    }

    const folded = photoPool.fold({
      links,
      photos,
      mixPics,
      ratio,
      cursor,
    });
    if (!folded.ok) {
      return {
        ok: false,
        items: [],
        ids: [],
        links: links.length,
        mixed: 0,
        parked: 0,
        cursor: 0,
        photoIds: [],
        reason: folded.reason,
      };
    }
    return {
      ok: true,
      items: folded.items,
      ids: folded.items.map((item) => item.statusId),
      links: links.length,
      mixed: folded.mixed,
      parked: folded.parked,
      cursor: folded.cursor,
      photoIds: folded.photoIds,
      reason: folded.reason,
    };
  }

  return {
    CORRUPT,
    NO_CORE,
    INVALID_HANDLE,
    INVALID_RATIO,
    INVALID_INPUT,
    handleKey,
    storeKey,
    emptyState,
    readState,
    readRatio,
    photosFromLibrary,
    mergeFromLibrary,
    composePlan,
  };
});
