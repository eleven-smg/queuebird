'use strict';

/**
 * Structured, bounded audit log.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/log.js" - issue #147).
 *
 * The log is a value: every operation returns a new object and the inputs are
 * never mutated. Entries carry a caller-supplied `at` timestamp and a `seq`
 * assigned by the log, so ordering never depends on a clock read here.
 *
 * The log is bounded. Appending past `limit` drops the oldest entry and counts
 * the drop, which keeps storage bounded without hiding that history was lost.
 * `data` is validated as JSON-safe and size-capped, then cloned and frozen, so
 * a caller cannot mutate the log through a reference it kept.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_LOG = 'invalid-log';
const INVALID_ENTRY = 'invalid-entry';
const INVALID_AT = 'invalid-at';
const INVALID_TYPE = 'invalid-type';
const INVALID_LEVEL = 'invalid-level';
const INVALID_MESSAGE = 'invalid-message';
const INVALID_DATA = 'invalid-data';
const INVALID_FILTER = 'invalid-filter';
const INVALID_LIMIT = 'invalid-limit';
const INVALID_JSON = 'invalid-json';

const LEVELS = Object.freeze(['debug', 'info', 'warn', 'error']);
const DEFAULT_LIMIT = 300;
const MAX_LIMIT = 10000;
const MAX_MESSAGE = 500;
const MAX_DATA = 4096;
const MAX_DEPTH = 5;
const MAX_KEYS = 50;
const TYPE = /^[a-z][a-z0-9-]{0,31}$/;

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

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/** True for a value `JSON.stringify` can represent without losing anything. */
function isJsonValue(value, depth, seen) {
  if (value === null) return true;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return true;
  if (kind === 'number') return Number.isFinite(value);
  if (kind !== 'object') return false;
  if (depth >= MAX_DEPTH || seen.has(value)) return false;

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > MAX_KEYS) return false;
      for (let index = 0; index < value.length; index += 1) {
        if (!isJsonValue(value[index], depth + 1, seen)) return false;
      }
      return true;
    }
    if (!isPlainObject(value)) return false;
    const keys = Object.keys(value);
    if (keys.length > MAX_KEYS) return false;
    for (const key of keys) {
      if (!isJsonValue(value[key], depth + 1, seen)) return false;
    }
    return true;
  } catch (_) {
    return false;
  } finally {
    seen.delete(value);
  }
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

function readData(value) {
  if (value === undefined || value === null) return { ok: true, data: null };
  if (!isJsonValue(value, 0, new Set())) return { ok: false };

  let cloned;
  try {
    cloned = JSON.parse(JSON.stringify(value));
  } catch (_) {
    return { ok: false };
  }
  if (cloned === undefined) return { ok: false };

  let text;
  try {
    text = JSON.stringify(cloned);
  } catch (_) {
    return { ok: false };
  }
  if (typeof text !== 'string' || text.length > MAX_DATA) return { ok: false };
  return { ok: true, data: deepFreeze(cloned) };
}

/** Validates one entry and returns a frozen copy, or `null`. */
function readEntry(value) {
  if (!isPlainObject(value)) return null;

  let at;
  let type;
  let level;
  let message;
  let data;
  let seq;
  try {
    at = value.at;
    type = value.type;
    level = value.level;
    message = value.message;
    data = value.data;
    seq = value.seq;
  } catch (_) {
    return null;
  }

  if (!isCount(at)) return null;
  if (typeof type !== 'string' || !TYPE.test(type)) return null;
  if (typeof level !== 'string' || !LEVELS.includes(level)) return null;
  if (typeof message !== 'string') return null;
  const text = message.trim();
  if (text.length === 0 || text.length > MAX_MESSAGE) return null;

  const read = readData(data);
  if (!read.ok) return null;

  const entry = { at, type, level, message: text, data: read.data };
  if (seq !== undefined) {
    if (!Number.isSafeInteger(seq) || seq < 1) return null;
    entry.seq = seq;
  }
  return deepFreeze(entry);
}

/**
 * Validates a whole log and returns a normalized copy, or `null`.
 *
 * Sequence numbers must be unique, increasing and below `nextSeq`. A log with a
 * gap is accepted; a log that reuses or reorders a number is not, because that
 * would make the audit trail ambiguous.
 */
function readLog(value) {
  if (!isPlainObject(value)) return null;

  let limit;
  let nextSeq;
  let dropped;
  let entries;
  try {
    limit = value.limit;
    nextSeq = value.nextSeq;
    dropped = value.dropped;
    entries = value.entries;
  } catch (_) {
    return null;
  }

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) return null;
  if (!Number.isSafeInteger(nextSeq) || nextSeq < 1) return null;
  if (!isCount(dropped)) return null;

  let isArray = false;
  let count = 0;
  try {
    isArray = Array.isArray(entries);
    if (isArray) count = entries.length;
  } catch (_) {
    isArray = false;
  }
  if (!isArray || count > limit) return null;

  const normalized = [];
  let previous = 0;
  for (let index = 0; index < count; index += 1) {
    let raw;
    try {
      raw = entries[index];
    } catch (_) {
      return null;
    }
    const entry = readEntry(raw);
    if (entry === null || entry.seq === undefined) return null;
    if (entry.seq <= previous || entry.seq >= nextSeq) return null;
    previous = entry.seq;
    normalized.push(entry);
  }

  return deepFreeze({ limit, nextSeq, dropped, entries: normalized });
}

