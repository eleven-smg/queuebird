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
const MAX_EMBED_HREFS = 8;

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
 * All status hrefs inside one article, in page order, deduplicated and capped.
 * Raw strings only — parsing stays with the caller (`core/url.js` /
 * `core/wrapper.js`), keeping this module free of URL policy.
 */
function statusHrefsOf(article, selector) {
  let nodes;
  try {
    nodes = article.querySelectorAll(selector);
  } catch (_) {
    return [];
  }
  const hrefs = [];
  const seen = new Set();
  for (const node of nodes) {
    const href = hrefOf(node);
    if (href === null || seen.has(href)) continue;
    seen.add(href);
    hrefs.push(href);
    if (hrefs.length >= MAX_EMBED_HREFS + 1) break;
  }
  return hrefs;
}

/**
 * The article's own permalink: the status anchor that wraps a `<time>` element
 * (X renders the timestamp inside the permalink anchor). Falling back to the
 * first status anchor keeps the legacy behaviour on pages that render no
 * `<time>` (some fixtures), but the time-wrapped anchor wins because embedded
 * quoted posts can appear earlier in the DOM than the wrapper's own link.
 */
function ownHrefOf(article, selector, hrefs) {
  if (hrefs.length === 1) return hrefs[0];
  for (const node of (() => {
    try {
      return article.querySelectorAll(selector);
    } catch (_) {
      return [];
    }
  })()) {
    try {
      if (node.querySelector('time') !== null) {
        const href = hrefOf(node);
        if (href !== null) return href;
      }
    } catch (_) {
      // Keep scanning; a throwing node must not hide the own link.
    }
  }
  return hrefs.length > 0 ? hrefs[0] : null;
}

/**
 * Best-effort epoch milliseconds for an article's own timestamp. X renders the
 * post time inside a `<time datetime="...">` element. A missing, malformed or
 * unparseable value degrades to null: the caller fails closed on an unknown
 * age (the cleanup `pastWeek` rule skips undated items). This parses a fixed
 * string; it never reads the current clock.
 */
function timestampOf(article) {
  let node;
  try {
    node = article.querySelector('time');
  } catch (_) {
    return null;
  }
  if (!node) return null;
  let value;
  try {
    value = typeof node.getAttribute === 'function' ? node.getAttribute('datetime') : null;
  } catch (_) {
    return null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > 64) return null;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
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
 * collect(root, { selectors, limit, wrappers }) ->
 *   { ok, observations, stats, reason }
 *
 * `observations` is in page order. Each entry is `{ href, text, hasVideo,
 * hasPhoto, photoSrc }`; `photoSrc` is the rendered photo's image URL or null.
 * With `wrappers: true` each observation also carries `socialContext` (the
 * attribution line's text, or null) and `embedHrefs` (every other status href
 * in the article, capped at `MAX_EMBED_HREFS`), the raw evidence the caller
 * resolves to the original post with `core/wrapper.js`. With `timestamps: true`
 * each observation also carries `at`: the article's own `<time datetime>`
 * parsed to epoch milliseconds, or null when absent or unparseable. Both
 * default off, so the legacy observation shape is unchanged. An article
 * without a status link is counted as `unresolved` and skipped.
 * `stats.truncated` is true when more articles were present than the limit
 * allowed.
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
  const wrappers = input.wrappers === true;
  const timestamps = input.timestamps === true;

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

    const observation = {
      href,
      text: textOf(textNode),
      hasVideo,
      hasPhoto,
      photoSrc: photoSrcOf(article, selectors.tweetPhoto),
    };

    if (wrappers) {
      // Re-read the article's status anchors: `href` above is the first match,
      // but the own permalink is the anchor that wraps the `<time>` element.
      const hrefs = statusHrefsOf(article, selectors.statusLink);
      const own = ownHrefOf(article, selectors.statusLink, hrefs);
      const embedHrefs = [];
      if (own !== null) {
        for (const candidate of hrefs) {
          if (candidate === own) continue;
          embedHrefs.push(candidate);
          if (embedHrefs.length >= MAX_EMBED_HREFS) break;
        }
      }
      observation.href = own !== null ? own : href;
      observation.embedHrefs = embedHrefs;
      let contextNode;
      try {
        contextNode =
          typeof selectors.socialContext === 'string'
            ? article.querySelector(selectors.socialContext)
            : null;
      } catch (_) {
        contextNode = null;
      }
      const context = textOf(contextNode);
      observation.socialContext = context.length > 0 ? context : null;
    }

    if (timestamps) {
      observation.at = timestampOf(article);
    }

    observations.push(observation);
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
  MAX_EMBED_HREFS,
  INVALID_ROOT,
  INVALID_SELECTORS,
  INVALID_LIMIT,
  LOOKUP_ERROR,
};
