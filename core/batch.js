'use strict';

/**
 * Batch work list for scheduling a plan through X's native scheduler.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness. The
 * caller supplies the plan slots and the clock value for each attempt.
 *
 * Contract
 * --------
 * A batch is `{ ok, items, stopped, reason }`. Each item is
 * `{ statusId, at, state, attemptedAt, reason }` where `state` is one of:
 *
 *   pending    not attempted yet
 *   submitted  an attempt was started; it may have reached X
 *   verified   the caller read the post back and confirmed it
 *   failed     refused or proven not scheduled
 *
 * Safety rules encoded here:
 *
 * 1. A `submitted` item is never attempted again. A possible submit cannot be
 *    undone by retrying; the operator must check X first.
 * 2. `verified` is only reachable from `submitted`.
 * 3. A stopped batch yields no further work, but keeps its state.
 * 4. Inputs are never mutated; every function returns a new batch.
 *
 * This module does not talk to X. It is the bookkeeping the adapter must
 * follow so a batch run cannot silently double-post.
 */

const INVALID_SLOTS = 'invalid-slots';
const INVALID_SLOT = 'invalid-slot';
const INVALID_STATUS_ID = 'invalid-status-id';
const INVALID_AT = 'invalid-at';
const DUPLICATE_STATUS_ID = 'duplicate-status-id';
const INVALID_LIMIT = 'invalid-limit';
const INVALID_BATCH = 'invalid-batch';
const NOT_FOUND = 'not-found';
const INVALID_STATE = 'invalid-state';
const STOPPED = 'stopped';

const STATES = Object.freeze(['pending', 'submitted', 'verified', 'failed']);

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStatusId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function failure(reason) {
  return { ok: false, items: [], stopped: false, reason };
}

function itemOf(slot) {
  return {
    statusId: slot.statusId,
    at: slot.at,
    state: 'pending',
    attemptedAt: null,
    reason: null,
  };
}

/**
 * createBatch({ slots, limit }) -> { ok, items, stopped, reason }
 *
 * `slots` is the `slots` array from `core/plan.js`: `{ statusId, at }`, where
 * `at` is an epoch-millisecond number. `limit` optionally caps how many items
 * may be *submitted in one run*; it does not drop items, it leaves the tail
 * pending. Without a limit every slot is eligible.
 */
function createBatch(input) {
  if (!isRecord(input)) return failure(INVALID_SLOTS);
  const slots = input.slots;
  if (!Array.isArray(slots)) return failure(INVALID_SLOTS);

  let limit = null;
  if (input.limit !== undefined && input.limit !== null) {
    if (!Number.isSafeInteger(input.limit) || input.limit < 1) {
      return failure(INVALID_LIMIT);
    }
    limit = input.limit;
  }

  const items = [];
  const seen = new Set();
  for (const slot of slots) {
    if (!isRecord(slot)) return failure(INVALID_SLOT);
    if (!isStatusId(slot.statusId)) return failure(INVALID_STATUS_ID);
    if (typeof slot.at !== 'number' || !Number.isFinite(slot.at) || slot.at <= 0) {
      return failure(INVALID_AT);
    }
    const statusId = slot.statusId.trim();
    if (seen.has(statusId)) return failure(DUPLICATE_STATUS_ID);
    seen.add(statusId);
    items.push(itemOf({ statusId, at: slot.at }));
  }

  return { ok: true, items, stopped: false, limit, reason: 'ok' };
}

function copy(batch) {
  return {
    ok: true,
    items: batch.items.map((item) => ({ ...item })),
    stopped: batch.stopped === true,
    limit: batch.limit === undefined ? null : batch.limit,
    reason: 'ok',
  };
}

function findIndex(batch, statusId) {
  if (!isStatusId(statusId)) return -1;
  const wanted = statusId.trim();
  return batch.items.findIndex((item) => item.statusId === wanted);
}

/**
 * next(batch) -> item | null
 *
 * The first item still to be attempted, or `null` when the batch is done, has
 * hit its run limit, or has been stopped.
 */
function next(batch) {
  if (!isRecord(batch) || !Array.isArray(batch.items)) return null;
  if (batch.stopped === true) return null;
  const limit = Number.isSafeInteger(batch.limit) ? batch.limit : null;
  if (limit !== null) {
    const submitted = batch.items.filter((item) => item.state !== 'pending').length;
    if (submitted >= limit) return null;
  }
  const item = batch.items.find((entry) => entry.state === 'pending');
  return item ? { ...item } : null;
}

/**
 * attempt(batch, statusId, attemptedAt) -> { ok, batch, reason }
 *
 * Moves one `pending` item to `submitted`. `attemptedAt` is the caller's clock
 * value (epoch milliseconds) and is required, so the caller cannot forget it.
 */
