'use strict';

/**
 * Weighted caption pool, per-media captions, caption-only posts and
 * own-media rotation.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness of its
 * own — the caller supplies the seed for every shuffle.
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
 *
 * Two additions on top of the weighted pool (Stage 6):
 *
 * 1. **Per-media captions.** A caption can carry a `media` key (`any`,
 *    `photo`, `video`, `text`) and/or a `mediaKey` (a file or clip name).
 *    When the caller passes one `items` entry per slot, a slot whose item
 *    matches a `mediaKey` uses that caption; a slot with a `media` uses the
 *    captions filed under that media; anything else falls back to the `any`
 *    captions, then to the whole pool. Draws inside a group do not repeat
 *    until the group is exhausted, then it reshuffles.
 * 2. **Caption-only posts.** A slot item flagged `captionOnly: true` is a post
 *    made of text alone: the plan entry carries `link: false` so the caller
 *    posts the caption with no link.
 *
 * `rotateOwnMedia` covers the owner's own media: it hands out unused entries
 * first, marks the picked ones used, and reshuffles the whole list once every
 * entry has been used. It is pure state in, pure state out; the caller stores
 * the returned entries.
 */

const INVALID_INPUT = 'invalid-input';
const INVALID_COUNT = 'invalid-count';
const INVALID_SEED = 'invalid-seed';
const EMPTY_POOL = 'empty-pool';
const BAD_WEIGHTS = 'bad-weights';
const EMPTY_OWN_MEDIA = 'empty-own-media';

