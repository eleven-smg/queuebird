'use strict';

/**
 * Literal status-URL parsing for source evidence.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/url.js - issue #58").
 *
 * Input is inspected as a literal string. A URL parser would normalise dot
 * segments, escapes and backslashes into something that looks valid, which is
 * exactly the ambiguity this module must not create. Anything not recognised
 * is rejected with a reason; callers treat that as unconfirmed evidence.
 */

const invalid = (reason) => ({
  ok: false,
  id: null,
  author: null,
  media: null,
  canonical: null,
  reason,
});

/**
 * Parses a literal X/Twitter status URL.
 * Returns `{ ok, id, author, media, canonical, reason }`; invalid input never
 * throws and returns null fields with a short reason.
 */
function parseStatusUrl(input) {
  if (typeof input !== 'string') return invalid('not-a-string');
  if (input.length > 300) return invalid('too-long');
  if (input.length === 0) return invalid('unsupported');

  // Inspect the literal input instead of using a URL parser, which may
  // normalize escape sequences, dot segments, or backslashes.
  if (/[%\\]/.test(input)) return invalid('encoded-or-escaped');
  if (/[\s\x00-\x1f\x7f-\x9f]/.test(input)) return invalid('unsupported');
  if (/[?#]/.test(input)) return invalid('query-or-fragment');
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(input)) {
    return invalid('dot-segment');
  }

  if (!/^https:\/\//i.test(input)) return invalid('bad-scheme');

  const rest = input.slice(8);
  if (/[@:]/.test(rest)) return invalid('userinfo-or-port');

  const firstSlash = rest.indexOf('/');
  if (firstSlash === -1) return invalid('bad-host');

  const host = rest.slice(0, firstSlash);
  if (!/^(?:x\.com|twitter\.com)$/i.test(host)) {
    return invalid('bad-host');
  }

  const parts = rest.slice(firstSlash).split('/');
  if (parts.length < 4 || parts[0] !== '' || parts[2] !== 'status') {
    return invalid('unsupported');
  }

  const authorSegment = parts[1];
  const id = parts[3];

  if (!/^[A-Za-z0-9_]{1,15}$/.test(authorSegment)) {
    return invalid('bad-author');
  }
  if (!/^[1-9][0-9]{0,18}$/.test(id)) {
    return invalid('bad-status-id');
  }

  let media = null;
  if (parts.length !== 4) {
    if (
      parts.length !== 6 ||
      (parts[4] !== 'video' && parts[4] !== 'photo') ||
      parts[5] !== '1'
    ) {
      return invalid('bad-media-suffix');
    }
    media = parts[4];
  }

  return {
    ok: true,
    id,
    author: authorSegment === 'i' ? null : authorSegment,
    media,
    canonical: `https://x.com/${authorSegment}/status/${id}`,
    reason: 'ok',
  };
}

/** True only when `parseStatusUrl(input)` accepts the literal URL. */
function isSupportedSourceUrl(input) {
  return parseStatusUrl(input).ok;
}

module.exports = { parseStatusUrl, isSupportedSourceUrl };
