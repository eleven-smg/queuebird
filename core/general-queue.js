'use strict';

/**
 * Shared General Queue (rebuild Stage 5 / REMAINING-WORK section 7).
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The General Queue is a single browser-wide record shared by every profile.
 * Any account can add posts to it (tagged `all` / `niche` / `longform`) and any
 * account can pull from it, skipping posts it already holds. Pulling copies; it
 * never removes — the same post can be scheduled on several accounts at
 * different times, and each account's own pool tracks what it has posted.
 *
 * Safety:
 * - Strict parsing: a malformed record is refused whole, never repaired.
 * - Explicit `at` for timestamps; this module never reads the clock.
 * - Hard cap MAX_ITEMS; adding beyond it reports `overflow` and never exceeds.
 * - Dedupe by statusId on add and on merge; duplicates are counted, not stored.
 * - Frozen outputs: callers can never mutate the queue through a result.
 */

const VERSION = 1;
const MAX_ITEMS = 2000;
const TAGS = Object.freeze(['all', 'niche', 'longform']);
/** Pull-filter wildcard. Not a storable tag; `all` is a real tag. */
const ANY_TAG = 'any';
const STATUS_ID = /^\d{1,25}$/;
const HANDLE = /^[a-z0-9_]{1,15}$/;
const DEFAULT_STEP_DAYS = 7;
const MAX_STEP_DAYS = 365;

const INVALID_QUEUE = 'invalid-queue';
const INVALID_ITEMS = 'invalid-items';
const INVALID_ID = 'invalid-id';
const INVALID_TAG = 'invalid-tag';
const INVALID_AT = 'invalid-at';
const INVALID_SOURCE = 'invalid-source';
const INVALID_SAVED_AT = 'invalid-saved-at';
const DUPLICATE_ID = 'duplicate-id';
const INVALID_HANDLES = 'invalid-handles';
const INVALID_STEP = 'invalid-step';
const INVALID_TEXT = 'invalid-text';
const INVALID_JSON = 'invalid-json';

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

function isTimestamp(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function normalizeHandle(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/^@/, '').toLowerCase();
  if (name.length === 0 || name.length > 15) return null;
  if (!HANDLE.test(name)) return null;
  return name;
}

function freezeItem(item) {
  return Object.freeze({
    statusId: item.statusId,
    tag: item.tag,
    addedAt: item.addedAt,
    source: item.source,
  });
}

function emptyQueue() {
  return { version: VERSION, items: [], savedAt: null };
}

/**
 * normalizeItem(value) -> item | null
 *
 * A well-formed queue entry, or null for anything else. `addedAt` and `source`
 * are nullable; `tag` must be one of TAGS.
 */
function normalizeItem(value) {
  if (!isPlainObject(value)) return null;
  let statusId;
  let tag;
  let addedAt;
  let source;
  try {
    statusId = value.statusId;
    tag = value.tag;
    addedAt = value.addedAt;
    source = value.source;
  } catch (_) {
    return null;
  }
  if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) return null;
  if (typeof tag !== 'string' || TAGS.indexOf(tag) < 0) return null;
  if (addedAt !== null && addedAt !== undefined && !isTimestamp(addedAt)) return null;
  if (source !== null && source !== undefined) {
    const name = normalizeHandle(source);
    if (name === null) return null;
    source = name;
  } else {
    source = null;
  }
  return {
    statusId,
    tag,
    addedAt: addedAt === undefined ? null : addedAt,
    source,
  };
}

/**
 * parseQueue(value) -> queue | null
 *
 * Strict: a stored queue that does not match the shape is refused whole rather
 * than partially repaired. Duplicate statusIds inside one record are corrupt.
 */
function parseQueue(value) {
  if (!isPlainObject(value)) return null;
  let version;
  let items;
  let savedAt;
  try {
    version = value.version;
    items = value.items;
    savedAt = value.savedAt;
  } catch (_) {
    return null;
  }
  if (version !== VERSION) return null;
  if (!Array.isArray(items) || items.length > MAX_ITEMS) return null;
  if (savedAt !== null && savedAt !== undefined && !isTimestamp(savedAt)) return null;

  const seen = new Set();
  const normalized = [];
  for (const raw of items) {
    const item = normalizeItem(raw);
    if (item === null) return null;
    if (seen.has(item.statusId)) return null;
    seen.add(item.statusId);
    normalized.push(freezeItem(item));
  }
  return Object.freeze({
    version: VERSION,
    items: Object.freeze(normalized),
    savedAt: savedAt === undefined ? null : savedAt,
  });
}

