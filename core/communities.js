'use strict';

/**
 * Community collections and per-session allocation.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The owner wants Communities to be a first-class posting surface: named
 * collections of communities, one collection assigned to each posting session,
 * and a plan that spreads the queue across those communities without posting
 * the same link to the same community twice.
 *
 * This module owns the data shape and the allocation. It does not know whether
 * X can schedule a community post; the adapter probes that on live X and the
 * planner is identical either way (scheduled handoff or post-now fallback).
 */

const INVALID_STATE = 'invalid-state';
const INVALID_COLLECTION = 'invalid-collection';
const INVALID_COMMUNITY = 'invalid-community';
const INVALID_NAME = 'invalid-name';
const DUPLICATE = 'duplicate';
const COLLECTION_FULL = 'collection-full';
const TOO_MANY_COLLECTIONS = 'too-many-collections';
const UNKNOWN_COLLECTION = 'unknown-collection';
const INVALID_SESSION = 'invalid-session';
const INVALID_QUEUE = 'invalid-queue';
const INVALID_COUNT = 'invalid-count';
const EMPTY_QUEUE = 'empty-queue';
const EMPTY_COLLECTION = 'empty-collection';

const MAX_COLLECTIONS = 5;
const MAX_COMMUNITIES = 50;
const MAX_NAME = 40;
const MAX_COMMUNITY_NAME = 60;
const MAX_PER_COMMUNITY = 10;
const DEFAULT_PER_COMMUNITY = 3;
const MAX_SESSIONS = 12;
const MAX_DONE_PER_COMMUNITY = 5000;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readName(value, max) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length === 0 || name.length > max) return null;
  return name;
}

/**
 * normalizeCommunity(value) -> { id, name, url } | null
 *
 * Accepts a bare numeric id, `x.com/i/communities/<id>`, or
 * `x.com/<handle>/communities/<id>` (with or without scheme), and records.
 * The canonical URL is always `/i/communities/<id>`, which works for any
 * member regardless of the community's vanity handle.
 */
