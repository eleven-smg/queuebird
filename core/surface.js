'use strict';

/**
 * Harvest surface classification.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The owner chose the harvest surfaces: Home, Bookmarks, Likes, profiles,
 * Search, Lists and Communities. X also embeds recommended posts into pages
 * nobody chose (Settings, Explore, single posts...), so the harvest adapter
 * asks this module whether the open page is a surface the owner picked. An
 * unsupported page is refused with a reason instead of silently collecting
 * X's injections.
 *
 * `anyPage: true` is the explicit escape hatch: the dashboard passes it when
 * the owner ticks "Allow any page", and the guard then allows everything.
 */

const SURFACES = Object.freeze([
  'home',
  'bookmarks',
  'likes',
  'profile',
  'search',
  'list',
  'community',
]);

const RESERVED = Object.freeze([
  'i', 'home', 'explore', 'search', 'notifications', 'messages', 'settings',
  'compose', 'intent', 'personalization', 'content', 'help', 'welcome',
  'logout', 'login', 'signup', 'communities', 'community', 'web', 'share',
]);

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the pathname part of a literal href or path; never a URL parser. */
function readPath(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > 300) return null;
  if (/^https?:\/\//i.test(text)) {
    const match = text.match(/^https?:\/\/[^/]+(\/.*)?$/i);
    if (!match) return null;
    return match[1] || '/';
  }
  if (text.charAt(0) !== '/') return null;
  return text;
}

function classify(pathname) {
  const path = readPath(pathname);
  if (path === null) return { ok: false, surface: null, reason: 'invalid-path' };

  // Strip query and fragment pieces: the guard looks at the literal path only.
  const clean = path.split('?')[0].split('#')[0];
  if (clean.length > 1 && clean.endsWith('/')) {
    return classify(clean.slice(0, -1));
  }

  const parts = clean.split('/').filter((part) => part.length > 0);
  if (parts.length === 0) return { ok: false, surface: null, reason: 'root' };

  const first = parts[0].toLowerCase();

  if (first === 'home' && parts.length === 1) return { ok: true, surface: 'home' };
  if (first === 'i' && parts[1] === 'history' && parts.length === 2) {
    return { ok: true, surface: 'bookmarks' };
  }
  if (first === 'i' && parts[1] === 'history' && parts[2] === 'likes' && parts.length === 3) {
    return { ok: true, surface: 'likes' };
  }
  if (first === 'search') return { ok: true, surface: 'search' };
  if (first === 'i' && parts[1] === 'lists' && parts.length >= 3) {
    return { ok: true, surface: 'list' };
  }
  if (first === 'i' && parts[1] === 'communities' && parts.length >= 3) {
    return { ok: true, surface: 'community' };
  }

  // x.com/<handle>/likes — Likes moved under the handle for some surfaces.
  if (parts.length === 2 && parts[1].toLowerCase() === 'likes' && isHandle(first)) {
    return { ok: true, surface: 'likes' };
  }

  // x.com/<handle>/communities/<id>
  if (parts.length >= 3 && parts[1].toLowerCase() === 'communities' && isHandle(first)) {
    return { ok: true, surface: 'community' };
  }

  // A profile: x.com/<handle>, with media or highlights sub-pages.
  if (parts.length >= 1 && parts.length <= 2 && isHandle(first)) {
    if (parts.length === 1) return { ok: true, surface: 'profile' };
    const sub = parts[1].toLowerCase();
    if (['media', 'with_replies', 'highlights', 'articles'].includes(sub)) {
      return { ok: true, surface: 'profile' };
    }
  }

  return { ok: false, surface: null, reason: 'unsupported-surface' };
}

function isHandle(segment) {
  return /^[A-Za-z0-9_]{1,15}$/.test(segment) && !RESERVED.includes(segment.toLowerCase());
}

/**
 * shouldHarvest({ pathname, anyPage }) -> { ok, surface, reason }
 *
 * Default guard: only the chosen surfaces pass. `anyPage: true` allows every
 * page — the owner's explicit opt-in for "any page that renders posts".
 */
function shouldHarvest(input) {
  if (!isRecord(input)) return { ok: false, surface: null, reason: 'invalid-input' };
  if (input.anyPage === true) {
    const found = classify(input.pathname);
    return { ok: true, surface: found.surface, reason: 'any-page' };
  }
  return classify(input.pathname);
}

module.exports = {
  shouldHarvest,
  classify,
  SURFACES,
};
