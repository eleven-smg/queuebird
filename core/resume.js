'use strict';

/**
 * Harvest resume checkpoint and "next N" slicing.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The harvest adapter reads a rendered page into an ordered list of status ids.
 * A checkpoint is the last id that was stored successfully. On the next run the
 * adapter re-reads the page and calls `planNext` so it starts *after* that id
 * instead of collecting the top of the page again.
 *
 * Semantics:
 *
 * - `ids` is the page order, top to bottom.
 * - When the checkpoint appears more than once, the last occurrence is used, so
 *   a re-rendered duplicate cannot cause a second harvest of the same block.
 * - When the checkpoint is not on the page (`found: false`) the plan starts at
 *   the top and says so. The caller decides whether to warn or stop; this module
 *   never guesses that the page is "the same page".
 * - `count` is how many ids to take. There is no maximum: the owner asked for
 *   "the next 100" or "the next 200" without an arbitrary ceiling.
 */

const INVALID_IDS = 'invalid-ids';
const INVALID_ID = 'invalid-id';
const INVALID_CHECKPOINT = 'invalid-checkpoint';
const INVALID_COUNT = 'invalid-count';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function failure(reason) {
  return {
    ok: false,
    ids: [],
    startIndex: 0,
    take: 0,
    remaining: 0,
    done: true,
    found: false,
    nextCheckpoint: null,
    reason,
  };
}

function lastIndexOf(ids, wanted) {
  let found = -1;
  for (let index = 0; index < ids.length; index += 1) {
    if (ids[index].trim() === wanted) found = index;
  }
  return found;
}

/**
 * planNext({ ids, checkpoint, count }) -> {
 *   ok, ids, startIndex, take, remaining, done, found, nextCheckpoint, reason
 * }
 *
 * `ids` is returned already sliced: the caller stores exactly those ids and then
 * persists `nextCheckpoint` as the new resume point.
 */
function planNext(input) {
  if (!isRecord(input)) return failure(INVALID_IDS);

  const source = input.ids;
  if (!Array.isArray(source)) return failure(INVALID_IDS);

  const ids = [];
  for (const value of source) {
    if (!isId(value)) return failure(INVALID_ID);
    ids.push(value.trim());
  }

  let checkpoint = null;
  if (input.checkpoint !== undefined && input.checkpoint !== null) {
    if (!isId(input.checkpoint)) return failure(INVALID_CHECKPOINT);
    checkpoint = input.checkpoint.trim();
  }

  if (!Number.isSafeInteger(input.count) || input.count < 1) {
    return failure(INVALID_COUNT);
  }

  let startIndex = 0;
  let found = true;
  if (checkpoint !== null) {
    const index = lastIndexOf(ids, checkpoint);
    if (index === -1) {
      found = false;
    } else {
      startIndex = index + 1;
    }
  }

  const slice = ids.slice(startIndex, startIndex + input.count);
  const remaining = ids.length - startIndex - slice.length;
  const nextCheckpoint = slice.length > 0 ? slice[slice.length - 1] : checkpoint;

  return {
    ok: true,
    ids: slice,
    startIndex,
    take: slice.length,
    remaining,
    done: remaining === 0,
    found,
    nextCheckpoint,
    reason: 'ok',
  };
}

/**
 * advance(checkpoint, statusId) -> string
 *
 * Convenience for a per-item loop: the new checkpoint is always the id just
 * stored. An invalid id leaves the previous checkpoint untouched.
 */
function advance(checkpoint, statusId) {
  if (!isId(statusId)) {
    return isId(checkpoint) ? checkpoint.trim() : null;
  }
  return statusId.trim();
}

/**
 * shouldStop({ signals, count }) -> boolean
 *
 * A stop button writes into `signals` (for example `{ stopped: true }`); the
 * loop checks it before every item. An empty or invalid signal means "keep
 * going", so a missing object can never stop a run by accident.
 */
function shouldStop(input) {
  if (!isRecord(input)) return false;
  const signals = input.signals;
  if (isRecord(signals) && signals.stopped === true) return true;
  return false;
}

module.exports = {
  planNext,
  advance,
  shouldStop,
  INVALID_IDS,
  INVALID_ID,
  INVALID_CHECKPOINT,
  INVALID_COUNT,
};
