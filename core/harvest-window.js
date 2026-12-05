'use strict';

/**
 * Harvest window: choose the next N posts that are not already stored.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The content script reads the page repeatedly while scrolling. After each pass
 * it hands the parsed posts to this function, which drops anything already in the
 * Library (`known`) or already picked in this run (`seen`) and stops at `target`.
 *
 * This is the "continue where it stopped" behaviour without a separate
 * checkpoint record: the Library itself is the checkpoint. A re-run skips what
 * it already has and keeps scrolling for genuinely new posts.
 *
 * `target` has no maximum here; the caller decides how large a run may be. The
 * current extension message caps a single run at 200 (core/harvest.js MAX_LIMIT).
 */

const INVALID_ITEMS = 'invalid-items';
const INVALID_ITEM = 'invalid-item';
const INVALID_ID = 'invalid-id';
const INVALID_LIST = 'invalid-list';
const INVALID_TARGET = 'invalid-target';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function idOf(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id.length > 0 ? id : null;
}

function readList(value) {
  if (value === undefined || value === null) return new Set();
  if (!Array.isArray(value)) return null;
  const set = new Set();
  for (const entry of value) {
    const id = idOf(entry);
    if (id === null) return null;
    set.add(id);
  }
  return set;
}

/**
 * pickNew({ items, known, seen, target }) -> {
 *   ok, items, duplicates, reachedTarget, reason
 * }
 *
 * - `items` are already parsed posts in page order, each with a `statusId`.
 * - `known` is what the Library already holds; `seen` is what this run picked.
 * - The returned `items` are the original records, in page order, at most
 *   `target` of them.
 * - `duplicates` counts every item skipped because it was known, seen or
 *   repeated inside this same pass.
 */
function pickNew(input) {
  if (!isRecord(input)) return { ok: false, items: [], duplicates: 0, reachedTarget: false, reason: INVALID_ITEMS };
  const source = input.items;
  if (!Array.isArray(source)) {
    return { ok: false, items: [], duplicates: 0, reachedTarget: false, reason: INVALID_ITEMS };
  }

  const known = readList(input.known);
  if (known === null) {
    return { ok: false, items: [], duplicates: 0, reachedTarget: false, reason: INVALID_LIST };
  }
  const seen = readList(input.seen);
  if (seen === null) {
    return { ok: false, items: [], duplicates: 0, reachedTarget: false, reason: INVALID_LIST };
  }

  if (!Number.isSafeInteger(input.target) || input.target < 1) {
    return { ok: false, items: [], duplicates: 0, reachedTarget: false, reason: INVALID_TARGET };
  }

  const picked = [];
  let duplicates = 0;
  for (const item of source) {
    if (!isRecord(item)) {
      return { ok: false, items: [], duplicates: 0, reachedTarget: false, reason: INVALID_ITEM };
    }
    const id = idOf(item.statusId);
    if (id === null) {
      return { ok: false, items: [], duplicates: 0, reachedTarget: false, reason: INVALID_ID };
    }
    if (known.has(id) || seen.has(id)) {
      duplicates += 1;
      continue;
    }
    seen.add(id);
    picked.push(item);
    if (picked.length >= input.target) break;
  }

  return {
    ok: true,
    items: picked,
    duplicates,
    reachedTarget: picked.length >= input.target,
    reason: 'ok',
  };
}

module.exports = {
  pickNew,
  INVALID_ITEMS,
  INVALID_ITEM,
  INVALID_ID,
  INVALID_LIST,
  INVALID_TARGET,
};