/** Creates an empty log. `limit` defaults to 300 and is capped at 10000. */
function createLog(input) {
  if (input !== undefined && input !== null && !isPlainObject(input)) {
    return { ok: false, log: null, reason: INVALID_INPUT };
  }

  let limit = DEFAULT_LIMIT;
  if (input !== undefined && input !== null) {
    let raw;
    try {
      raw = input.limit;
    } catch (_) {
      return { ok: false, log: null, reason: INVALID_INPUT };
    }
    if (raw !== undefined) {
      if (!Number.isSafeInteger(raw) || raw < 1 || raw > MAX_LIMIT) {
        return { ok: false, log: null, reason: INVALID_LIMIT };
      }
      limit = raw;
    }
  }

  return { ok: true, log: deepFreeze({ limit, nextSeq: 1, dropped: 0, entries: [] }), reason: OK };
}

/**
 * Appends one entry. Returns `{ ok, log, dropped, reason }` where `dropped` is
 * 1 when the oldest entry was evicted by this append.
 */
function appendEntry(log, entry) {
  const current = readLog(log);
  if (current === null) return { ok: false, log: null, dropped: 0, reason: INVALID_LOG };

  const read = readEntry(entry);
  if (read === null) return { ok: false, log: null, dropped: 0, reason: INVALID_ENTRY };
  // The log owns the sequence; a caller-supplied number would break the trail.
  if (read.seq !== undefined) return { ok: false, log: null, dropped: 0, reason: INVALID_ENTRY };

  const entries = current.entries.slice();
  let dropped = 0;
  if (entries.length >= current.limit) {
    entries.shift();
    dropped = 1;
  }
  entries.push(deepFreeze({ seq: current.nextSeq, ...read }));

  return {
    ok: true,
    log: deepFreeze({
      limit: current.limit,
      nextSeq: current.nextSeq + 1,
      dropped: current.dropped + dropped,
      entries,
    }),
    dropped,
    reason: OK,
  };
}

function readFilter(value) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) return null;

  const filter = {};
  try {
    for (const field of ['type', 'level', 'since', 'until', 'limit']) {
      if (!has(value, field)) continue;
      const raw = value[field];
      if (raw === undefined) continue;
      if (field === 'type') {
        if (typeof raw !== 'string' || !TYPE.test(raw)) return null;
      } else if (field === 'level') {
        if (typeof raw !== 'string' || !LEVELS.includes(raw)) return null;
      } else if (field === 'limit') {
        if (!Number.isSafeInteger(raw) || raw < 1) return null;
      } else if (!isCount(raw)) {
        return null;
      }
      filter[field] = raw;
    }
  } catch (_) {
    return null;
  }
  return filter;
}

/**
 * Returns matching entries in chronological order.
 *
 * `since` is inclusive, `until` exclusive. `limit` keeps the newest N matches
 * and still returns them oldest-first. Returns `{ ok, entries, reason }`.
 */
function queryEntries(log, filter) {
  const current = readLog(log);
  if (current === null) return { ok: false, entries: [], reason: INVALID_LOG };

  const parsed = readFilter(filter);
  if (parsed === null) return { ok: false, entries: [], reason: INVALID_FILTER };

  let matches = current.entries.filter((entry) => {
    if (parsed.type !== undefined && entry.type !== parsed.type) return false;
    if (parsed.level !== undefined && entry.level !== parsed.level) return false;
    if (parsed.since !== undefined && entry.at < parsed.since) return false;
    if (parsed.until !== undefined && entry.at >= parsed.until) return false;
    return true;
  });

  if (parsed.limit !== undefined && matches.length > parsed.limit) {
    matches = matches.slice(matches.length - parsed.limit);
  }

  return { ok: true, entries: matches, reason: OK };
}

/** Empties the entries but keeps the limit, the sequence and the drop count. */
function clearLog(log) {
  const current = readLog(log);
  if (current === null) return { ok: false, log: null, reason: INVALID_LOG };

  return {
    ok: true,
    log: deepFreeze({
      limit: current.limit,
      nextSeq: current.nextSeq,
      dropped: current.dropped,
      entries: [],
    }),
    reason: OK,
  };
}

/** Deterministic JSON text for storage or a diagnostics download. */
function serializeLog(log) {
  const current = readLog(log);
  if (current === null) return { ok: false, json: null, reason: INVALID_LOG };

  const plain = {
    limit: current.limit,
    nextSeq: current.nextSeq,
    dropped: current.dropped,
    entries: current.entries.map((entry) => ({
      seq: entry.seq,
      at: entry.at,
      type: entry.type,
      level: entry.level,
      message: entry.message,
      data: entry.data,
    })),
  };

  try {
    return { ok: true, json: JSON.stringify(plain), reason: OK };
  } catch (_) {
    return { ok: false, json: null, reason: INVALID_LOG };
  }
}

/** Parses `serializeLog` output, or an equivalent object. */
function parseLog(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (_) {
      return { ok: false, log: null, reason: INVALID_JSON };
    }
  }

  const log = readLog(parsed);
  if (log === null) return { ok: false, log: null, reason: INVALID_LOG };
  return { ok: true, log, reason: OK };
}

module.exports = {
  createLog,
  readLog,
  appendEntry,
  queryEntries,
  clearLog,
  serializeLog,
  parseLog,
  LEVELS,
  DEFAULT_LIMIT,
  MAX_LIMIT,
};
