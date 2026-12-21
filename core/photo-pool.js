'use strict';

/**
 * Parked photo pool and Mix Pics ordering.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * Harvested photo links live in their own pool so they can stay parked while
 * video/text links are planned. `fold` is the only place photos enter a plan:
 * with Mix Pics OFF it returns the links unchanged, and with Mix Pics ON it
 * interleaves parked photos between links (one photo after every `ratio`
 * links, then any photos left over) starting from the pool's rotation cursor.
 *
 * A photo is only eligible for mixing when it is not used and not known
 * unavailable. Availability stays advisory elsewhere, as in `core/queue.js`.
 */

const VERSION = 1;
const MAX_PHOTOS = 500;
const DEFAULT_RATIO = 1;
const MIN_RATIO = 1;
const MAX_RATIO = 10;
const MAX_TEXT = 2000;
const MAX_THUMB = 500;
const STATUS_ID = /^\d{1,25}$/;
const HANDLE = /^[a-z0-9_]{1,15}$/;
const AVAILABILITY = new Set(['available', 'unavailable', 'unknown']);

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_HANDLE = 'invalid-handle';
const INVALID_NOW = 'invalid-now';
const INVALID_PHOTOS = 'invalid-photos';
const INVALID_PHOTO = 'invalid-photo';
const INVALID_MIX = 'invalid-mix';
const INVALID_RATIO = 'invalid-ratio';
const INVALID_LINKS = 'invalid-links';
const INVALID_CURSOR = 'invalid-cursor';
const CORRUPT_POOL = 'corrupt-pool';
const POOL_FULL = 'pool-full';
const NOT_FOUND = 'not-found';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeHandle(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/^@/, '').toLowerCase();
  return HANDLE.test(name) ? name : null;
}

/** Strict item shape shared with the Library record. Returns null if invalid. */
function normalizePhoto(value) {
  if (!isRecord(value)) return null;
  let statusId;
  let author;
  let link;
  let text;
  let media;
  let availability;
  let used;
  let thumb;
  try {
    statusId = value.statusId;
    author = value.author;
    link = value.url;
    text = value.text;
    media = value.media;
    availability = value.availability;
    used = value.used;
    thumb = value.thumb;
  } catch (_) {
    return null;
  }
  if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) return null;
  if (author !== null && (typeof author !== 'string' || author.length > 15)) return null;
  if (typeof link !== 'string' || link.length === 0 || link.length > 300) return null;
  if (typeof text !== 'string' || text.length > MAX_TEXT) return null;
  if (media !== 'photo') return null;
  if (!AVAILABILITY.has(availability)) return null;
  if (typeof used !== 'boolean') return null;
  // The thumbnail is cosmetic: a missing or malformed one becomes null.
  if (typeof thumb !== 'string' || !/^https:\/\//i.test(thumb) || thumb.length > MAX_THUMB) {
    thumb = null;
  }
  return { statusId, author, url: link, text, media: 'photo', availability, used, thumb };
}

function emptyPool(handle) {
  const name = normalizeHandle(handle);
  if (name === null) return null;
  return {
    version: VERSION,
    handle: name,
    capturedAt: null,
    mixPics: false,
    mixRatio: DEFAULT_RATIO,
    cursor: 0,
    photos: [],
  };
}

/**
 * parsePool(value) -> pool | null
 *
 * Strict: a stored pool that does not match the shape is refused as a whole
 * rather than partially repaired. Photo ids must be unique.
 */