function normalizeCommunity(value) {
  let raw = value;
  let label = null;
  if (isRecord(value)) {
    raw = value.url !== undefined && value.url !== null ? value.url : value.id;
    if (value.name !== undefined && value.name !== null) {
      label = readName(value.name, MAX_COMMUNITY_NAME);
      if (label === null) return null;
    }
  }
  // JSON round-trips a numeric id as a number; accept it without losing digits.
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    raw = String(raw);
  }
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || text.length > 300) return null;

  let id = null;
  if (/^[0-9]{1,20}$/.test(text)) {
    id = text;
  } else {
    const match = text.match(
      /^(?:(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com)?\/?(?:i|([A-Za-z0-9_]{1,15}))\/communities\/([0-9]{1,20})(?:[/?#].*)?$/i
    );
    if (!match) return null;
    id = match[2];
  }
  if (id === null) return null;
  return {
    id,
    name: label === null ? 'Community ' + id : label,
    url: 'https://x.com/i/communities/' + id,
  };
}

function emptyState(handle) {
  return {
    version: 1,
    handle:
      typeof handle === 'string' && handle.trim().length > 0
        ? handle.trim().toLowerCase()
        : null,
    collections: [],
    sessions: {},
  };
}

function readCollection(value) {
  if (!isRecord(value)) return { ok: false, reason: INVALID_COLLECTION };
  const name = readName(value.name, MAX_NAME);
  if (name === null) return { ok: false, reason: INVALID_NAME };
  if (!Array.isArray(value.communities)) return { ok: false, reason: INVALID_COLLECTION };
  if (value.communities.length > MAX_COMMUNITIES) {
    return { ok: false, reason: COLLECTION_FULL };
  }
  const communities = [];
  const seen = new Set();
  for (const entry of value.communities) {
    const community = normalizeCommunity(entry);
    if (community === null) return { ok: false, reason: INVALID_COMMUNITY };
    if (seen.has(community.id)) return { ok: false, reason: DUPLICATE };
    seen.add(community.id);
    communities.push(community);
  }
  return { ok: true, collection: { name, communities } };
}

/**
 * parseState(value) -> { ok, state, reason }
 *
 * Strict: an unknown session, a duplicate collection name, or a bad community
 * refuses the whole record instead of dropping data silently.
 */
function parseState(value) {
  if (value === undefined || value === null) {
    return { ok: true, state: emptyState(null), reason: 'ok' };
  }
  if (!isRecord(value)) return { ok: false, state: null, reason: INVALID_STATE };
  const handle =
    typeof value.handle === 'string' && value.handle.trim().length > 0
      ? value.handle.trim().toLowerCase()
      : null;
  const rawCollections = value.collections === undefined || value.collections === null
    ? []
    : value.collections;
  if (!Array.isArray(rawCollections)) {
    return { ok: false, state: null, reason: INVALID_STATE };
  }
  if (rawCollections.length > MAX_COLLECTIONS) {
    return { ok: false, state: null, reason: TOO_MANY_COLLECTIONS };
  }
  const collections = [];
  const names = new Set();
  for (const entry of rawCollections) {
    const parsed = readCollection(entry);
    if (!parsed.ok) return { ok: false, state: null, reason: parsed.reason };
    const key = parsed.collection.name.toLowerCase();
    if (names.has(key)) return { ok: false, state: null, reason: DUPLICATE };
    names.add(key);
    collections.push(parsed.collection);
  }

  const rawSessions = value.sessions === undefined || value.sessions === null
    ? {}
    : value.sessions;
  if (!isRecord(rawSessions)) return { ok: false, state: null, reason: INVALID_STATE };
  const sessions = {};
  for (const key of Object.keys(rawSessions)) {
    const number = Number(key);
    if (!Number.isSafeInteger(number) || number < 1 || number > MAX_SESSIONS) {
      return { ok: false, state: null, reason: INVALID_SESSION };
    }
    const target = rawSessions[key];
    if (target === null || target === undefined || target === '') continue;
    const name = readName(target, MAX_NAME);
    if (name === null) return { ok: false, state: null, reason: INVALID_SESSION };
    if (!names.has(name.toLowerCase())) {
      return { ok: false, state: null, reason: UNKNOWN_COLLECTION };
    }
    sessions[String(number)] = name;
  }

  return { ok: true, state: { version: 1, handle, collections, sessions }, reason: 'ok' };
}

function addCollection(state, value) {
  const parsed = parseState(state);
  if (!parsed.ok) return { ok: false, state, reason: parsed.reason };
  const current = parsed.state;
  if (current.collections.length >= MAX_COLLECTIONS) {
    return { ok: false, state, reason: TOO_MANY_COLLECTIONS };
  }
  const collection = readCollection(value);
  if (!collection.ok) return { ok: false, state, reason: collection.reason };
  const key = collection.collection.name.toLowerCase();
  if (current.collections.some((entry) => entry.name.toLowerCase() === key)) {
    return { ok: false, state, reason: DUPLICATE };
  }
  return {
    ok: true,
    state: {
      version: current.version,
      handle: current.handle,
      collections: current.collections.concat([collection.collection]),
      sessions: current.sessions,
    },
    reason: 'ok',
  };
}

function removeCollection(state, name) {
  const parsed = parseState(state);
  if (!parsed.ok) return { ok: false, state, removed: false, reason: parsed.reason };
  const current = parsed.state;
  const wanted = readName(name, MAX_NAME);
  if (wanted === null) return { ok: false, state, removed: false, reason: INVALID_NAME };
  const kept = current.collections.filter(
    (entry) => entry.name.toLowerCase() !== wanted.toLowerCase()
  );
  const removed = kept.length !== current.collections.length;
  if (!removed) {
    return { ok: true, state: current, removed: false, reason: 'not-found' };
  }
  const sessions = {};
  for (const key of Object.keys(current.sessions)) {
    if (current.sessions[key].toLowerCase() !== wanted.toLowerCase()) {
      sessions[key] = current.sessions[key];
    }
  }
  return {
    ok: true,
    state: {
      version: current.version,
      handle: current.handle,
      collections: kept,
      sessions,
    },
    removed: true,
    reason: 'ok',
  };
}

function addCommunity(state, collectionName, value) {
  const parsed = parseState(state);
  if (!parsed.ok) return { ok: false, state, reason: parsed.reason };
  const current = parsed.state;
  const wanted = readName(collectionName, MAX_NAME);
  if (wanted === null) return { ok: false, state, reason: INVALID_NAME };
  const index = current.collections.findIndex(
    (entry) => entry.name.toLowerCase() === wanted.toLowerCase()
  );
  if (index === -1) return { ok: false, state, reason: UNKNOWN_COLLECTION };
  const community = normalizeCommunity(value);
  if (community === null) return { ok: false, state, reason: INVALID_COMMUNITY };
  const target = current.collections[index];
  if (target.communities.some((entry) => entry.id === community.id)) {
    return { ok: false, state, reason: DUPLICATE };
  }
  if (target.communities.length >= MAX_COMMUNITIES) {
    return { ok: false, state, reason: COLLECTION_FULL };
  }
  const collections = current.collections.slice();
  collections[index] = {
    name: target.name,
    communities: target.communities.concat([community]),
  };
  return {
    ok: true,
    state: {
      version: current.version,
      handle: current.handle,
      collections,
      sessions: current.sessions,
    },
    reason: 'ok',
  };
}

function removeCommunity(state, collectionName, id) {
  const parsed = parseState(state);
  if (!parsed.ok) return { ok: false, state, removed: false, reason: parsed.reason };
  const current = parsed.state;
  const wanted = readName(collectionName, MAX_NAME);
  if (wanted === null) return { ok: false, state, removed: false, reason: INVALID_NAME };
  const index = current.collections.findIndex(
    (entry) => entry.name.toLowerCase() === wanted.toLowerCase()
  );
  if (index === -1) {
    return { ok: false, state, removed: false, reason: UNKNOWN_COLLECTION };
  }
  const community = normalizeCommunity(id);
  if (community === null) {
    return { ok: false, state, removed: false, reason: INVALID_COMMUNITY };
  }
  const target = current.collections[index];
  const kept = target.communities.filter((entry) => entry.id !== community.id);
  const removed = kept.length !== target.communities.length;
  if (!removed) return { ok: true, state: current, removed: false, reason: 'not-found' };
  const collections = current.collections.slice();
  collections[index] = { name: target.name, communities: kept };
  return {
    ok: true,
    state: {
      version: current.version,
      handle: current.handle,
      collections,
      sessions: current.sessions,
    },
    removed: true,
    reason: 'ok',
  };
}

/**
 * setSession(state, session, collectionName) -> { ok, state, reason }
 *
 * `collectionName` of null or '' clears the mapping. Session numbers are
 * 1..12 and must name an existing collection.
 */
function setSession(state, session, collectionName) {
  const parsed = parseState(state);
  if (!parsed.ok) return { ok: false, state, reason: parsed.reason };
  const current = parsed.state;
  const number = Number(session);
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_SESSIONS) {
    return { ok: false, state, reason: INVALID_SESSION };
  }
  const sessions = {};
  for (const key of Object.keys(current.sessions)) sessions[key] = current.sessions[key];
  if (collectionName === null || collectionName === undefined || collectionName === '') {
    delete sessions[String(number)];
    return {
      ok: true,
      state: {
        version: current.version,
        handle: current.handle,
        collections: current.collections,
        sessions,
      },
      reason: 'ok',
    };
  }
  const name = readName(collectionName, MAX_NAME);
  if (name === null) return { ok: false, state, reason: INVALID_NAME };
  const match = current.collections.find(
    (entry) => entry.name.toLowerCase() === name.toLowerCase()
  );
  if (!match) return { ok: false, state, reason: UNKNOWN_COLLECTION };
  sessions[String(number)] = match.name;
  return {
    ok: true,
    state: {
      version: current.version,
      handle: current.handle,
      collections: current.collections,
      sessions,
    },
    reason: 'ok',
  };
}

/** readQueue(value) -> [{ id, url }] | null. Numeric ids only. */
function readQueue(value) {
  if (!Array.isArray(value)) return null;
  if (value.length > 5000) return null;
  const queue = [];
  const seen = new Set();
  for (const entry of value) {
    let id;
    let url = null;
    if (typeof entry === 'string') {
      id = entry.trim();
    } else if (isRecord(entry)) {
      id = typeof entry.id === 'string' ? entry.id.trim() : entry.id;
      if (entry.url !== undefined && entry.url !== null) {
        if (typeof entry.url !== 'string' || entry.url.length === 0 || entry.url.length > 2048) {
          return null;
        }
        url = entry.url;
      }
    } else {
      return null;
    }
    if (typeof id !== 'string' || !/^[0-9]{1,20}$/.test(id)) return null;
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push({ id, url });
  }
  return queue;
}

function readDone(value) {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) return null;
  const done = {};
  for (const key of Object.keys(value)) {
    if (!/^[0-9]{1,20}$/.test(key)) return null;
    const list = value[key];
    if (!Array.isArray(list)) return null;
    const ids = [];
    for (const id of list) {
      if (typeof id !== 'string' || !/^[0-9]{1,20}$/.test(id)) return null;
      ids.push(id);
    }
    done[key] = ids;
  }
  return done;
}

