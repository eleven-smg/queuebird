'use strict';

/**
 * Cleanup retention rules (rebuild Stage 8).
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness. The
 * caller passes `now` (epoch ms) so every decision is reproducible in tests;
 * this module never reads the clock itself.
 *
 * Five rules, one per scan intent:
 *
 *   - all:            every scanned item is a candidate.
 *   - firstN:         only the first `count` items (default 25, cap 200);
 *                     later items are skipped `beyond-limit`.
 *   - pastWeek:       only items older than `windowDays` (default 7) at
 *                     `now`. An item without a parseable post time is skipped
 *                     `no-date` and one inside the window `too-recent`: an
 *                     unknown age is never "old enough".
 *   - linkDeadEmbed:  only items whose linked media is confirmed dead
 *                     (`availability === 'unavailable'`). `unknown`, missing
 *                     or any other value skips the item `not-confirmed-dead`:
 *                     a delete never runs on a guess.
 *   - liveMedia:      only items that render media (photo or video) and are
 *                     NOT confirmed dead. Items without media skip
 *                     `no-media`; confirmed-dead items skip `confirmed-dead`
 *                     (they belong to the delete rule, not this one).
 *
 * Every input item lands in exactly one of `candidates` or `skipped`, so the
 * UI can account for the whole scan. A malformed item or a duplicate id fails
 * the whole call: a cleanup that silently drops half its input is worse than
 * no cleanup (same philosophy as `core/cleanup.js`).
 *
 * Candidates echo the evidence the dashboard renders (`at`, `hasVideo`,
 * `hasPhoto`, `availability`); the action kind (unlike/unbookmark/delete) is
 * the surface's decision, made by the caller, not by this module.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_ITEMS = 'invalid-items';
const INVALID_ITEM = 'invalid-item';
const INVALID_ID = 'invalid-id';
const DUPLICATE_ID = 'duplicate-id';
const INVALID_RULE = 'invalid-rule';
const INVALID_COUNT = 'invalid-count';
const INVALID_WINDOW = 'invalid-window';
const INVALID_NOW = 'invalid-now';

const RULES = Object.freeze(['all', 'firstN', 'pastWeek', 'linkDeadEmbed', 'liveMedia']);

const MAX_ITEMS = 500;
const MAX_ID = 100;
const DEFAULT_COUNT = 25;
const MIN_COUNT = 1;
const MAX_COUNT = 200;
const DEFAULT_WINDOW_DAYS = 7;
const MIN_WINDOW_DAYS = 1;
const MAX_WINDOW_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
const CONTROL = /[\u0000-\u001f\u007f]/;

const AVAILABILITY = Object.freeze(['available', 'unavailable', 'unknown']);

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

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

function readId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (id.length === 0 || id.length > MAX_ID) return null;
  if (CONTROL.test(id)) return null;
  return id;
}

function readAvailability(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return null;
  return AVAILABILITY.includes(value) ? value : null;
}

function readFlag(value) {
  return value === true;
}

function readItem(value) {
  if (!isPlainObject(value)) return { ok: false, reason: INVALID_ITEM };
  let rawId;
  let rawAt;
  let rawHasVideo;
  let rawHasPhoto;
  let rawAvailability;
  try {
    rawId = value.id;
    rawAt = value.at;
    rawHasVideo = value.hasVideo;
    rawHasPhoto = value.hasPhoto;
    rawAvailability = value.availability;
  } catch (_) {
    return { ok: false, reason: INVALID_ITEM };
  }

  const id = readId(rawId);
  if (id === null) return { ok: false, reason: INVALID_ID };

  let at = null;
  if (rawAt !== undefined && rawAt !== null) {
    if (!Number.isSafeInteger(rawAt) || rawAt < 0) return { ok: false, reason: 'invalid-at' };
    at = rawAt;
  }

  const availability = readAvailability(rawAvailability);
  if (availability === null) return { ok: false, reason: 'invalid-availability' };

  return {
    ok: true,
    item: deepFreeze({
      id,
      at,
      hasVideo: readFlag(rawHasVideo),
      hasPhoto: readFlag(rawHasPhoto),
      availability: availability,
    }),
    reason: OK,
  };
}

function readOptions(input) {
  if (!isPlainObject(input)) {
    return { ok: false, reason: INVALID_INPUT, options: null };
  }

  let rawRule;
  let rawCount;
  let rawWindow;
  let rawNow;
  try {
    rawRule = input.rule;
    rawCount = input.count;
    rawWindow = input.windowDays;
    rawNow = input.now;
  } catch (_) {
    return { ok: false, reason: INVALID_INPUT, options: null };
  }

  if (typeof rawRule !== 'string' || !RULES.includes(rawRule)) {
    return { ok: false, reason: INVALID_RULE, options: null };
  }

  let count = DEFAULT_COUNT;
  if (rawCount !== undefined) {
    if (!Number.isSafeInteger(rawCount) || rawCount < MIN_COUNT || rawCount > MAX_COUNT) {
      return { ok: false, reason: INVALID_COUNT, options: null };
    }
    count = rawCount;
  }

  let windowDays = DEFAULT_WINDOW_DAYS;
  if (rawWindow !== undefined) {
    if (
      !Number.isSafeInteger(rawWindow) ||
      rawWindow < MIN_WINDOW_DAYS ||
      rawWindow > MAX_WINDOW_DAYS
    ) {
      return { ok: false, reason: INVALID_WINDOW, options: null };
    }
    windowDays = rawWindow;
  }

  let now = null;
  if (rawNow !== undefined && rawNow !== null) {
    if (!Number.isSafeInteger(rawNow) || rawNow < 0) {
      return { ok: false, reason: INVALID_NOW, options: null };
    }
    now = rawNow;
  }
  if (rawRule === 'pastWeek' && now === null) {
    // Fail closed: without a clock reference the rule cannot decide an age.
    return { ok: false, reason: INVALID_NOW, options: null };
  }

  return {
    ok: true,
    options: deepFreeze({ rule: rawRule, count, windowDays, now }),
    reason: OK,
  };
}

const SKIP_REASONS = Object.freeze({
  BEYOND_LIMIT: 'beyond-limit',
  NO_DATE: 'no-date',
  TOO_RECENT: 'too-recent',
  NOT_CONFIRMED_DEAD: 'not-confirmed-dead',
  NO_MEDIA: 'no-media',
  CONFIRMED_DEAD: 'confirmed-dead',
});

/**
 * applyRules(items, options) -> { ok, candidates, skipped, reason, index }
 *
 * `items` is an array of scan rows `{ id, at?, hasVideo?, hasPhoto?,
 * availability? }` (max 500). `options` is `{ rule, count?, windowDays?,
 * now? }`. Every item lands in `candidates` or `skipped` exactly once; the
 * accounting invariant `candidates.length + skipped.length === items.length`
 * always holds on success.
 */