function parsePool(value) {
  if (!isRecord(value)) return null;
  let version;
  let handle;
  let capturedAt;
  let mixPics;
  let mixRatio;
  let cursor;
  let photos;
  try {
    version = value.version;
    handle = value.handle;
    capturedAt = value.capturedAt;
    mixPics = value.mixPics;
    mixRatio = value.mixRatio;
    cursor = value.cursor;
    photos = value.photos;
  } catch (_) {
    return null;
  }
  if (version !== VERSION) return null;
  if (typeof handle !== 'string' || !HANDLE.test(handle)) return null;
  if (
    capturedAt !== null &&
    !(typeof capturedAt === 'number' && Number.isFinite(capturedAt) && capturedAt >= 0)
  ) {
    return null;
  }
  if (typeof mixPics !== 'boolean') return null;
  if (!Number.isSafeInteger(mixRatio) || mixRatio < MIN_RATIO || mixRatio > MAX_RATIO) {
    return null;
  }
  if (!Number.isSafeInteger(cursor) || cursor < 0) return null;
  if (!Array.isArray(photos) || photos.length > MAX_PHOTOS) return null;

  const clean = [];
  const seen = new Set();
  for (const item of photos) {
    const photo = normalizePhoto(item);
    if (photo === null) return null;
    if (seen.has(photo.statusId)) return null;
    seen.add(photo.statusId);
    clean.push(photo);
  }

  return {
    version: VERSION,
    handle,
    capturedAt,
    mixPics,
    mixRatio,
    cursor,
    photos: clean,
  };
}

function copyWith(parsed, changes) {
  return {
    version: VERSION,
    handle: parsed.handle,
    capturedAt: Object.prototype.hasOwnProperty.call(changes, 'capturedAt')
      ? changes.capturedAt
      : parsed.capturedAt,
    mixPics: Object.prototype.hasOwnProperty.call(changes, 'mixPics')
      ? changes.mixPics
      : parsed.mixPics,
    mixRatio: Object.prototype.hasOwnProperty.call(changes, 'mixRatio')
      ? changes.mixRatio
      : parsed.mixRatio,
    cursor: Object.prototype.hasOwnProperty.call(changes, 'cursor')
      ? changes.cursor
      : parsed.cursor,
    photos: changes.photos || parsed.photos.slice(),
  };
}

/**
 * mergePhotos({ record, photos, handle, now }) ->
 *   { ok, value, added, duplicates, invalid, truncated, reason }
 *
 * `record` is the stored pool or null for a fresh one. Duplicates are matched
 * by status id across the stored pool and the incoming batch. A corrupt stored
 * pool is refused, never overwritten. Malformed incoming items are counted as
 * `invalid` and skipped.
 */
