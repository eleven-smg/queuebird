'use strict';

/**
 * Own-account analytics.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * Input is a list of the account's own posts with their engagement counts
 * (`id`, `at` in ms, `likes`, `reposts`, `replies`, optional `views`, optional
 * `media`). Output is what the Analytics workspace shows: summary totals, the
 * best-performing posts above a likes threshold, a day-of-week x hour heatmap
 * of average engagement, the best posting times, and CSV rows for a
 * spreadsheet.
 *
 * "Engagement" here is `likes + reposts + replies`. Views are reported
 * separately and never invented: a post without a views count contributes
 * nothing to the views total and is counted as `viewsKnown: false`.
 *
 * Times are bucketed after shifting by `offsetMinutes` (minutes east of UTC),
 * either a fixed number or a function `at -> minutes` so DST can be handled by
 * the caller. The shift uses UTC getters on the shifted instant, so the result
 * never depends on the machine's timezone.
 */

const INVALID_POSTS = 'invalid-posts';
const INVALID_POST = 'invalid-post';
const TOO_MANY_POSTS = 'too-many-posts';
const INVALID_OPTIONS = 'invalid-options';

const MAX_POSTS = 5000;
const MAX_MEDIA = 24;
const MAX_VIEWS = 1_000_000_000_000;
const DEFAULT_THRESHOLD_LIKES = 5000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 5000;
const SORTS = Object.freeze(['engagement', 'likes', 'reposts', 'replies', 'views', 'at']);
const DAY_NAMES = Object.freeze([
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]);

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function readPost(entry) {
  if (!isRecord(entry)) return { ok: false, post: null, reason: INVALID_POST };
  let id;
  let at;
  let likes;
  let reposts;
  let replies;
  let views;
  let media;
  try {
    id = entry.id;
    at = entry.at;
    likes = entry.likes;
    reposts = entry.reposts;
    replies = entry.replies;
    views = entry.views;
    media = entry.media;
  } catch (_) {
    return { ok: false, post: null, reason: INVALID_POST };
  }
  if (typeof id !== 'string' || !/^[0-9]{1,25}$/.test(id)) {
    return { ok: false, post: null, reason: INVALID_POST };
  }
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) {
    return { ok: false, post: null, reason: INVALID_POST };
  }
  if (!isCount(likes) || !isCount(reposts) || !isCount(replies)) {
    return { ok: false, post: null, reason: INVALID_POST };
  }
  if (views !== undefined && views !== null) {
    if (!isCount(views) || views > MAX_VIEWS) {
      return { ok: false, post: null, reason: INVALID_POST };
    }
  } else {
    views = null;
  }
  let cleanMedia = 'none';
  if (media !== undefined && media !== null) {
    if (typeof media !== 'string' || media.length === 0 || media.length > MAX_MEDIA) {
      return { ok: false, post: null, reason: INVALID_POST };
    }
    cleanMedia = media;
  }
  return {
    ok: true,
    post: { id, at, likes, reposts, replies, views, media: cleanMedia },
    reason: 'ok',
  };
}

/**
 * parsePosts(value) -> { ok, posts, reason }
 *
 * Strict: one malformed post refuses the whole list, so a report never mixes
 * real counts with guessed zeros.
 */
function parsePosts(value) {
  if (value === undefined || value === null) return { ok: true, posts: [], reason: 'ok' };
  if (!Array.isArray(value)) return { ok: false, posts: [], reason: INVALID_POSTS };
  if (value.length > MAX_POSTS) return { ok: false, posts: [], reason: TOO_MANY_POSTS };
  const posts = [];
  const seen = new Set();
  for (const entry of value) {
    const parsed = readPost(entry);
    if (!parsed.ok) return { ok: false, posts: [], reason: parsed.reason };
    if (seen.has(parsed.post.id)) continue;
    seen.add(parsed.post.id);
    posts.push(parsed.post);
  }
  return { ok: true, posts, reason: 'ok' };
}

/** engagement(post) -> likes + reposts + replies. */
function engagement(post) {
  if (!isRecord(post)) return 0;
  const likes = isCount(post.likes) ? post.likes : 0;
  const reposts = isCount(post.reposts) ? post.reposts : 0;
  const replies = isCount(post.replies) ? post.replies : 0;
  return likes + reposts + replies;
}

