'use strict';

/**
 * Weighted caption pool.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness of its
 * own — the caller supplies the seed for the shuffle.
 *
 * The owner's model: a pool of captions, some used more than others. In a run
 * of 10 posts, caption 1 might take 7 slots, caption 2 one slot, and the
 * remaining 2 slots are shuffled between the rest. `buildPlan` turns the
 * weighted pool into that exact slot assignment.
 *
 * Weights are "how many of this run's slots I want this caption to take". A
 * caption without a weight shares the leftover slots evenly (shuffled). If the
 * weights overshoot the run, they are scaled down proportionally; if they
 * undershoot, the leftover slots go to the unweighted captions.
 */

const INVALID_INPUT = 'invalid-input';
const INVALID_COUNT = 'invalid-count';
const INVALID_SEED = 'invalid-seed';
const EMPTY_POOL = 'empty-pool';
const BAD_WEIGHTS = 'bad-weights';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A caption entry: `{ text, weight? }`. Text is trimmed and bounded. */
function readCaption(value) {
  if (typeof value === 'string') {
    const text = value.trim();
    return text.length > 0 && text.length <= 1000 ? { text, weight: null } : null;
  }
  if (!isRecord(value)) return null;
  if (typeof value.text !== 'string') return null;
  const text = value.text.trim();
  if (text.length === 0 || text.length > 1000) return null;
  if (value.weight === undefined || value.weight === null) {
    return { text, weight: null };
  }
  if (!Number.isSafeInteger(value.weight) || value.weight < 0) return null;
  return { text, weight: value.weight };
}

function readPool(value) {
  if (!Array.isArray(value)) return null;
  const pool = [];
  const seen = new Set();
  for (const entry of value) {
    const caption = readCaption(entry);
    if (caption === null) return null;
    if (seen.has(caption.text)) return null;
    seen.add(caption.text);
    pool.push(caption);
  }
  return pool;
}

/**
 * buildPlan({ captions, count, seed }) ->
 *   { ok, plan: [{ text, caption }], reason }
 *
 * - `captions` is the pool: strings or `{ text, weight }` records.
 * - `count` is how many posts this run publishes (1 or more).
 * - `seed` makes the shuffle reproducible.
 * - The returned `plan` is `count` entries in posting order. Each entry is
 *   `{ text, caption }` — `caption` is the pool text it came from (identical
 *   to `text`; kept explicit for the caller's logging).
 *
 * Assignment order:
 * 1. Weighted captions take their share first, largest weight first.
 * 2. If the weights overshoot `count`, every weight is scaled by
 *    `count / totalWeight` (largest-remainder so the total lands exactly).
 * 3. Leftover slots (weights undershoot, or unweighted captions) are shuffled
 *    between the remaining captions and dealt one per slot.
 */
function buildPlan(input) {
  if (!isRecord(input)) return failure(INVALID_INPUT);

  const count = input.count;
  if (!Number.isSafeInteger(count) || count < 1) return failure(INVALID_COUNT);

  const seed = input.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    return failure(INVALID_SEED);
  }

  const pool = readPool(input.captions);
  if (pool === null) return failure(INVALID_INPUT);
  if (pool.length === 0) return failure(EMPTY_POOL);

  const weighted = pool.filter((c) => c.weight !== null && c.weight > 0);
  const unweighted = pool.filter((c) => c.weight === null || c.weight === 0);
  const totalWeight = weighted.reduce((sum, c) => sum + c.weight, 0);

  let assignment = new Map(); // caption text -> slots taken
  let filled = 0;

  if (totalWeight > count) {
    // Scale down with largest remainder so the slots total exactly `count`.
    const scaled = weighted.map((c) => ({
      caption: c,
      exact: (c.weight / totalWeight) * count,
    }));
    let given = 0;
    const remainders = [];
    for (const entry of scaled) {
      const floor = Math.floor(entry.exact);
      assignment.set(entry.caption.text, floor);
      given += floor;
      remainders.push({ text: entry.caption.text, remainder: entry.exact - floor });
    }
    remainders.sort((a, b) => b.remainder - a.remainder);
    let left = count - given;
    for (const entry of remainders) {
      if (left <= 0) break;
      assignment.set(entry.text, assignment.get(entry.text) + 1);
      left -= 1;
    }
    filled = count;
  } else {
    for (const c of weighted) {
      assignment.set(c.text, c.weight);
    }
    filled = totalWeight;
  }

  // Leftover slots: shuffled between the unweighted captions (and weighted
  // captions that have not hit their weight when undershot — handled by the
  // unweighted deal below, which cycles the whole remaining pool).
  const leftover = count - filled;
  const remainingPool = unweighted.length > 0
    ? unweighted
    : weighted; // weights undershot and nothing unweighted: cycle weighted

  const plan = [];
  for (const c of pool) {
    const slots = assignment.get(c.text) || 0;
    for (let i = 0; i < slots; i += 1) {
      plan.push({ text: c.text, caption: c.text });
    }
  }

  if (leftover > 0 && remainingPool.length > 0) {
    let state = seed >>> 0;
    function random() {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    }
    const deal = [];
    for (let i = 0; i < leftover; i += 1) {
      deal.push(remainingPool[Math.floor(random() * remainingPool.length)]);
    }
    for (const c of deal) {
      plan.push({ text: c.text, caption: c.text });
    }
  }

  // The plan must be exactly `count` long; trim or cycle if rounding drifts.
  while (plan.length > count) plan.pop();
  let cycle = 0;
  while (plan.length < count) {
    plan.push({ text: pool[cycle % pool.length].text, caption: pool[cycle % pool.length].text });
    cycle += 1;
  }

  // Shuffle the whole plan so identical captions do not clump at the top.
  let shuffleState = (seed ^ 0x9e3779b9) >>> 0;
  function shuffleRandom() {
    shuffleState = (shuffleState + 0x6d2b79f5) >>> 0;
    let value = shuffleState;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }
  for (let i = plan.length - 1; i > 0; i -= 1) {
    const j = Math.floor(shuffleRandom() * (i + 1));
    [plan[i], plan[j]] = [plan[j], plan[i]];
  }

  return { ok: true, plan, reason: 'ok' };
}

function failure(reason) {
  return { ok: false, plan: [], reason };
}

module.exports = {
  buildPlan,
  readCaption,
  DEFAULT_CEILING: undefined,
  INVALID_INPUT,
  INVALID_COUNT,
  INVALID_SEED,
  EMPTY_POOL,
  BAD_WEIGHTS,
};