function attempt(batch, statusId, attemptedAt) {
  if (!isRecord(batch) || !Array.isArray(batch.items)) {
    return { ok: false, batch, reason: INVALID_BATCH };
  }
  if (batch.stopped === true) return { ok: false, batch, reason: STOPPED };
  if (typeof attemptedAt !== 'number' || !Number.isFinite(attemptedAt) || attemptedAt <= 0) {
    return { ok: false, batch, reason: INVALID_AT };
  }
  const index = findIndex(batch, statusId);
  if (index === -1) return { ok: false, batch, reason: NOT_FOUND };
  if (batch.items[index].state !== 'pending') {
    return { ok: false, batch, reason: INVALID_STATE };
  }
  if (next(batch) === null) return { ok: false, batch, reason: INVALID_STATE };

  const updated = copy(batch);
  updated.items[index].state = 'submitted';
  updated.items[index].attemptedAt = attemptedAt;
  updated.items[index].reason = null;
  return { ok: true, batch: updated, reason: 'ok' };
}

/**
 * verify(batch, statusId) -> { ok, batch, reason }
 *
 * Marks a `submitted` item as confirmed in X. Only the caller that actually read
 * the post back may call this.
 */
function verify(batch, statusId) {
  if (!isRecord(batch) || !Array.isArray(batch.items)) {
    return { ok: false, batch, reason: INVALID_BATCH };
  }
  const index = findIndex(batch, statusId);
  if (index === -1) return { ok: false, batch, reason: NOT_FOUND };
  if (batch.items[index].state !== 'submitted') {
    return { ok: false, batch, reason: INVALID_STATE };
  }
  const updated = copy(batch);
  updated.items[index].state = 'verified';
  return { ok: true, batch: updated, reason: 'ok' };
}

/**
 * fail(batch, statusId, reasonCode) -> { ok, batch, reason }
 *
 * Records a refusal or a proven failure. A `submitted` item may fail only when
 * the caller has checked X and confirmed nothing was scheduled.
 */
function fail(batch, statusId, reasonCode) {
  if (!isRecord(batch) || !Array.isArray(batch.items)) {
    return { ok: false, batch, reason: INVALID_BATCH };
  }
  const index = findIndex(batch, statusId);
  if (index === -1) return { ok: false, batch, reason: NOT_FOUND };
  const state = batch.items[index].state;
  if (state !== 'pending' && state !== 'submitted') {
    return { ok: false, batch, reason: INVALID_STATE };
  }
  const updated = copy(batch);
  updated.items[index].state = 'failed';
  updated.items[index].reason = typeof reasonCode === 'string' && reasonCode.length > 0
    ? reasonCode
    : 'failed';
  return { ok: true, batch: updated, reason: 'ok' };
}

/**
 * stop(batch) -> batch
 *
 * Freezes the batch. State is kept so a later run can inspect it.
 */
function stop(batch) {
  if (!isRecord(batch) || !Array.isArray(batch.items)) return batch;
  const updated = copy(batch);
  updated.stopped = true;
  return updated;
}

/**
 * summary(batch) -> { total, pending, submitted, verified, failed, stopped }
 *
 * `submitted` is the dangerous count: those items may already be on X and must
 * be checked by hand, never retried.
 */
function summary(batch) {
  const base = { total: 0, pending: 0, submitted: 0, verified: 0, failed: 0, stopped: false };
  if (!isRecord(batch) || !Array.isArray(batch.items)) return base;
  const counts = base;
  for (const item of batch.items) {
    counts.total += 1;
    if (item.state === 'pending') counts.pending += 1;
    else if (item.state === 'submitted') counts.submitted += 1;
    else if (item.state === 'verified') counts.verified += 1;
    else if (item.state === 'failed') counts.failed += 1;
  }
  counts.stopped = batch.stopped === true;
  return counts;
}

/**
 * uncertain(batch) -> item[]
 *
 * Items that may have reached X but were not read back. The operator must check
 * these in X's Scheduled posts before doing anything else.
 */
function uncertain(batch) {
  if (!isRecord(batch) || !Array.isArray(batch.items)) return [];
  return batch.items
    .filter((item) => item.state === 'submitted')
    .map((item) => ({ ...item }));
}

module.exports = {
  createBatch,
  next,
  attempt,
  verify,
  fail,
  stop,
  summary,
  uncertain,
  STATES,
  INVALID_SLOTS,
  INVALID_SLOT,
  INVALID_STATUS_ID,
  INVALID_AT,
  DUPLICATE_STATUS_ID,
  INVALID_LIMIT,
  INVALID_BATCH,
  NOT_FOUND,
  INVALID_STATE,
  STOPPED,
};