const MEDIA = Object.freeze(['any', 'photo', 'video', 'text']);
const MAX_CAPTION = 1000;
const MAX_MEDIA_KEY = 100;
const MAX_OWN_MEDIA = 500;
const MAX_OWN_MEDIA_URL = 300;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A seeded 32-bit PRNG (mulberry32). The caller owns the seed. */
function makeRandom(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates over a copied array, driven by the seeded PRNG. */
function shuffled(list, seed) {
  const out = list.slice();
  const random = makeRandom(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = out[i];
    out[i] = out[j];
    out[j] = swap;
  }
  return out;
}

/** `any` | `photo` | `video` | `text`, or null for a value we refuse. */
function readMedia(value) {
  if (value === undefined || value === null) return 'any';
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  return MEDIA.indexOf(key) === -1 ? null : key;
}

/**
 * An optional clip/file name a caption is pinned to. Returns `{ ok, key }`
 * because `null` means "no key" as well as "bad key", and the two must not be
 * confused: `{ ok: true, key: null }` is a caption with no pin.
 */
function readMediaKey(value) {
  if (value === undefined || value === null) return { ok: true, key: null };
  if (typeof value !== 'string') return { ok: false, key: null };
  const key = value.trim();
  if (key.length === 0 || key.length > MAX_MEDIA_KEY) return { ok: false, key: null };
  if (key.indexOf('|') !== -1 || key.indexOf('\u0000') !== -1) return { ok: false, key: null };
  return { ok: true, key };
}

/** A caption entry: `{ text, weight?, media?, mediaKey? }`. */
function readCaption(value) {
  if (typeof value === 'string') {
    const text = value.trim();
    return text.length > 0 && text.length <= MAX_CAPTION
      ? { text, weight: null, media: 'any', mediaKey: null }
      : null;
  }
  if (!isRecord(value)) return null;
  if (typeof value.text !== 'string') return null;
  const text = value.text.trim();
  if (text.length === 0 || text.length > MAX_CAPTION) return null;
  let weight = null;
  if (value.weight !== undefined && value.weight !== null) {
    if (!Number.isSafeInteger(value.weight) || value.weight < 0) return null;
    weight = value.weight;
  }
  const media = readMedia(value.media);
  if (media === null) return null;
  const key = readMediaKey(value.mediaKey);
  if (!key.ok) return null;
  return { text, weight, media, mediaKey: key.key };
}

function readPool(value) {
  if (!Array.isArray(value)) return null;
  const pool = [];
  const seen = new Set();
  for (const entry of value) {
    const caption = readCaption(entry);
    if (caption === null) return null;
    // The same text under two media (or two clip names) is two captions; the
    // same text twice in the same group is a mistake.
    const signature = caption.text + '\u0000' + caption.media + '\u0000' + (caption.mediaKey || '');
    if (seen.has(signature)) return null;
    seen.add(signature);
    pool.push(caption);
  }
  return pool;
}

/** One slot's request: which media it wants, which clip it names, or text only. */
function readSlot(value) {
  if (value === undefined || value === null) {
    return { media: 'any', mediaKey: null, captionOnly: false };
  }
  if (!isRecord(value)) return null;
  const media = readMedia(value.media);
  if (media === null) return null;
  const key = readMediaKey(value.mediaKey);
  if (!key.ok) return null;
  return { media, mediaKey: key.key, captionOnly: value.captionOnly === true };
}

/**
 * buildPlan({ captions, count, seed, items }) ->
 *   { ok, plan: [{ text, caption, media, mediaKey, link, captionOnly }], reason }
 *
 * - `captions` is the pool: strings or `{ text, weight, media, mediaKey }`.
 * - `count` is how many posts this run publishes (1 or more).
 * - `seed` makes every shuffle reproducible.
 * - `items` is optional. Without it the weighted assignment runs exactly as
 *   before (no media, no caption-only). With one entry per slot, each slot
 *   resolves its own caption:
 *
 *   1. a caption pinned to the slot's `mediaKey` (per-media caption);
 *   2. else captions filed under the slot's `media` (photo / video / text);
 *   3. else the `any` captions;
 *   4. else the whole pool, so a run never stops for a missing group.
 *
 *   Draws inside the chosen group do not repeat until it is exhausted, then
 *   the group reshuffles. A slot flagged `captionOnly: true` comes back with
 *   `link: false` — the caller posts the caption and nothing else.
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

  let items = null;
  if (input.items !== undefined && input.items !== null) {
    if (!Array.isArray(input.items) || input.items.length > count) {
      return failure(INVALID_INPUT);
    }
    items = [];
    for (const entry of input.items) {
      const slot = readSlot(entry);
      if (slot === null) return failure(INVALID_INPUT);
      items.push(slot);
    }
  }

  if (items === null || items.length === 0) {
    return weightedPlan(pool, count, seed);
  }
  return mediaPlan(pool, count, seed, items);
}

/** The legacy weighted assignment, unchanged. */
function weightedPlan(pool, count, seed) {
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
      plan.push(plainEntry(c));
    }
  }

  if (leftover > 0 && remainingPool.length > 0) {
    const random = makeRandom(seed);
    const deal = [];
    for (let i = 0; i < leftover; i += 1) {
      deal.push(remainingPool[Math.floor(random() * remainingPool.length)]);
    }
    for (const c of deal) {
      plan.push(plainEntry(c));
    }
  }

  // The plan must be exactly `count` long; trim or cycle if rounding drifts.
  while (plan.length > count) plan.pop();
  let cycle = 0;
  while (plan.length < count) {
    plan.push(plainEntry(pool[cycle % pool.length]));
    cycle += 1;
  }

  // Shuffle the whole plan so identical captions do not clump at the top.
  const shuffledPlan = shuffled(plan, (seed ^ 0x9e3779b9) >>> 0);

  return { ok: true, plan: shuffledPlan, reason: 'ok' };
}

function plainEntry(caption) {
  return {
    text: caption.text,
    caption: caption.text,
    media: caption.media,
    mediaKey: caption.mediaKey,
    link: true,
    captionOnly: false,
  };
}

/**
 * Media-aware assignment. `decks` keeps one non-repeating draw order per
 * group signature; a group that runs out reshuffles with a fresh seed derived
 * from the run seed and the reshuffle count, so the same inputs still give the
 * same plan.
 */
function mediaPlan(pool, count, seed, items) {
  const decks = new Map();

  function groupFor(slot) {
    if (slot.mediaKey !== null) {
      const keyed = pool.filter((c) => c.mediaKey === slot.mediaKey);
      if (keyed.length > 0) return { key: 'key:' + slot.mediaKey, list: keyed };
    }
    if (slot.media !== 'any') {
      const filed = pool.filter((c) => c.media === slot.media && c.mediaKey === null);
      if (filed.length > 0) return { key: 'media:' + slot.media, list: filed };
      const general = pool.filter((c) => c.media === 'any' && c.mediaKey === null);
      if (general.length > 0) return { key: 'media:any', list: general };
    }
    return { key: 'pool', list: pool };
  }

  function draw(group) {
    let deck = decks.get(group.key);
    if (deck === undefined) {
      deck = { order: shuffled(group.list.map((_, index) => index), seed), cursor: 0, reshuffles: 0 };
      decks.set(group.key, deck);
    }
    if (deck.cursor >= deck.order.length) {
      deck.reshuffles += 1;
      deck.order = shuffled(
        group.list.map((_, index) => index),
        (seed + deck.reshuffles * 0x9e3779b9) >>> 0
      );
      deck.cursor = 0;
    }
    return group.list[deck.order[deck.cursor++]];
  }

  const plan = [];
  for (let index = 0; index < count; index += 1) {
    const slot = items[index] === undefined
      ? { media: 'any', mediaKey: null, captionOnly: false }
      : items[index];
    const caption = draw(groupFor(slot));
    const entry = plainEntry(caption);
    entry.media = slot.captionOnly ? 'text' : caption.media;
    entry.link = !slot.captionOnly;
    entry.captionOnly = slot.captionOnly;
    plan.push(entry);
  }

  return { ok: true, plan, reason: 'ok' };
}