/**
 * buildPlan({ state, session, collection, queue, perCommunity, done }) ->
 *   { ok, plan, reason, communities, perCommunity }
 *
 * Plan entry: `{ position, communityId, communityName, communityUrl, id, link }`.
 *
 * Each community takes up to `perCommunity` queue items, starting at a
 * different offset per community so the top of the queue is not posted to
 * every community. Items already posted to that community (`done`) are
 * skipped. The same item may go to different communities; it is never
 * repeated inside one community.
 */
function buildPlan(input) {
  if (!isRecord(input)) return failure(INVALID_STATE);
  const parsed = parseState(input.state);
  if (!parsed.ok) return failure(parsed.reason);
  const state = parsed.state;

  let collectionName = input.collection;
  if (collectionName === undefined || collectionName === null || collectionName === '') {
    const session = Number(input.session);
    if (!Number.isSafeInteger(session) || session < 1 || session > MAX_SESSIONS) {
      return failure(INVALID_SESSION);
    }
    collectionName = state.sessions[String(session)] || null;
  }
  if (collectionName === null || collectionName === undefined) {
    return failure(UNKNOWN_COLLECTION);
  }
  const collection = state.collections.find(
    (entry) => entry.name.toLowerCase() === String(collectionName).trim().toLowerCase()
  );
  if (!collection) return failure(UNKNOWN_COLLECTION);

  let perCommunity = DEFAULT_PER_COMMUNITY;
  if (input.perCommunity !== undefined && input.perCommunity !== null) {
    perCommunity = Number(input.perCommunity);
    if (!Number.isSafeInteger(perCommunity) || perCommunity < 1 || perCommunity > MAX_PER_COMMUNITY) {
      return failure(INVALID_COUNT);
    }
  }

  const queue = readQueue(input.queue);
  if (queue === null) return failure(INVALID_QUEUE);
  if (queue.length === 0) return failure(EMPTY_QUEUE);
  if (collection.communities.length === 0) return failure(EMPTY_COLLECTION);

  const done = readDone(input.done);
  if (done === null) return failure(INVALID_STATE);

  const plan = [];
  collection.communities.forEach((community, communityIndex) => {
    const finished = new Set(done[community.id] || []);
    const offset = queue.length === 0 ? 0 : (communityIndex * perCommunity) % queue.length;
    let taken = 0;
    for (let step = 0; step < queue.length && taken < perCommunity; step += 1) {
      const item = queue[(offset + step) % queue.length];
      if (finished.has(item.id)) continue;
      plan.push({
        position: plan.length,
        communityId: community.id,
        communityName: community.name,
        communityUrl: community.url,
        id: item.id,
        link: item.url,
      });
      taken += 1;
    }
  });

  return {
    ok: true,
    plan,
    reason: plan.length === 0 ? 'nothing-new' : 'ok',
    communities: collection.communities.length,
    perCommunity,
  };
}

