'use strict';

/**
 * Read-only harvest collector.
 *
 * Pure module: no DOM global, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/harvest.js" - issue #93).
 *
 * `collect` walks the article elements of an injected root and returns raw
 * observations: the status href, visible text and whether a photo or video is
 * rendered. It does not parse URLs, decide availability or deduplicate; the
 * adapter composes `core/url.js`, `core/availability.js` and `core/queue.js`
 * for that. Keeping extraction separate means the same function runs against a
 * fake root under Node and against the live page in the content script.
 *
 * The caller supplies the selector group, so there is exactly one selector
 * registry (`core/selectors.js`) and no second copy of X's DOM strings.
 */

const INVALID_ROOT = 'invalid-root';
const INVALID_SELECTORS = 'invalid-selectors';
const INVALID_LIMIT = 'invalid-limit';
const LOOKUP_ERROR = 'lookup-error';

const REQUIRED_SELECTORS = Object.freeze([
  'article',
  'statusLink',
  'tweetText',
  'videoPlayer',
  'tweetPhoto',
]);

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_TEXT = 2000;
const MAX_THUMB = 500;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validSelectors(selectors) {
  if (!isRecord(selectors)) return false;
  for (const name of REQUIRED_SELECTORS) {
    let value;
    try {
      value = selectors[name];
    } catch (_) {
      return false;
    }
    if (typeof value !== 'string' || value.trim().length === 0) return false;
  }
  return true;
}

function validLimit(limit) {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) return null;
  return limit;
}

function textOf(node) {
  if (!node) return '';
  let text;
  try {
    text = node.textContent;
  } catch (_) {
    return '';
  }
  if (typeof text !== 'string') return '';
  return text.trim().slice(0, MAX_TEXT);
}

function hrefOf(node) {
  if (!node) return null;
  let href;
  try {
    href = typeof node.getAttribute === 'function' ? node.getAttribute('href') : null;
  } catch (_) {
    return null;
  }
  return typeof href === 'string' && href.length > 0 ? href : null;
}

function hasMatch(article, selector) {
  try {
    return article.querySelector(selector) !== null;
  } catch (_) {
    return null;
  }
}

/**
 * Best-effort image URL for a rendered photo. A missing or malformed URL is
 * cosmetic, so it degrades to null instead of failing the observation.
 */
function photoSrcOf(article, selector) {
  try {
    const node = article.querySelector(selector);
    if (!node) return null;
    const img =
      typeof node.querySelector === 'function' ? node.querySelector('img') || node : node;
    let src;
    try {
      src = typeof img.getAttribute === 'function' ? img.getAttribute('src') : img.src;
    } catch (_) {
      return null;
    }
    if (typeof src !== 'string') return null;
    const trimmed = src.trim();
    if (!/^https:\/\//i.test(trimmed)) return null;
    return trimmed.slice(0, MAX_THUMB);
  } catch (_) {
    return null;
  }
}

/**
 * collect(root, { selectors, limit }) ->
 *   { ok, observations, stats, reason }
 *
 * `observations` is in page order. Each entry is `{ href, text, hasVideo,
 * hasPhoto, photoSrc }`; `photoSrc` is the rendered photo's image URL or null.
 * An article without a status link is counted as `unresolved` and
 * skipped. `stats.truncated` is true when more articles were present than the
 * limit allowed.
 */
function collect(root, options) {
  let queryAll;
  try {
    queryAll = root && typeof root.querySelectorAll === 'function' ? root : null;
  } catch (_) {
    queryAll = null;
  }
  if (!queryAll) {
    return {
      ok: false,
      observations: [],
      stats: { articles: 0, collected: 0, unresolved: 0, truncated: false },
      reason: INVALID_ROOT,
    };
  }

  const input = isRecord(options) ? options : {};
  const selectors = input.selectors;
  if (!validSelectors(selectors)) {
    return {
      ok: false,
      observations: [],
      stats: { articles: 0, collected: 0, unresolved: 0, truncated: false },
      reason: INVALID_SELECTORS,
    };
  }

  const limit = validLimit(input.limit);
  if (limit === null) {
    return {
      ok: false,
      observations: [],
      stats: { articles: 0, collected: 0, unresolved: 0, truncated: false },
      reason: INVALID_LIMIT,
    };
  }

  let articles;
  try {
    articles = Array.from(root.querySelectorAll(selectors.article));
  } catch (_) {
    return {
      ok: false,
      observations: [],
      stats: { articles: 0, collected: 0, unresolved: 0, truncated: false },
      reason: LOOKUP_ERROR,
    };
  }

  const observations = [];
  let unresolved = 0;
  let errors = 0;

  for (const article of articles) {
    if (observations.length >= limit) break;
    if (!article || typeof article.querySelector !== 'function') {
      unresolved += 1;
      continue;
    }

    const href = hrefOf(
      (() => {
        try {
          return article.querySelector(selectors.statusLink);
        } catch (_) {
          return null;
        }
      })()
    );
    if (!href) {
      unresolved += 1;
      continue;
    }

    const hasVideo = hasMatch(article, selectors.videoPlayer);
    const hasPhoto = hasMatch(article, selectors.tweetPhoto);
    if (hasVideo === null || hasPhoto === null) {
      errors += 1;
      unresolved += 1;
      continue;
    }

    let textNode;
    try {
      textNode = article.querySelector(selectors.tweetText);
    } catch (_) {
      textNode = null;
    }

    observations.push({
      href,
      text: textOf(textNode),
      hasVideo,
      hasPhoto,
      photoSrc: photoSrcOf(article, selectors.tweetPhoto),
    });
  }

  return {
    ok: true,
    observations,
    stats: {
      articles: articles.length,
      collected: observations.length,
      unresolved,
      errors,
      truncated: articles.length > limit,
    },
    reason: errors > 0 ? LOOKUP_ERROR : 'ok',
  };
}

module.exports = {
  collect,
  REQUIRED_SELECTORS,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  MAX_THUMB,
  INVALID_ROOT,
  INVALID_SELECTORS,
  INVALID_LIMIT,
  LOOKUP_ERROR,
};