function failure(reason) {
  return { ok: false, plan: [], reason };
}

/** One own-media entry: `{ key, url?, used? }`. */
function readOwnEntry(value) {
  if (!isRecord(value)) return null;
  if (typeof value.key !== 'string') return null;
  const key = value.key.trim();
  if (key.length === 0 || key.length > MAX_MEDIA_KEY) return null;
  if (key.indexOf('|') !== -1 || key.indexOf('\u0000') !== -1) return null;
  let url = null;
  if (value.url !== undefined && value.url !== null) {
    if (typeof value.url !== 'string') return null;
    url = value.url.trim();
    if (url.length === 0 || url.length > MAX_OWN_MEDIA_URL) return null;
    if (!/^https?:\/\//i.test(url) && url.charAt(0) !== '/') return null;
  }
  let used = false;
  if (value.used !== undefined && value.used !== null) {
    if (typeof value.used !== 'boolean') return null;
    used = value.used;
  }
  return { key, url, used };
}

function readOwnMedia(value) {
  if (!Array.isArray(value) || value.length > MAX_OWN_MEDIA) return null;
  const entries = [];
  const seen = new Set();
  for (const entry of value) {
    const clean = readOwnEntry(entry);
    if (clean === null) return null;
    if (seen.has(clean.key)) return null;
    seen.add(clean.key);
    entries.push(clean);
  }
  return entries;
}

/**
 * rotateOwnMedia({ entries, count, seed }) ->
 *   { ok, picks: [{ index, key, url }], entries, reshuffled, reason }
 *
 * Own-media rotation: hand out `count` entries that have not been used yet,
 * in a seeded random order, and mark them used in the returned `entries`
 * (the input is never mutated). When every entry is used the whole list
 * reshuffles and starts again, with `reshuffled: true` so the caller can say
 * so. `picks` is shorter than `count` only when fewer unused entries remain;
 * the caller asks again for the rest.
 */
function rotateOwnMedia(input) {
  if (!isRecord(input)) return failure(EMPTY_OWN_MEDIA);

  const count = input.count;
  if (!Number.isSafeInteger(count) || count < 1) return failure(INVALID_COUNT);

  const seed = input.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    return failure(INVALID_SEED);
  }

  const entries = readOwnMedia(input.entries);
  if (entries === null) return failure(INVALID_INPUT);
  if (entries.length === 0) return failure(EMPTY_OWN_MEDIA);

  const state = entries.map((entry) => ({ ...entry }));
  const unused = [];
  for (let index = 0; index < state.length; index += 1) {
    if (!state[index].used) unused.push(index);
  }

  let reshuffled = false;
  let order;
  if (unused.length === 0) {
    reshuffled = true;
    for (const entry of state) entry.used = false;
    order = shuffled(
      state.map((_, index) => index),
      (seed ^ 0x51ed270b) >>> 0
    );
  } else {
    order = shuffled(unused, seed);
  }

  const picks = [];
  const take = order.slice(0, count);
  for (const index of take) {
    picks.push({ index, key: state[index].key, url: state[index].url });
    state[index].used = true;
  }

  return { ok: true, picks, entries: state, reshuffled, reason: 'ok' };
}

module.exports = {
  buildPlan,
  rotateOwnMedia,
  readCaption,
  MEDIA,
  MAX_CAPTION,
  MAX_MEDIA_KEY,
  MAX_OWN_MEDIA,
  DEFAULT_CEILING: undefined,
  INVALID_INPUT,
  INVALID_COUNT,
  INVALID_SEED,
  EMPTY_POOL,
  EMPTY_OWN_MEDIA,
  BAD_WEIGHTS,
};