/** markDone(done, plan) -> new done map. Never mutates the input. */
function markDone(done, plan) {
  const current = readDone(done);
  if (current === null) return null;
  if (!Array.isArray(plan)) return null;
  const next = {};
  for (const key of Object.keys(current)) next[key] = current[key].slice();
  for (const entry of plan) {
    if (!isRecord(entry)) return null;
    const communityId = entry.communityId;
    const id = entry.id;
    if (typeof communityId !== 'string' || !/^[0-9]{1,20}$/.test(communityId)) return null;
    if (typeof id !== 'string' || !/^[0-9]{1,20}$/.test(id)) return null;
    const list = next[communityId] ? next[communityId].slice() : [];
    if (!list.includes(id)) list.push(id);
    while (list.length > MAX_DONE_PER_COMMUNITY) list.shift();
    next[communityId] = list;
  }
  return next;
}

function failure(reason) {
  return { ok: false, plan: [], reason, communities: 0, perCommunity: 0 };
}

module.exports = {
  normalizeCommunity,
  emptyState,
  parseState,
  addCollection,
  removeCollection,
  addCommunity,
  removeCommunity,
  setSession,
  readQueue,
  buildPlan,
  markDone,
  MAX_COLLECTIONS,
  MAX_COMMUNITIES,
  MAX_NAME,
  MAX_COMMUNITY_NAME,
  MAX_PER_COMMUNITY,
  DEFAULT_PER_COMMUNITY,
  MAX_SESSIONS,
  INVALID_STATE,
  INVALID_COLLECTION,
  INVALID_COMMUNITY,
  INVALID_NAME,
  DUPLICATE,
  COLLECTION_FULL,
  TOO_MANY_COLLECTIONS,
  UNKNOWN_COLLECTION,
  INVALID_SESSION,
  INVALID_QUEUE,
  INVALID_COUNT,
  EMPTY_QUEUE,
  EMPTY_COLLECTION,
};
