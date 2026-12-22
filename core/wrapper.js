'use strict';

/**
 * Wrapper -> original resolution.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * A bookmarked or liked post is sometimes only a re-share: the record you saved
 * embeds someone else's post or video. Scheduling the wrapper URL posts a link
 * to the re-share instead of the original. Two sources can answer "which status
 * does this really point at?":
 *
 * 1. The rendered page: an attribution badge ("From <creator>"), or exactly one
 *    embedded status link that is not the post's own.
 * 2. X's free, no-auth embed data (`cdn.syndication.twimg.com/tweet-result`),
 *    which the caller fetches and hands here.
 *
 * Both are reduced to `{ id, author }` by this module. The caller decides when
 * to rewrite a record; nothing here mutates input or touches a network.
 */

const MAX_ID_LENGTH = 25;
const ID_PATTERN = /^\d{1,25}$/;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeId(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return ID_PATTERN.test(id) ? id : null;
}

function normalizeAuthor(value) {
  if (typeof value !== 'string') return null;
  const author = value.trim().replace(/^@/, '');
  return author.length > 0 && author.length <= 50 && !/\s/.test(author) ? author : null;
}

/**
 * syndicationToken(id) -> string | null
 *
 * The public react-tweet token derivation. X only checks that the token is the
 * conventional one; it is not a secret and it is not account-specific.
 */
