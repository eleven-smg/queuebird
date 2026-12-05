'use strict';

/**
 * Free shuffle: a uniform, seeded reorder of a work list.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness of its
 * own. The caller supplies the seed, so a shuffle can be reproduced exactly.
 *
 * Unlike `core/spread.js`, which keeps items in their original groups and deals
 * across them, this is a plain Fisher-Yates over the whole list: the order is
 * random and unrelated to harvest order. That is what the owner asked for as
 * "free shuffle" (no value grouping).
 *
 * After shuffling, a best-effort pass moves a record away from an immediate
 * neighbour by the same author, using swaps only. It never adds, drops or edits
 * a record. `adjacentSame` is the number of same-author neighbours that were
 * unavoidable (for example one author only).
 *
 * Unknown authors (null, empty) are never treated as equal, because two
 * unknown records are not evidence of the same creator.
 */

const INVALID_ITEMS = 'invalid-items';
const INVALID_SEED = 'invalid-seed';

function authorFromUrl(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/(?:x|twitter)\.com\/([^/]+)\/status\//i);
  if (!match) return null;
  const handle = match[1].trim().toLowerCase();
  if (handle.length === 0 || handle === 'i' || handle === 'web') return null;
  return handle;
}

function defaultAuthorOf(record) {
  if (typeof record === 'string') return authorFromUrl(record);
  if (typeof record !== 'object' || record === null) return null;
  if (typeof record.author === 'string' && record.author.trim().length > 0) {
    return record.author.trim().toLowerCase();
  }
  if (typeof record.handle === 'string' && record.handle.trim().length > 0) {
    return record.handle.trim().toLowerCase();
  }
  return authorFromUrl(record.url) || authorFromUrl(record.href) || null;
}

/**
 * shuffle(items, { seed, authorOf }) -> { ok, items, adjacentSame, reason }
 *
 * `seed` must be a 32-bit unsigned integer. `authorOf` is optional; the default
 * reads `author`, `handle`, then the handle inside `url`/`href`.
 */
function shuffle(items, options) {
  if (!Array.isArray(items)) {
    return { ok: false, items: [], adjacentSame: null, reason: INVALID_ITEMS };
  }
  const original = items.slice();
  if (
    !options ||
    !Number.isInteger(options.seed) ||
    options.seed < 0 ||
    options.seed > 0xffffffff
  ) {
    return { ok: false, items: original, adjacentSame: null, reason: INVALID_SEED };
  }
  const authorOf =
    typeof options.authorOf === 'function' ? options.authorOf : defaultAuthorOf;

  let state = options.seed >>> 0;
  function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  const output = original.slice();
  for (let index = output.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [output[index], output[other]] = [output[other], output[index]];
  }

  function sameAsPrevious(index) {
    if (index < 1) return false;
    const previous = authorOf(output[index - 1]);
    const current = authorOf(output[index]);
    return previous !== null && previous === current;
  }

  for (let index = 1; index < output.length; index += 1) {
    if (!sameAsPrevious(index)) continue;
    const blocked = authorOf(output[index - 1]);
    for (let candidate = index + 1; candidate < output.length; candidate += 1) {
      if (authorOf(output[candidate]) !== blocked) {
        [output[index], output[candidate]] = [output[candidate], output[index]];
        break;
      }
    }
  }

  let adjacentSame = 0;
  for (let index = 1; index < output.length; index += 1) {
    if (sameAsPrevious(index)) adjacentSame += 1;
  }

  return { ok: true, items: output, adjacentSame, reason: 'ok' };
}

module.exports = {
  shuffle,
  authorFromUrl,
  defaultAuthorOf,
  INVALID_ITEMS,
  INVALID_SEED,
};