function mergePhotos(source) {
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
  let record;
  let incoming;
  let handle;
  let now;
  try {
    record = source.record;
    incoming = source.photos;
    handle = source.handle;
    now = source.now;
  } catch (_) {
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
  if (!Array.isArray(incoming)) {
    return {
      ok: false,
      value: null,
      added: 0,
      duplicates: 0,
      invalid: 0,
      truncated: false,
      reason: INVALID_PHOTOS,
    };
  }
  if (typeof now !== 'number' || !Number.isFinite(now) || now <= 0) {
    return {
      ok: false,
      value: null,
      added: 0,
      duplicates: 0,
      invalid: 0,
      truncated: false,
      reason: INVALID_NOW,
    };
  }
  const name = normalizeHandle(handle);
  if (name === null) {
    return {
      ok: false,
      value: null,
      added: 0,
      duplicates: 0,
      invalid: 0,
      truncated: false,
      reason: INVALID_HANDLE,
    };
  }

  let base;
  if (record === null || record === undefined) {
    base = emptyPool(name);
  } else {
    base = parsePool(record);
    if (base === null) {
      return {
        ok: false,
        value: null,
        added: 0,
        duplicates: 0,
        invalid: 0,
        truncated: false,
        reason: CORRUPT_POOL,
      };
    }
    if (base.handle !== name) {
      return {
        ok: false,
        value: null,
        added: 0,
        duplicates: 0,
        invalid: 0,
        truncated: false,
        reason: INVALID_HANDLE,
      };
    }
  }

  const photos = base.photos.slice();
  const seen = new Set(photos.map((photo) => photo.statusId));
  let added = 0;
  let duplicates = 0;
  let invalid = 0;
  let truncated = false;
  for (const raw of incoming) {
    const photo = normalizePhoto(raw);
    if (photo === null) {
      invalid += 1;
      continue;
    }
    if (seen.has(photo.statusId)) {
      duplicates += 1;
      continue;
    }
    if (photos.length >= MAX_PHOTOS) {
      truncated = true;
      break;
    }
    photos.push(photo);
    seen.add(photo.statusId);
    added += 1;
  }

  return {
    ok: true,
    value: copyWith(base, { capturedAt: now, photos }),
    added,
    duplicates,
    invalid,
    truncated,
    reason: truncated ? POOL_FULL : OK,
  };
}

/** setMix(record, enabled) -> { ok, value, reason } */
function setMix(record, enabled) {
  const parsed = parsePool(record);
  if (parsed === null) return { ok: false, value: null, reason: CORRUPT_POOL };
  if (typeof enabled !== 'boolean') return { ok: false, value: null, reason: INVALID_MIX };
  return {
    ok: true,
    value: copyWith(parsed, { mixPics: enabled }),
    reason: OK,
  };
}

/** setRatio(record, ratio) -> { ok, value, reason } */
function setRatio(record, ratio) {
  const parsed = parsePool(record);
  if (parsed === null) return { ok: false, value: null, reason: CORRUPT_POOL };
  if (!Number.isSafeInteger(ratio) || ratio < MIN_RATIO || ratio > MAX_RATIO) {
    return { ok: false, value: null, reason: INVALID_RATIO };
  }
  return {
    ok: true,
    value: copyWith(parsed, { mixRatio: ratio, cursor: 0 }),
    reason: OK,
  };
}

/** setCursor(record, cursor) -> { ok, value, reason }; advances the rotation. */
function setCursor(record, cursor) {
  const parsed = parsePool(record);
  if (parsed === null) return { ok: false, value: null, reason: CORRUPT_POOL };
  if (!Number.isSafeInteger(cursor) || cursor < 0) {
    return { ok: false, value: null, reason: INVALID_CURSOR };
  }
  return {
    ok: true,
    value: copyWith(parsed, { cursor }),
    reason: OK,
  };
}

/** setUsed(record, statusId, used) -> { ok, value, reason } */
function setUsed(record, statusId, used) {
  const parsed = parsePool(record);
  if (parsed === null) return { ok: false, value: null, reason: CORRUPT_POOL };
  if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) {
    return { ok: false, value: null, reason: INVALID_INPUT };
  }
  if (typeof used !== 'boolean') {
    return { ok: false, value: null, reason: INVALID_INPUT };
  }
  let found = false;
  const photos = parsed.photos.map((photo) => {
    if (photo.statusId !== statusId) return photo;
    found = true;
    return { ...photo, used };
  });
  if (!found) return { ok: false, value: null, reason: NOT_FOUND };
  return { ok: true, value: copyWith(parsed, { photos }), reason: OK };
}

/** removePhoto(record, statusId) -> { ok, value, reason } */
function removePhoto(record, statusId) {
  const parsed = parsePool(record);
  if (parsed === null) return { ok: false, value: null, reason: CORRUPT_POOL };
  if (typeof statusId !== 'string' || !STATUS_ID.test(statusId)) {
    return { ok: false, value: null, reason: INVALID_INPUT };
  }
  const photos = parsed.photos.filter((photo) => photo.statusId !== statusId);
  if (photos.length === parsed.photos.length) {
    return { ok: false, value: null, reason: NOT_FOUND };
  }
  return {
    ok: true,
    value: copyWith(parsed, {
      photos,
      cursor: photos.length === 0 ? 0 : parsed.cursor % photos.length,
    }),
    reason: OK,
  };
}

/** clearPhotos(record) -> { ok, value, reason }; keeps the Mix Pics settings. */
function clearPhotos(record) {
  const parsed = parsePool(record);
  if (parsed === null) return { ok: false, value: null, reason: CORRUPT_POOL };
  return {
    ok: true,
    value: copyWith(parsed, { photos: [], cursor: 0, capturedAt: null }),
    reason: OK,
  };
}