function syndicationToken(id) {
  const statusId = normalizeId(id);
  if (statusId === null) return null;
  return ((Number(statusId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

/**
 * syndicationUrl(id) -> string | null
 *
 * The embed-data URL for one status. The caller fetches it; this module never
 * does.
 */
function syndicationUrl(id) {
  const statusId = normalizeId(id);
  if (statusId === null) return null;
  const token = syndicationToken(statusId);
  if (token === null) return null;
  return (
    'https://cdn.syndication.twimg.com/tweet-result?id=' +
    statusId +
    '&lang=en&token=' +
    token
  );
}

const X_HOSTS = new Set(['x.com', 'twitter.com', 'mobile.x.com', 'mobile.twitter.com', 'www.x.com', 'www.twitter.com']);

function hostAllowed(host) {
  const lower = String(host).toLowerCase();
  if (X_HOSTS.has(lower)) return true;
  return lower.endsWith('.x.com') || lower.endsWith('.twitter.com');
}

/**
 * parseStatusHref(href) -> { id, author } | null
 *
 * Accepts a relative DOM href (`/user/status/123`, `/i/status/123`,
 * `/i/web/status/123`, with an optional `/photo/1` or `/video/1` suffix) or an
 * absolute X/Twitter URL. Other hosts are refused. `author` is null for the
 * `i` and `web` routes because they carry no handle.
 */
function parseStatusHref(href) {
  if (typeof href !== 'string') return null;
  let path = href.trim();
  if (path.length === 0) return null;

  if (/^https?:\/\//i.test(path)) {
    let parsed;
    try {
      parsed = new URL(path);
    } catch (_) {
      return null;
    }
    if (!hostAllowed(parsed.hostname)) return null;
    path = parsed.pathname;
  }

  if (path.charAt(0) !== '/') path = '/' + path;
  const parts = path.split('/').filter((part) => part.length > 0);
  const at = parts.indexOf('status');
  if (at < 1 || at + 1 >= parts.length) return null;

  const id = normalizeId(parts[at + 1]);
  if (id === null) return null;

  const first = parts[0];
  const author = at === 1 && first !== 'i' && first !== 'web' ? normalizeAuthor(first) : null;
  return { id, author };
}

/**
 * pickOriginal({ ownId, candidates }) -> { id, author } | null
 *
 * `candidates` are already parsed `{ id, author, trusted }` entries in page
 * order. An authoritative attribution badge (`trusted: true`) wins. Without one,
 * exactly one distinct embedded id wins; zero or several mean "keep the
 * wrapper", because guessing would rewrite the record to the wrong post.
 */
function pickOriginal(input) {
  if (!isRecord(input)) return null;
  const ownId = normalizeId(input.ownId);
  const candidates = input.candidates;
  if (!Array.isArray(candidates)) return null;

  const seen = new Map();
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    const id = normalizeId(candidate.id);
    if (id === null || id === ownId) continue;
    const author = normalizeAuthor(candidate.author);
    if (candidate.trusted === true) return { id, author };
    if (!seen.has(id)) seen.set(id, author);
  }

  if (seen.size !== 1) return null;
  const [id, author] = [...seen.entries()][0];
  return { id, author };
}

function pickFromTweet(value, wrapperId) {
  if (!isRecord(value)) return null;
  const id = normalizeId(value.id_str !== undefined ? value.id_str : value.id);
  if (id === null || id === wrapperId) return null;
  const user = isRecord(value.user) ? value.user : null;
  return { id, author: user ? normalizeAuthor(user.screen_name) : null };
}

/**
 * originalFromSyndication(tweet, wrapperId) -> { id, author } | null
 *
 * Reads what `tweet-result` returned for the wrapper. A quote or retweet wins
 * first; otherwise a re-shared video carries its source status on the media
 * entity. A native post returns null, so the caller leaves it alone.
 */
function originalFromSyndication(tweet, wrapperId) {
  if (!isRecord(tweet)) return null;
  const own = normalizeId(wrapperId);

  const quoted = tweet.quoted_tweet || tweet.retweeted_status;
  const quoteHit = pickFromTweet(quoted, own);
  if (quoteHit) return quoteHit;

  const media = [];
  if (Array.isArray(tweet.mediaDetails)) media.push(...tweet.mediaDetails);
  if (isRecord(tweet.extended_entities) && Array.isArray(tweet.extended_entities.media)) {
    media.push(...tweet.extended_entities.media);
  }
  if (isRecord(tweet.entities) && Array.isArray(tweet.entities.media)) {
    media.push(...tweet.entities.media);
  }

  for (const entry of media) {
    if (!isRecord(entry)) continue;
    const sourceId = normalizeId(entry.source_status_id_str);
    if (sourceId === null || sourceId === own) continue;
    const sourceUser = isRecord(entry.additional_media_info)
      ? entry.additional_media_info.source_user
      : entry.source_user;
    const author = isRecord(sourceUser) ? normalizeAuthor(sourceUser.screen_name) : null;
    return { id: sourceId, author };
  }

  return null;
}

/**
 * statusUrl({ id, author, media }) -> string | null
 *
 * Builds the canonical link. `media` is `'photo'`, `'video'` or anything else
 * for a plain status. An unknown author falls back to `/i/`.
 */
function statusUrl(input) {
  if (!isRecord(input)) return null;
  const id = normalizeId(input.id);
  if (id === null) return null;
  const author = normalizeAuthor(input.author) || 'i';
  const base = 'https://x.com/' + author + '/status/' + id;
  if (input.media === 'photo') return base + '/photo/1';
  if (input.media === 'video') return base + '/video/1';
  return base;
}

/**
 * resolveWrapper({ ownId, embedHrefs }) -> { id, author } | null
 *
 * Turns the raw hrefs harvest collected inside one article into the resolved
 * original, using `pickOriginal`'s conservative rule: exactly one distinct
 * embedded status id that is not the post's own wins; zero or several keep
 * the wrapper. Every href is parsed here, so the caller can hand raw DOM
 * strings straight through. Hostile input never throws.
 */
function resolveWrapper(input) {
  if (!isRecord(input)) return null;
  const ownId = normalizeId(input.ownId);
  const embedHrefs = input.embedHrefs;
  if (ownId === null || !Array.isArray(embedHrefs)) return null;

  const candidates = [];
  for (const href of embedHrefs) {
    const parsed = parseStatusHref(href);
    if (parsed === null) continue;
    candidates.push({ id: parsed.id, author: parsed.author, trusted: false });
  }
  if (candidates.length === 0) return null;
  return pickOriginal({ ownId, candidates });
}

module.exports = {
  syndicationToken,
  syndicationUrl,
  parseStatusHref,
  pickOriginal,
  originalFromSyndication,
  statusUrl,
  resolveWrapper,
  MAX_ID_LENGTH,
};