function refuse(reason, index) {
  return {
    ok: false,
    queue: null,
    added: 0,
    duplicates: 0,
    overflow: 0,
    reason,
    index: index === undefined ? null : index,
  };
}

/**
 * addItems(queue, { ids, tag, at, source }) -> result
 *
 * Adds status ids to the queue under one tag. `at` is required (the caller's
 * clock, never this module's); `source` is an optional provenance handle.
 * Existing ids and ids repeated within `ids` are counted as duplicates and
 * skipped. Adding beyond MAX_ITEMS never exceeds the cap; the surplus is
 * counted as `overflow`. A malformed id or tag fails the whole call.
 */
function addItems(queue, options) {
  const opts = isRecord(options) ? options : {};
  let parsed;
  if (queue === null || queue === undefined) {
    parsed = emptyQueue();
  } else {
    parsed = parseQueue(queue);
    if (parsed === null) return refuse(INVALID_QUEUE);
  }

  const tag = opts.tag;
  if (typeof tag !== 'string' || TAGS.indexOf(tag) < 0) return refuse(INVALID_TAG);

  const at = opts.at;
  if (!isTimestamp(at)) return refuse(INVALID_AT);

  let source = null;
  if (opts.source !== undefined && opts.source !== null) {
    source = normalizeHandle(opts.source);
    if (source === null) return refuse(INVALID_SOURCE);
  }

  const ids = opts.ids;
  if (!Array.isArray(ids)) return refuse(INVALID_ITEMS);

  const existing = new Set(parsed.items.map((item) => item.statusId));
  const seen = new Set();
  const added = [];
  let duplicates = 0;
  let overflow = 0;

  for (let i = 0; i < ids.length; i += 1) {
    const raw = ids[i];
    if (typeof raw !== 'string' || !STATUS_ID.test(raw.trim())) {
      return refuse(INVALID_ID, i);
    }
    const id = raw.trim();
    if (existing.has(id) || seen.has(id)) {
      duplicates += 1;
      continue;
    }
    if (parsed.items.length + added.length >= MAX_ITEMS) {
      overflow += 1;
      continue;
    }
    seen.add(id);
    added.push(freezeItem({ statusId: id, tag, addedAt: at, source }));
  }

  const items = parsed.items.concat(added);
  return {
    ok: true,
    queue: Object.freeze({
      version: VERSION,
      items: Object.freeze(items),
      savedAt: at,
    }),
    added: added.length,
    duplicates,
    overflow,
    reason: null,
    index: null,
  };
}

/**
 * pullItems(queue, { tag, excludeIds }) -> result
 *
 * Selects queue entries for an account. `tag` is ANY_TAG (every entry) or one
 * of TAGS. `excludeIds` lists ids the receiving account already holds (already
 * posted or queued) so they are skipped. Pulling never mutates the queue.
 */
function pullItems(queue, options) {
  const opts = isRecord(options) ? options : {};
  const parsed = parseQueue(queue);
  if (parsed === null) {
    return { ok: false, items: [], excluded: 0, filtered: 0, reason: INVALID_QUEUE, index: null };
  }

  const tag = opts.tag;
  if (tag !== ANY_TAG && (typeof tag !== 'string' || TAGS.indexOf(tag) < 0)) {
    return { ok: false, items: [], excluded: 0, filtered: 0, reason: INVALID_TAG, index: null };
  }

  let exclude = new Set();
  if (opts.excludeIds !== undefined && opts.excludeIds !== null) {
    if (!Array.isArray(opts.excludeIds)) {
      return { ok: false, items: [], excluded: 0, filtered: 0, reason: INVALID_ITEMS, index: null };
    }
    for (let i = 0; i < opts.excludeIds.length; i += 1) {
      const raw = opts.excludeIds[i];
      if (typeof raw !== 'string' || !STATUS_ID.test(raw.trim())) {
        return { ok: false, items: [], excluded: 0, filtered: 0, reason: INVALID_ID, index: i };
      }
      exclude.add(raw.trim());
    }
  }

  const items = [];
  let excluded = 0;
  let filtered = 0;
  for (const item of parsed.items) {
    if (exclude.has(item.statusId)) {
      excluded += 1;
      continue;
    }
    if (tag !== ANY_TAG && item.tag !== tag) {
      filtered += 1;
      continue;
    }
    items.push(freezeItem(item));
  }
  return { ok: true, items, excluded, filtered, reason: null, index: null };
}