/** summarize(posts) -> totals and the single best post by engagement. */
function summarize(posts) {
  const parsed = parsePosts(posts);
  if (!parsed.ok) {
    return {
      ok: false,
      count: 0,
      likes: 0,
      reposts: 0,
      replies: 0,
      views: null,
      viewsKnown: false,
      avgEngagement: 0,
      best: null,
      reason: parsed.reason,
    };
  }
  const list = parsed.posts;
  let likes = 0;
  let reposts = 0;
  let replies = 0;
  let views = 0;
  let viewsKnown = false;
  let total = 0;
  let best = null;
  let bestScore = -1;
  for (const post of list) {
    likes += post.likes;
    reposts += post.reposts;
    replies += post.replies;
    if (post.views !== null) {
      views += post.views;
      viewsKnown = true;
    }
    const score = engagement(post);
    total += score;
    if (score > bestScore || (score === bestScore && best !== null && post.at > best.at)) {
      best = post;
      bestScore = score;
    }
  }
  return {
    ok: true,
    count: list.length,
    likes,
    reposts,
    replies,
    views: viewsKnown ? views : null,
    viewsKnown,
    avgEngagement: list.length === 0 ? 0 : total / list.length,
    best,
    reason: 'ok',
  };
}

function sortValue(post, sort) {
  if (sort === 'at') return post.at;
  if (sort === 'likes') return post.likes;
  if (sort === 'reposts') return post.reposts;
  if (sort === 'replies') return post.replies;
  if (sort === 'views') return post.views === null ? -1 : post.views;
  return engagement(post);
}

/**
 * bestPosts(posts, { minLikes, sort, limit }) -> { ok, posts, reason, minLikes }
 *
 * Keeps posts with at least `minLikes` likes (default 5000), sorted by
 * `sort` descending (default engagement), ties broken by newer first.
 */
