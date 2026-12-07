'use strict';

/**
 * Saved harvest accounts.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The owner harvests from a rights holder and their employees. This module
 * keeps that list well-formed: X handles only, no duplicates, no reserved
 * routes, a bounded size. The adapter stores the list per profile and walks
 * it one account at a time; nothing here touches X or storage.
 */

const INVALID_LIST = 'invalid-list';
const INVALID_HANDLE = 'invalid-handle';
const DUPLICATE = 'duplicate';
const LIST_FULL = 'list-full';

const MAX_SOURCES = 100;
const MAX_HANDLE = 15;

const RESERVED = [
  'home', 'explore', 'search', 'notifications', 'messages', 'i', 'settings',
  'compose', 'intent', 'personalization', 'content', 'help', 'welcome',
  'logout', 'login', 'signup', 'communities', 'community', 'web', 'share',
];

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** '@Alice_', 'alice_', 'https://x.com/Alice_' -> 'alice_'; else null. */
function normalizeHandle(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (text.length === 0 || text.length > 200) return null;
  const url = text.match(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([^/?#]+)/i);
  if (url) text = url[1];
  text = text.replace(/^@+/, '');
  if (!/^[A-Za-z0-9_]{1,15}$/.test(text)) return null;
  const handle = text.toLowerCase();
  if (RESERVED.includes(handle)) return null;
  return handle;
}

function emptyList(handle) {
  return {
    version: 1,
    handle: typeof handle === 'string' && handle.trim().length > 0 ? handle.trim().toLowerCase() : null,
    sources: [],
  };
}

function parseList(value) {
  if (value === undefined || value === null) return { ok: true, list: emptyList(null), reason: 'ok' };
  if (!isRecord(value)) return { ok: false, list: null, reason: INVALID_LIST };
  const handle = typeof value.handle === 'string' && value.handle.trim().length > 0
    ? value.handle.trim().toLowerCase()
    : null;
  if (value.sources === undefined || value.sources === null) {
    return { ok: true, list: emptyList(handle), reason: 'ok' };
  }
  if (!Array.isArray(value.sources)) return { ok: false, list: null, reason: INVALID_LIST };
  if (value.sources.length > MAX_SOURCES) return { ok: false, list: null, reason: INVALID_LIST };
  const sources = [];
  const seen = new Set();
  for (const entry of value.sources) {
    // Entries are stored as `{ handle }`; plain strings are accepted too so a
    // pasted or hand-written list parses the same way.
    const raw = isRecord(entry) ? entry.handle : entry;
    const handleOut = normalizeHandle(raw);
    if (handleOut === null) return { ok: false, list: null, reason: INVALID_HANDLE };
    if (seen.has(handleOut)) return { ok: false, list: null, reason: DUPLICATE };
    seen.add(handleOut);
    sources.push({ handle: handleOut });
  }
  return { ok: true, list: { version: 1, handle, sources }, reason: 'ok' };
}

/**
 * addHandle(list, value) -> { ok, list, reason }
 *
 * Normalizes, refuses duplicates and a full list. Never mutates the input.
 */
function addHandle(list, value) {
  const parsed = parseList(list);
  if (!parsed.ok) return { ok: false, list, reason: parsed.reason };
  const handle = normalizeHandle(value);
  if (handle === null) return { ok: false, list, reason: INVALID_HANDLE };
  const current = parsed.list;
  if (current.sources.some((entry) => entry.handle === handle)) {
    return { ok: false, list, reason: DUPLICATE };
  }
  if (current.sources.length >= MAX_SOURCES) {
    return { ok: false, list, reason: LIST_FULL };
  }
  return {
    ok: true,
    list: {
      version: current.version,
      handle: current.handle,
      sources: current.sources.concat([{ handle }]),
    },
    reason: 'ok',
  };
}

/** removeHandle(list, value) -> { ok, list, removed, reason } */
function removeHandle(list, value) {
  const parsed = parseList(list);
  if (!parsed.ok) return { ok: false, list, removed: false, reason: parsed.reason };
  const handle = normalizeHandle(value);
  if (handle === null) return { ok: false, list, removed: false, reason: INVALID_HANDLE };
  const sources = parsed.list.sources.filter((entry) => entry.handle !== handle);
  const removed = sources.length !== parsed.list.sources.length;
  return {
    ok: true,
    list: { version: parsed.list.version, handle: parsed.list.handle, sources },
    removed,
    reason: removed ? 'ok' : 'not-found',
  };
}

/** Pure ordering for the walk: harvest order is the stored order. */
function handles(list) {
  const parsed = parseList(list);
  if (!parsed.ok) return [];
  return parsed.list.sources.map((entry) => entry.handle);
}

module.exports = {
  normalizeHandle,
  emptyList,
  parseList,
  addHandle,
  removeHandle,
  handles,
  emptyShape: emptyList,
  MAX_SOURCES,
  INVALID_LIST,
  INVALID_HANDLE,
  DUPLICATE,
  LIST_FULL,
};