function applyRules(items, options) {
  let isArray = false;
  let length = 0;
  try {
    isArray = Array.isArray(items);
    if (isArray) length = items.length;
  } catch (_) {
    isArray = false;
  }
  if (!isArray) {
    return { ok: false, candidates: [], skipped: [], reason: INVALID_ITEMS, index: null };
  }
  if (length > MAX_ITEMS) {
    return { ok: false, candidates: [], skipped: [], reason: INVALID_ITEMS, index: null };
  }

  const read = readOptions(options);
  if (!read.ok) {
    return { ok: false, candidates: [], skipped: [], reason: read.reason, index: null };
  }
  const opts = read.options;

  const candidates = [];
  const skipped = [];
  const seen = new Set();

  for (let index = 0; index < length; index += 1) {
    let raw;
    try {
      raw = items[index];
    } catch (_) {
      return { ok: false, candidates: [], skipped: [], reason: INVALID_ITEM, index };
    }

    const itemRead = readItem(raw);
    if (!itemRead.ok) {
      return { ok: false, candidates: [], skipped: [], reason: itemRead.reason, index };
    }
    const item = itemRead.item;
    if (seen.has(item.id)) {
      return { ok: false, candidates: [], skipped: [], reason: DUPLICATE_ID, index };
    }
    seen.add(item.id);

    const candidate = {
      id: item.id,
      rule: opts.rule,
      at: item.at,
      hasVideo: item.hasVideo,
      hasPhoto: item.hasPhoto,
      availability: item.availability,
    };

    let keep = false;
    let skipReason = null;

    switch (opts.rule) {
      case 'all':
        keep = true;
        break;
      case 'firstN':
        if (candidates.length < opts.count) keep = true;
        else skipReason = SKIP_REASONS.BEYOND_LIMIT;
        break;
      case 'pastWeek':
        if (item.at === null) skipReason = SKIP_REASONS.NO_DATE;
        else if (opts.now - item.at > opts.windowDays * DAY_MS) keep = true;
        else skipReason = SKIP_REASONS.TOO_RECENT;
        break;
      case 'linkDeadEmbed':
        if (item.availability === 'unavailable') keep = true;
        else skipReason = SKIP_REASONS.NOT_CONFIRMED_DEAD;
        break;
      case 'liveMedia':
        if (item.availability === 'unavailable') skipReason = SKIP_REASONS.CONFIRMED_DEAD;
        else if (!item.hasVideo && !item.hasPhoto) skipReason = SKIP_REASONS.NO_MEDIA;
        else keep = true;
        break;
      default:
        skipReason = SKIP_REASONS.NOT_CONFIRMED_DEAD;
        break;
    }

    if (keep) candidates.push(deepFreeze(candidate));
    else skipped.push(deepFreeze({ id: item.id, rule: opts.rule, reason: skipReason }));
  }

  return {
    ok: true,
    candidates: deepFreeze(candidates),
    skipped: deepFreeze(skipped),
    reason: OK,
    index: null,
  };
}

module.exports = {
  applyRules,
  RULES,
  SKIP_REASONS,
  MAX_ITEMS,
  DEFAULT_COUNT,
  DEFAULT_WINDOW_DAYS,
  OK,
  INVALID_INPUT,
  INVALID_ITEMS,
  INVALID_ITEM,
  INVALID_ID,
  DUPLICATE_ID,
  INVALID_RULE,
  INVALID_COUNT,
  INVALID_WINDOW,
  INVALID_NOW,
};