function bestPosts(posts, options) {
  const parsed = parsePosts(posts);
  if (!parsed.ok) return { ok: false, posts: [], reason: parsed.reason, minLikes: 0 };
  const opts = isRecord(options) ? options : {};
  let minLikes = DEFAULT_THRESHOLD_LIKES;
  if (opts.minLikes !== undefined && opts.minLikes !== null) {
    minLikes = Number(opts.minLikes);
    if (!Number.isSafeInteger(minLikes) || minLikes < 0 || minLikes > MAX_VIEWS) {
      return { ok: false, posts: [], reason: INVALID_OPTIONS, minLikes: 0 };
    }
  }
  const sort = opts.sort === undefined || opts.sort === null ? 'engagement' : String(opts.sort);
  if (!SORTS.includes(sort)) return { ok: false, posts: [], reason: INVALID_OPTIONS, minLikes: 0 };
  let limit = DEFAULT_LIMIT;
  if (opts.limit !== undefined && opts.limit !== null) {
    limit = Number(opts.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return { ok: false, posts: [], reason: INVALID_OPTIONS, minLikes: 0 };
    }
  }
  const filtered = parsed.posts.filter((post) => post.likes >= minLikes);
  filtered.sort((a, b) => {
    const diff = sortValue(b, sort) - sortValue(a, sort);
    if (diff !== 0) return diff;
    if (a.at !== b.at) return b.at - a.at;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return { ok: true, posts: filtered.slice(0, limit), reason: 'ok', minLikes };
}

/** readOffset(offset, at) -> minutes east of UTC, or null when invalid. */
function readOffset(offset, at) {
  let minutes;
  if (typeof offset === 'function') {
    minutes = offset(at);
  } else if (offset === undefined || offset === null) {
    minutes = 0;
  } else {
    minutes = offset;
  }
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return null;
  if (Math.abs(minutes) > 14 * 60) return null;
  return minutes;
}

/** localParts(post, offset) -> { day, hour } | null. */
function localParts(post, offset) {
  const minutes = readOffset(offset, post.at);
  if (minutes === null) return null;
  const shifted = new Date(post.at + minutes * 60 * 1000);
  return { day: shifted.getUTCDay(), hour: shifted.getUTCHours() };
}

/**
 * heatmap(posts, offset) -> { ok, grid, max, peak, count, reason }
 *
 * grid[day][hour] = { count, total, avg } with day 0 = Sunday and hour 0..23.
 * `avg` is the average engagement in that slot (0 when empty; check `count`).
 * `peak` is the slot with the highest average among slots that have posts
 * (ties: higher total, then earlier day/hour), or null when there are none.
 */
function heatmap(posts, offset) {
  const parsed = parsePosts(posts);
  if (!parsed.ok) {
    return { ok: false, grid: null, max: 0, peak: null, count: 0, reason: parsed.reason };
  }
  const grid = [];
  for (let day = 0; day < 7; day += 1) {
    const row = [];
    for (let hour = 0; hour < 24; hour += 1) {
      row.push({ count: 0, total: 0, avg: 0 });
    }
    grid.push(row);
  }
  let max = 0;
  let peak = null;
  for (const post of parsed.posts) {
    const parts = localParts(post, offset);
    if (parts === null) return { ok: false, grid: null, max: 0, peak: null, count: 0, reason: INVALID_OPTIONS };
    const cell = grid[parts.day][parts.hour];
    cell.count += 1;
    cell.total += engagement(post);
    cell.avg = cell.total / cell.count;
    if (cell.avg > max) max = cell.avg;
    if (
      peak === null ||
      cell.avg > peak.avg ||
      (cell.avg === peak.avg && cell.total > peak.total) ||
      (cell.avg === peak.avg && cell.total === peak.total &&
        (parts.day < peak.day || (parts.day === peak.day && parts.hour < peak.hour)))
    ) {
      peak = { day: parts.day, hour: parts.hour, avg: cell.avg, total: cell.total, count: cell.count };
    }
  }
  return { ok: true, grid, max, peak, count: parsed.posts.length, reason: 'ok' };
}

/**
 * bestTimes(posts, offset, limit) -> { ok, times, reason }
 *
 * Slots with at least one post, ranked by average engagement, then total
 * engagement, then earlier day/hour. `times[i]` is
 * `{ day, dayName, hour, avg, total, count }`.
 */
function bestTimes(posts, offset, limit) {
  const map = heatmap(posts, offset);
  if (!map.ok) return { ok: false, times: [], reason: map.reason };
  let max = 20;
  if (limit !== undefined && limit !== null) {
    max = Number(limit);
    if (!Number.isSafeInteger(max) || max < 1 || max > 168) {
      return { ok: false, times: [], reason: INVALID_OPTIONS };
    }
  }
  const times = [];
  for (let day = 0; day < 7; day += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const cell = map.grid[day][hour];
      if (cell.count === 0) continue;
      times.push({
        day,
        dayName: DAY_NAMES[day],
        hour,
        avg: cell.avg,
        total: cell.total,
        count: cell.count,
      });
    }
  }
  times.sort((a, b) => {
    if (b.avg !== a.avg) return b.avg - a.avg;
    if (b.total !== a.total) return b.total - a.total;
    if (a.day !== b.day) return a.day - b.day;
    return a.hour - b.hour;
  });
  return { ok: true, times: times.slice(0, max), reason: 'ok' };
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

function pad2(value) {
  return value < 10 ? '0' + value : String(value);
}

/**
 * toCsv(posts, offset) -> { ok, csv, rows, reason }
 *
 * One row per post, oldest first. Columns:
 * `id,posted_at,day,hour,likes,reposts,replies,views,media,engagement`.
 * `views` is empty when the scan did not include a views count.
 */
function toCsv(posts, offset) {
  const parsed = parsePosts(posts);
  if (!parsed.ok) return { ok: false, csv: null, rows: 0, reason: parsed.reason };
  const header = 'id,posted_at,day,hour,likes,reposts,replies,views,media,engagement';
  const list = parsed.posts.slice().sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const lines = [header];
  for (const post of list) {
    const parts = localParts(post, offset);
    if (parts === null) return { ok: false, csv: null, rows: 0, reason: INVALID_OPTIONS };
    lines.push(
      [
        post.id,
        new Date(post.at).toISOString(),
        DAY_NAMES[parts.day],
        pad2(parts.hour),
        post.likes,
        post.reposts,
        post.replies,
        post.views === null ? '' : post.views,
        csvCell(post.media),
        engagement(post),
      ].join(',')
    );
  }
  return { ok: true, csv: lines.join('\r\n') + '\r\n', rows: list.length, reason: 'ok' };
}

module.exports = {
  parsePosts,
  engagement,
  summarize,
  bestPosts,
  heatmap,
  bestTimes,
  toCsv,
  DAY_NAMES,
  SORTS,
  MAX_POSTS,
  MAX_LIMIT,
  DEFAULT_THRESHOLD_LIKES,
  DEFAULT_LIMIT,
  INVALID_POSTS,
  INVALID_POST,
  TOO_MANY_POSTS,
  INVALID_OPTIONS,
};