/**
 * fold({ links, photos, mixPics, ratio, cursor }) ->
 *   { ok, items, mixed, parked, cursor, photoIds, reason }
 *
 * `links` are the link/text plan candidates in their existing order. Photos
 * that are used or known unavailable never enter the plan. With Mix Pics ON,
 * a photo is placed after every `ratio` links and any remaining photos follow
 * the last link, starting from the rotation cursor. The cursor then moves one
 * step so the next fold does not always lead with the same photo.
 */
function fold(options) {
  const fail = (reason) => ({
    ok: false,
    items: [],
    mixed: 0,
    parked: 0,
    cursor: 0,
    photoIds: [],
    reason,
  });
  if (!isRecord(options)) return fail(INVALID_INPUT);

  let links;
  let photos;
  let mixPics;
  let ratio;
  let cursor;
  try {
    links = options.links;
    photos = options.photos;
    mixPics = options.mixPics;
    ratio = options.ratio;
    cursor = options.cursor;
  } catch (_) {
    return fail(INVALID_INPUT);
  }
  if (!Array.isArray(links)) return fail(INVALID_LINKS);
  if (!Array.isArray(photos)) return fail(INVALID_PHOTOS);
  if (mixPics === undefined) mixPics = false;
  if (typeof mixPics !== 'boolean') return fail(INVALID_MIX);
  if (ratio === undefined || ratio === null) ratio = DEFAULT_RATIO;
  if (!Number.isSafeInteger(ratio) || ratio < MIN_RATIO || ratio > MAX_RATIO) {
    return fail(INVALID_RATIO);
  }
  if (cursor === undefined || cursor === null) cursor = 0;
  if (!Number.isSafeInteger(cursor) || cursor < 0) return fail(INVALID_CURSOR);

  const cleanPhotos = [];
  for (const raw of photos) {
    const photo = normalizePhoto(raw);
    if (photo === null) return fail(INVALID_PHOTO);
    cleanPhotos.push(photo);
  }
  const eligible = cleanPhotos.filter(
    (photo) => photo.used !== true && photo.availability !== 'unavailable'
  );
  const start = eligible.length === 0 ? 0 : cursor % eligible.length;

  if (!mixPics) {
    return {
      ok: true,
      items: links.slice(),
      mixed: 0,
      parked: eligible.length,
      cursor: start,
      photoIds: [],
      reason: OK,
    };
  }

  const rotated =
    eligible.length === 0 ? [] : eligible.slice(start).concat(eligible.slice(0, start));
  const items = [];
  let next = 0;
  for (let index = 0; index < links.length; index += 1) {
    items.push(links[index]);
    if ((index + 1) % ratio === 0 && next < rotated.length) {
      items.push(rotated[next]);
      next += 1;
    }
  }
  while (next < rotated.length) {
    items.push(rotated[next]);
    next += 1;
  }

  return {
    ok: true,
    items,
    mixed: rotated.length,
    parked: 0,
    cursor: rotated.length === 0 ? 0 : (start + 1) % rotated.length,
    photoIds: rotated.map((photo) => photo.statusId),
    reason: OK,
  };
}

module.exports = {
  VERSION,
  MAX_PHOTOS,
  DEFAULT_RATIO,
  MIN_RATIO,
  MAX_RATIO,
  OK,
  INVALID_INPUT,
  INVALID_HANDLE,
  INVALID_NOW,
  INVALID_PHOTOS,
  INVALID_PHOTO,
  INVALID_MIX,
  INVALID_RATIO,
  INVALID_LINKS,
  INVALID_CURSOR,
  CORRUPT_POOL,
  POOL_FULL,
  NOT_FOUND,
  normalizeHandle,
  normalizePhoto,
  emptyPool,
  parsePool,
  mergePhotos,
  setMix,
  setRatio,
  setCursor,
  setUsed,
  removePhoto,
  clearPhotos,
  fold,
};
