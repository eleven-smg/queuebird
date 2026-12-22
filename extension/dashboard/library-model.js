(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../core/url.js'),
      require('../../core/availability.js'),
      require('../../core/queue.js'),
      require('../../core/wrapper.js')
    );
  } else {
    root.QueuebirdLibraryModel = factory(
      root.QueuebirdCore.url,
      root.QueuebirdCore.availability,
      root.QueuebirdCore.queue,
      root.QueuebirdCore.wrapper
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (url, availability, queue, wrapper) {
  'use strict';

  /**
   * Library view model.
   *
   * Turns the raw observations from `core/harvest.js` into stored library
   * items, and renders the stored library for the Library workspace. URLs are
   * parsed by `core/url.js`, availability by `core/availability.js`, wrappers
   * resolved by `core/wrapper.js` and duplicates by `core/queue.js`; this
   * module only composes them.
   *
   * Storage value:
   *   { version: 1, handle, capturedAt, harvest: { found, duplicates,
   *     unresolved }, items: [{ statusId, author, url, text, media,
   *     availability, used, thumb, wrapperOf }] }
   *
   * A quote or repost wrapper is stored AS the original post it embeds (so
   * Plan, Post Now and Schedule all automatically link the original), with
   * `wrapperOf: { id, author }` keeping the wrapper's own identity for
   * display. `wrapperOf` is optional; a malformed one degrades to absent, and
   * books written before the field existed still read.
   *
   * No clock, network or randomness: the caller passes `now`. Nothing here
   * writes, posts or follows.
   */

  const VERSION = 1;
  const MAX_ITEMS = 500;
  const MAX_TEXT = 2000;
  const MAX_THUMB = 500;
  const STATUS_ID = /^\d{1,25}$/;
  const MEDIA = new Set(['video', 'photo']);
  const AVAILABILITY = new Set(['available', 'unavailable', 'unknown']);

  const OK = 'ok';
  const EMPTY = 'empty';
  const CORRUPT = 'corrupt';

  const OK_REASON = 'ok';
  const CORRUPT_LIBRARY = 'corrupt-library';
  const INVALID_INPUT = 'invalid-input';
  const INVALID_OBSERVATIONS = 'invalid-observations';
  const INVALID_NOW = 'invalid-now';
  const INVALID_HANDLE = 'invalid-handle';
  const LIBRARY_FULL = 'library-full';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function own(record, field) {
    try {
      return Object.prototype.hasOwnProperty.call(record, field);
    } catch (_) {
      return false;
    }
  }

  function textField(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  }

  function libraryKey(handle) {
    const name = textField(handle);
    return name === null ? null : 'library:' + name.replace(/^@/, '').toLowerCase();
  }

  function emptyLibrary(handle) {
    const name = textField(handle);
    return {
      version: VERSION,
      handle: name === null ? null : name.replace(/^@/, '').toLowerCase(),
      capturedAt: null,
      harvest: { found: 0, duplicates: 0, unresolved: 0 },
      items: [],
    };
  }

  function normalizeItem(value) {
    if (!isRecord(value)) return null;
    let statusId;
    let author;
    let link;
    let text;
    let media;
    let state;
    let used;
    let thumb;
    let wrapperOf;
    try {
      statusId = value.statusId;
      author = value.author;
      link = value.url;
      text = value.text;
      media = value.media;
      state = value.availability;
      used = value.used;
      thumb = value.thumb;
      wrapperOf = value.wrapperOf;
    } catch (_) {
      return null;
    }

    if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) return null;
    if (author !== null && (typeof author !== 'string' || author.length > 15)) return null;
    if (typeof link !== 'string' || link.length === 0 || link.length > 300) return null;
    if (typeof text !== 'string' || text.length > MAX_TEXT) return null;
    if (media !== null && !MEDIA.has(media)) return null;
    if (!AVAILABILITY.has(state)) return null;
    if (typeof used !== 'boolean') return null;
    // The thumbnail is cosmetic: a missing or malformed one degrades to null
    // instead of failing the whole library on parse.
    if (
      typeof thumb !== 'string' ||
      thumb.length === 0 ||
      thumb.length > MAX_THUMB ||
      !/^https:\/\//i.test(thumb)
    ) {
      thumb = null;
    }
    // Wrapper provenance is display-only: a malformed one degrades to absent
    // the same way, so old books and damaged fields never block a read.
    wrapperOf = normalizeWrapperOf(wrapperOf);

    return {
      statusId,
      author,
      url: link,
      text,
      media,
      availability: state,
      used,
      thumb,
      wrapperOf,
    };
  }

  /** wrapperOf: { id, author } — the wrapper a stored item was resolved from. */
  function normalizeWrapperOf(value) {
    if (value === undefined || value === null) return null;
    if (!isRecord(value)) return null;
    let id;
    let author;
    try {
      id = value.id;
      author = value.author;
    } catch (_) {
      return null;
    }
    if (typeof id !== 'string' || !STATUS_ID.test(id)) return null;
    if (author !== null && (typeof author !== 'string' || author.length > 15)) return null;
    return { id, author };
  }

  /**
   * parseLibrary(value) -> library | null
   *
   * Strict: a stored library that does not match the shape is refused as a
   * whole rather than partially repaired.
   */
  function parseLibrary(value) {
    if (!isRecord(value)) return null;
    let version;
    let handle;
    let capturedAt;
    let harvest;
    let items;
    try {
      version = value.version;
      handle = value.handle;
      capturedAt = value.capturedAt;
      harvest = value.harvest;
      items = value.items;
    } catch (_) {
      return null;
    }

    if (version !== VERSION) return null;
    if (typeof handle !== 'string' || !/^[a-z0-9_]{1,15}$/.test(handle)) return null;
    if (capturedAt !== null && !(typeof capturedAt === 'number' && Number.isFinite(capturedAt))) {
      return null;
    }
    if (!isRecord(harvest)) return null;
    for (const field of ['found', 'duplicates', 'unresolved']) {
      let count;
      try {
        count = harvest[field];
      } catch (_) {
        return null;
      }
      if (!Number.isSafeInteger(count) || count < 0) return null;
    }
    if (!Array.isArray(items) || items.length > MAX_ITEMS) return null;

    const normalized = [];
    for (const item of items) {
      const clean = normalizeItem(item);
      if (clean === null) return null;
      normalized.push(clean);
    }

    return {
      version: VERSION,
      handle,
      capturedAt,
      harvest: {
        found: harvest.found,
        duplicates: harvest.duplicates,
        unresolved: harvest.unresolved,
      },
      items: normalized,
    };
  }

  function observationHref(value) {
    if (!isRecord(value)) return null;
    let href;
    try {
      href = value.href;
    } catch (_) {
      return null;
    }
    if (typeof href !== 'string' || href.length === 0 || href.length > 300) return null;
    if (href.startsWith('https://')) return href;
    if (href.startsWith('/')) return 'https://x.com' + href;
    return null;
  }

  function observationText(value) {
    try {
      const text = value.text;
      return typeof text === 'string' ? text.trim().slice(0, MAX_TEXT) : '';
    } catch (_) {
      return '';
    }
  }

  function observationMedia(value) {
    let video;
    let photo;
    try {
      video = value.hasVideo === true;
      photo = value.hasPhoto === true;
    } catch (_) {
      return null;
    }
    if (video) return 'video';
    if (photo) return 'photo';
    return null;
  }

  /** Rendered photo URL from an observation, or null. Cosmetic only. */
  function observationThumb(value) {
    let src;
    try {
      src = value.photoSrc;
    } catch (_) {
      return null;
    }
    if (typeof src !== 'string') return null;
    const trimmed = src.trim();
    if (!/^https:\/\//i.test(trimmed) || trimmed.length > MAX_THUMB) return null;
    return trimmed;
  }

  /** Raw embedded status hrefs from a wrapper-aware observation, or []. */
  function observationEmbedHrefs(value) {
    let embedHrefs;
    try {
      embedHrefs = value.embedHrefs;
    } catch (_) {
      return [];
    }
    if (!Array.isArray(embedHrefs)) return [];
    const clean = [];
    for (const href of embedHrefs) {
      if (typeof href !== 'string' || href.length === 0 || href.length > 300) continue;
      clean.push(href);
      if (clean.length >= 8) break;
    }
    return clean;
  }

  /**
   * wrapperOutcome({ parsed, observation }) ->
   *   { statusId, author, url, wrapperOf }
   *
   * A quote or repost is stored as the original post it embeds, so Plan, Post
   * Now and Schedule all automatically link the original; the wrapper's own
   * identity is kept as `wrapperOf` provenance for display. A native post (or
   * an ambiguous embed) keeps its own identity and carries no provenance.
   */
  function wrapperOutcome(parsed, observation) {
    const fallback = { statusId: parsed.id, author: parsed.author, url: parsed.canonical, wrapperOf: null };
    if (!wrapper || typeof wrapper.resolveWrapper !== 'function') return fallback;
    const embedHrefs = observationEmbedHrefs(observation);
    if (embedHrefs.length === 0) return fallback;
    let resolved;
    try {
      resolved = wrapper.resolveWrapper({ ownId: parsed.id, embedHrefs });
    } catch (_) {
      return fallback;
    }
    if (!resolved || resolved.id === parsed.id) return fallback;
    const author = resolved.author || parsed.author;
    let link;
    try {
      link = wrapper.statusUrl({ id: resolved.id, author });
    } catch (_) {
      return fallback;
    }
    if (link === null) return fallback;
    return {
      statusId: resolved.id,
      author,
      url: link,
      wrapperOf: { id: parsed.id, author: parsed.author },
    };
  }

  /**
   * mergeHarvest({ record, observations, handle, now }) ->
   *   { ok, value, added, duplicates, unresolved, truncated, reason }
   *
   * `record` is the current stored library or null for a fresh one. Duplicates
   * are matched by status id across the existing library and the new batch. A
   * corrupt stored library is refused, never overwritten.
   */
  function mergeHarvest(source) {
    if (!isRecord(source)) {
      return { ok: false, value: null, added: 0, duplicates: 0, unresolved: 0, truncated: false, reason: INVALID_INPUT };
    }

    let observations;
    let handle;
    let now;
    let record;
    try {
      observations = source.observations;
      handle = source.handle;
      now = source.now;
      record = source.record;
    } catch (_) {
      return { ok: false, value: null, added: 0, duplicates: 0, unresolved: 0, truncated: false, reason: INVALID_INPUT };
    }

    if (!Array.isArray(observations)) {
      return { ok: false, value: null, added: 0, duplicates: 0, unresolved: 0, truncated: false, reason: INVALID_OBSERVATIONS };
    }
    if (typeof now !== 'number' || !Number.isFinite(now) || now <= 0) {
      return { ok: false, value: null, added: 0, duplicates: 0, unresolved: 0, truncated: false, reason: INVALID_NOW };
    }

    const name = textField(handle);
    if (name === null || !/^[a-z0-9_]{1,15}$/.test(name.replace(/^@/, '').toLowerCase())) {
      return { ok: false, value: null, added: 0, duplicates: 0, unresolved: 0, truncated: false, reason: INVALID_HANDLE };
    }
    const normalizedHandle = name.replace(/^@/, '').toLowerCase();

    let base;
    if (record === null || record === undefined) {
      base = emptyLibrary(normalizedHandle);
    } else {
      base = parseLibrary(record);
      if (base === null) {
        return { ok: false, value: null, added: 0, duplicates: 0, unresolved: 0, truncated: false, reason: CORRUPT_LIBRARY };
      }
      if (base.handle !== normalizedHandle) {
        return { ok: false, value: null, added: 0, duplicates: 0, unresolved: 0, truncated: false, reason: INVALID_HANDLE };
      }
    }

    const items = base.items.slice();
    const seen = new Set(items.map((item) => item.statusId));
    let added = 0;
    let duplicates = 0;
    let unresolved = 0;
    let truncated = false;

    for (const observation of observations) {
      const href = observationHref(observation);
      if (href === null) {
        unresolved += 1;
        continue;
      }
      const parsed = url.parseStatusUrl(href);
      if (!parsed.ok) {
        unresolved += 1;
        continue;
      }
      const media = observationMedia(observation);
      const text = observationText(observation);
      const outcome = wrapperOutcome(parsed, observation);
      // Duplicate check is on the resolved original, so a quote wrapper whose
      // original is already stored is skipped instead of stored twice.
      if (seen.has(outcome.statusId)) {
        duplicates += 1;
        continue;
      }
      if (items.length >= MAX_ITEMS) {
        truncated = true;
        break;
      }
      const verdict = availability.classify({
        media: media !== null,
        text,
        provider: 'dom',
        statusId: outcome.statusId,
      });

      items.push({
        statusId: outcome.statusId,
        author: outcome.author,
        url: outcome.url,
        text,
        media,
        availability: verdict.state,
        used: false,
        thumb: observationThumb(observation),
        wrapperOf: outcome.wrapperOf,
      });
      seen.add(outcome.statusId);
      added += 1;
    }

    return {
      ok: true,
      value: {
        version: VERSION,
        handle: normalizedHandle,
        capturedAt: now,
        harvest: {
          found: observations.length,
          duplicates,
          unresolved,
        },
        items,
      },
      added,
      duplicates,
      unresolved,
      truncated,
      reason: truncated ? LIBRARY_FULL : OK_REASON,
    };
  }

  /**
   * buildLibraryState({ record, handle }) ->
   *   { state, items, stats, capturedAt, harvest, reason }
   */
  function buildLibraryState(source) {
    const input = isRecord(source) ? source : {};
    let record;
    let handle;
    try {
      record = input.record;
      handle = input.handle;
    } catch (_) {
      record = null;
      handle = null;
    }

    if (record === null || record === undefined) {
      return {
        state: EMPTY,
        items: [],
        stats: { collected: 0, available: 0, unavailable: 0, unknown: 0, used: 0, unused: 0 },
        capturedAt: null,
        harvest: { found: 0, duplicates: 0, unresolved: 0 },
        handle: textField(handle),
        reason: EMPTY,
      };
    }

    const parsed = parseLibrary(record);
    if (parsed === null) {
      return {
        state: CORRUPT,
        items: [],
        stats: { collected: 0, available: 0, unavailable: 0, unknown: 0, used: 0, unused: 0 },
        capturedAt: null,
        harvest: { found: 0, duplicates: 0, unresolved: 0 },
        handle: textField(handle),
        reason: CORRUPT_LIBRARY,
      };
    }

    const stats = {
      collected: parsed.items.length,
      available: 0,
      unavailable: 0,
      unknown: 0,
      used: 0,
      unused: 0,
    };
    for (const item of parsed.items) {
      if (item.availability === 'available') stats.available += 1;
      else if (item.availability === 'unavailable') stats.unavailable += 1;
      else stats.unknown += 1;
      if (item.used) stats.used += 1;
      else stats.unused += 1;
    }

    return {
      state: OK,
      items: parsed.items,
      stats,
      capturedAt: parsed.capturedAt,
      harvest: parsed.harvest,
      handle: parsed.handle,
      reason: OK_REASON,
    };
  }

  /**
   * availableIds(state) -> string[]
   *
   * Ids the Plan workspace may offer: not known-dead and not already used.
   * Availability stays advisory; the plan still re-checks it.
   */
  function availableIds(state) {
    if (!isRecord(state) || !Array.isArray(state.items)) return [];
    const ids = [];
    for (const item of state.items) {
      if (!isRecord(item)) continue;
      let statusId;
      let verdict;
      let used;
      try {
        statusId = item.statusId;
        verdict = item.availability;
        used = item.used;
      } catch (_) {
        continue;
      }
      if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) continue;
      if (verdict === 'unavailable' || used === true) continue;
      ids.push(statusId);
    }
    return ids;
  }

  /** Ids already collected, used by the duplicate counter in tests. */
  function itemIds(record) {
    const parsed = parseLibrary(record);
    return parsed === null ? [] : parsed.items.map((item) => item.statusId);
  }

  const FILTER_AVAILABILITY = new Set(['all', 'available', 'unavailable', 'unknown']);
  const FILTER_MEDIA = new Set(['all', 'video', 'photo', 'none']);
  const FILTER_USED = new Set(['all', 'used', 'unused']);
  const INVALID_FILTER = 'invalid-filter';

  function filterValue(value, allowed, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value !== 'string') return null;
    const normalized = value.trim().toLowerCase();
    if (normalized.length === 0) return fallback;
    return allowed.has(normalized) ? normalized : null;
  }

  /**
   * filterItems(items, { availability, media, used, query }) ->
   *   { ok, items, reason }
   *
   * Pure and lenient about missing fields: an absent filter means "all". A
   * supplied but unknown value is refused rather than silently ignored, so a
   * typo cannot look like an empty library.
   */
  function filterItems(items, filter) {
    if (!Array.isArray(items)) {
      return { ok: false, items: [], reason: INVALID_INPUT };
    }
    const input = isRecord(filter) ? filter : {};

    let availability;
    let media;
    let used;
    let query;
    try {
      availability = filterValue(input.availability, FILTER_AVAILABILITY, 'all');
      media = filterValue(input.media, FILTER_MEDIA, 'all');
      used = filterValue(input.used, FILTER_USED, 'all');
      query = input.query;
    } catch (_) {
      return { ok: false, items: [], reason: INVALID_FILTER };
    }

    if (availability === null || media === null || used === null) {
      return { ok: false, items: [], reason: INVALID_FILTER };
    }
    if (query === undefined || query === null) {
      query = '';
    }
    if (typeof query !== 'string') {
      return { ok: false, items: [], reason: INVALID_FILTER };
    }
    const needle = query.trim().toLowerCase();

    const kept = [];
    for (const item of items) {
      const clean = normalizeItem(item);
      if (clean === null) continue;
      if (availability !== 'all' && clean.availability !== availability) continue;
      if (media !== 'all') {
        if (media === 'none' ? clean.media !== null : clean.media !== media) continue;
      }
      if (used !== 'all') {
        if (used === 'used' ? clean.used !== true : clean.used !== false) continue;
      }
      if (needle.length > 0) {
        const haystack = [
          clean.statusId,
          clean.author === null ? '' : clean.author,
          clean.wrapperOf === null ? '' : clean.wrapperOf.id,
          clean.wrapperOf === null || clean.wrapperOf.author === null ? '' : clean.wrapperOf.author,
          clean.text,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) continue;
      }
      kept.push(clean);
    }

    return { ok: true, items: kept, reason: OK_REASON };
  }

  function copyWithItems(record, items) {
    return {
      version: VERSION,
      handle: record.handle,
      capturedAt: record.capturedAt,
      harvest: {
        found: record.harvest.found,
        duplicates: record.harvest.duplicates,
        unresolved: record.harvest.unresolved,
      },
      items,
    };
  }

  /**
   * setUsed(record, statusId, used) -> { ok, value, reason }
   *
   * Returns a new record; the input is never modified. A corrupt record or an
   * unknown id is refused.
   */
  function setUsed(record, statusId, used) {
    const parsed = parseLibrary(record);
    if (parsed === null) return { ok: false, value: null, reason: CORRUPT_LIBRARY };
    if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) {
      return { ok: false, value: null, reason: INVALID_INPUT };
    }
    if (typeof used !== 'boolean') {
      return { ok: false, value: null, reason: INVALID_INPUT };
    }
    let found = false;
    const items = parsed.items.map((item) => {
      if (item.statusId !== statusId) return item;
      found = true;
      return { ...item, used };
    });
    if (!found) return { ok: false, value: null, reason: 'not-found' };
    return { ok: true, value: copyWithItems(parsed, items), reason: OK_REASON };
  }

  /** removeItem(record, statusId) -> { ok, value, reason } */
  function removeItem(record, statusId) {
    const parsed = parseLibrary(record);
    if (parsed === null) return { ok: false, value: null, reason: CORRUPT_LIBRARY };
    if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) {
      return { ok: false, value: null, reason: INVALID_INPUT };
    }
    const items = parsed.items.filter((item) => item.statusId !== statusId);
    if (items.length === parsed.items.length) {
      return { ok: false, value: null, reason: 'not-found' };
    }
    return { ok: true, value: copyWithItems(parsed, items), reason: OK_REASON };
  }

  return {
    VERSION,
    MAX_ITEMS,
    OK,
    EMPTY,
    CORRUPT,
    CORRUPT_LIBRARY,
    INVALID_INPUT,
    INVALID_OBSERVATIONS,
    INVALID_NOW,
    INVALID_HANDLE,
    LIBRARY_FULL,
    libraryKey,
    emptyLibrary,
    parseLibrary,
    mergeHarvest,
    buildLibraryState,
    availableIds,
    itemIds,
    filterItems,
    setUsed,
    removeItem,
    INVALID_FILTER,
  };
});
