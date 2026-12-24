'use strict';

/**
 * Durable-save proof for cleanup (rebuild Stage 8).
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness. A
 * cleanup candidate may only be unlike/unbookmarked when its link is proven
 * saved somewhere the owner can still reach it. Three pools are checked, in
 * order:
 *
 *   - library:      the profile's Library record ids (`library:<handle>`).
 *   - generalQueue: the shared General Queue ids (the Stage C record; an
 *                   empty pool until that workspace exists — an empty pool
 *                   proves nothing, it never fabricates a proof).
 *   - harvested:    the parked photo pool ids (`photos:<handle>`): photos
 *                   harvested from the post are a durable copy of it.
 *
 * Fail closed everywhere: a malformed pool fails the whole call; a non-string
 * pool entry is ignored (junk can never create a proof); an id that matches
 * nothing is `unverified`. The proof carries the pool that proved it
 * (`method`) and the time the caller observed (`at`, passed in — this module
 * never reads the clock), which is exactly the shape `core/cleanup.js`
 * accepts as a verified proof.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_POOLS = 'invalid-pools';
const INVALID_ID = 'invalid-id';
const INVALID_IDS = 'invalid-ids';
const INVALID_AT = 'invalid-at';
const UNVERIFIED = 'unverified';

const POOL_NAMES = Object.freeze(['library', 'generalQueue', 'harvested']);
const MAX_ID = 100;
const MAX_IDS_PER_POOL = 5000;
const CONTROL = /[\u0000-\u001f\u007f]/;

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

function readId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (id.length === 0 || id.length > MAX_ID) return null;
  if (CONTROL.test(id)) return null;
  return id;
}

/**
 * Normalizes one pool into a Set of usable ids. A missing pool is an empty
 * Set (proves nothing); a present-but-malformed pool fails the call.
 */
function readPool(value) {
  if (value === undefined || value === null) return { ok: true, set: new Set() };
  if (!Array.isArray(value)) return { ok: false, reason: INVALID_POOLS };
  if (value.length > MAX_IDS_PER_POOL) return { ok: false, reason: INVALID_POOLS };
  const set = new Set();
  for (const entry of value) {
    const id = readId(entry);
    if (id !== null) set.add(id);
  }
  return { ok: true, set };
}

function readPools(value) {
  if (value === undefined || value === null) {
    return { ok: false, reason: INVALID_POOLS, pools: null };
  }
  if (!isPlainObject(value)) {
    return { ok: false, reason: INVALID_POOLS, pools: null };
  }
  const pools = {};
  for (const name of POOL_NAMES) {
    let raw;
    try {
      raw = value[name];
    } catch (_) {
      return { ok: false, reason: INVALID_POOLS, pools: null };
    }
    const read = readPool(raw);
    if (!read.ok) return { ok: false, reason: read.reason, pools: null };
    pools[name] = read.set;
  }
  return { ok: true, pools, reason: OK };
}

function readAt(value) {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

/**
 * verifySave(id, pools, options) -> { verified: true, method, at }
 *                                  | { verified: false, reason }
 *
 * `options` is `{ at }`: the epoch milliseconds the caller observed the pools
 * (required; a proof without an observation time is not a proof). The pools
 * are checked library -> generalQueue -> harvested; the first pool containing
 * the id proves it.
 */
function verifySave(id, pools, options) {
  const ids = verifyBatch([id], pools, options);
  if (!ids.ok) return { verified: false, reason: ids.reason };
  const proof = ids.proofs[0];
  return proof.verified === true
    ? { verified: true, method: proof.method, at: proof.at }
    : { verified: false, reason: proof.reason };
}

/**
 * verifyBatch(ids, pools, options) -> { ok, proofs: [proof|{verified:false,
 * reason}], reason }
 *
 * Same rules as verifySave for a whole batch; the pools are read once. A
 * malformed id fails the whole call with its index.
 */
function verifyBatch(ids, pools, options) {
  let isArray = false;
  let length = 0;
  try {
    isArray = Array.isArray(ids);
    if (isArray) length = ids.length;
  } catch (_) {
    isArray = false;
  }
  if (!isArray) {
    return { ok: false, proofs: [], reason: INVALID_IDS };
  }

  const poolRead = readPools(pools);
  if (!poolRead.ok) {
    return { ok: false, proofs: [], reason: poolRead.reason };
  }

  let at = null;
  if (isPlainObject(options)) {
    let raw;
    try {
      raw = options.at;
    } catch (_) {
      raw = undefined;
    }
    at = readAt(raw);
  }
  if (at === null) {
    return { ok: false, proofs: [], reason: INVALID_AT };
  }

  const proofs = [];
  const seen = new Set();
  for (let index = 0; index < length; index += 1) {
    let raw;
    try {
      raw = ids[index];
    } catch (_) {
      return { ok: false, proofs: [], reason: INVALID_ID };
    }
    const id = readId(raw);
    if (id === null) {
      return { ok: false, proofs: [], reason: INVALID_ID, index };
    }
    if (seen.has(id)) {
      return { ok: false, proofs: [], reason: 'duplicate-id', index };
    }
    seen.add(id);

    let proven = false;
    let method = null;
    for (const name of POOL_NAMES) {
      if (poolRead.pools[name].has(id)) {
        proven = true;
        method = name === 'generalQueue' ? 'general-queue' : name === 'harvested' ? 'harvested' : 'library';
        break;
      }
    }

    if (proven) proofs.push(Object.freeze({ verified: true, method, at }));
    else proofs.push(Object.freeze({ verified: false, reason: UNVERIFIED }));
  }

  return { ok: true, proofs: Object.freeze(proofs), reason: OK };
}

module.exports = {
  verifySave,
  verifyBatch,
  POOL_NAMES,
  OK,
  INVALID_INPUT,
  INVALID_POOLS,
  INVALID_ID,
  INVALID_IDS,
  INVALID_AT,
  UNVERIFIED,
};