/**
 * exportQueue(queue) -> { ok, value, reason }
 *
 * A JSON-ready deep copy of a valid queue, for downloading and for import on
 * another browser. A malformed queue is refused, never exported half-built.
 */
function exportQueue(queue) {
  const parsed = parseQueue(queue);
  if (parsed === null) return { ok: false, value: null, reason: INVALID_QUEUE };
  return {
    ok: true,
    value: {
      version: VERSION,
      items: parsed.items.map((item) => ({
        statusId: item.statusId,
        tag: item.tag,
        addedAt: item.addedAt,
        source: item.source,
      })),
      savedAt: parsed.savedAt,
    },
    reason: null,
  };
}

/**
 * importMerge(local, incoming, options) -> result
 *
 * Merges an imported queue into the local one. Existing local ids win; incoming
 * duplicates are counted and skipped; the cap is never exceeded (surplus is
 * `overflow`). `options.at` sets the merged record's savedAt when given.
 */
function importMerge(local, incoming, options) {
  const opts = isRecord(options) ? options : {};
  const localQueue = parseQueue(local);
  if (localQueue === null) {
    return { ok: false, queue: null, merged: 0, duplicates: 0, overflow: 0, reason: INVALID_QUEUE, index: null };
  }
  const incomingQueue = parseQueue(incoming);
  if (incomingQueue === null) {
    return { ok: false, queue: null, merged: 0, duplicates: 0, overflow: 0, reason: INVALID_QUEUE, index: null };
  }

  let savedAt = localQueue.savedAt;
  if (opts.at !== undefined) {
    if (!isTimestamp(opts.at)) {
      return { ok: false, queue: null, merged: 0, duplicates: 0, overflow: 0, reason: INVALID_AT, index: null };
    }
    savedAt = opts.at;
  }

  const existing = new Set(localQueue.items.map((item) => item.statusId));
  const added = [];
  let duplicates = 0;
  let overflow = 0;
  for (const item of incomingQueue.items) {
    if (existing.has(item.statusId)) {
      duplicates += 1;
      continue;
    }
    if (localQueue.items.length + added.length >= MAX_ITEMS) {
      overflow += 1;
      continue;
    }
    existing.add(item.statusId);
    added.push(item);
  }

  const items = localQueue.items.concat(added);
  return {
    ok: true,
    queue: Object.freeze({
      version: VERSION,
      items: Object.freeze(items),
      savedAt,
    }),
    merged: added.length,
    duplicates,
    overflow,
    reason: null,
    index: null,
  };
}

/**
 * staggerOffsets(handles, stepDays) -> { ok, offsets, reason }
 *
 * Cross-account staggering: the account at position i in the scheduling order
 * is planned `i * stepDays` days after the first. `stepDays` defaults to
 * DEFAULT_STEP_DAYS and is bounded by MAX_STEP_DAYS. Handles are normalized; a
 * malformed handle fails the whole call.
 */
function staggerOffsets(handles, stepDays) {
  if (!Array.isArray(handles)) {
    return { ok: false, offsets: [], reason: INVALID_HANDLES, index: null };
  }
  let step = DEFAULT_STEP_DAYS;
  if (stepDays !== undefined && stepDays !== null) {
    if (!Number.isSafeInteger(stepDays) || stepDays < 1 || stepDays > MAX_STEP_DAYS) {
      return { ok: false, offsets: [], reason: INVALID_STEP, index: null };
    }
    step = stepDays;
  }

  const offsets = [];
  for (let i = 0; i < handles.length; i += 1) {
    const name = normalizeHandle(handles[i]);
    if (name === null) return { ok: false, offsets: [], reason: INVALID_HANDLES, index: i };
    offsets.push(Object.freeze({ handle: name, position: i, offsetDays: i * step }));
  }
  return { ok: true, offsets: Object.freeze(offsets), reason: null, index: null };
}

module.exports = {
  VERSION,
  MAX_ITEMS,
  TAGS,
  ANY_TAG,
  DEFAULT_STEP_DAYS,
  MAX_STEP_DAYS,
  emptyQueue,
  parseQueue,
  normalizeItem,
  normalizeHandle,
  addItems,
  pullItems,
  exportQueue,
  importMerge,
  staggerOffsets,
  INVALID_QUEUE,
  INVALID_ITEMS,
  INVALID_ID,
  INVALID_TAG,
  INVALID_AT,
  INVALID_SOURCE,
  INVALID_HANDLES,
  INVALID_STEP,
};
