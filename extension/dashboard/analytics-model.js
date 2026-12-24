(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/analytics.js'));
  } else {
    root.QueuebirdAnalyticsModel = factory(
      root.QueuebirdCore && root.QueuebirdCore['analytics']
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (analytics) {
  'use strict';

  /**
   * Analytics workspace view model.
   *
   * Pure except for `Intl` (used only to read an IANA timezone offset): no
   * chrome.*, no DOM, no network, no clock, no randomness. All aggregation
   * lives in `core/analytics.js`; this layer parses the stored record and a
   * pasted scan, resolves the profile timezone to an offset, and assembles the
   * report the dashboard renders.
   */

  const CORRUPT = 'corrupt-analytics';
  const NO_CORE = 'no-core';
  const INVALID_JSON = 'invalid-json';
  const EMPTY_SCAN = 'empty-scan';
  const INVALID_SCAN = 'invalid-posts';
  const INVALID_THRESHOLD = 'invalid-threshold';
  const MAX_THRESHOLD = 1_000_000_000;
  const DEFAULT_THRESHOLD = analytics ? analytics.DEFAULT_THRESHOLD_LIKES : 5000;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function handleKey(handle) {
    if (typeof handle !== 'string') return null;
    const name = handle.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(name)) return null;
    return name;
  }

  /** Key passed to the worker and the router (the worker adds `qb:`). */
  function storeKey(handle) {
    const name = handleKey(handle);
    return name === null ? null : 'analytics:' + name;
  }

  function defaultThreshold() {
    return DEFAULT_THRESHOLD;
  }

  function emptyState(handle) {
    return {
      version: 1,
      handle: handleKey(handle),
      savedAt: null,
      threshold: defaultThreshold(),
      posts: [],
    };
  }

  /** readThreshold(value) -> { ok, value, reason } */
  function readThreshold(value) {
    if (value === undefined || value === null || value === '') {
      return { ok: true, value: defaultThreshold(), reason: 'ok' };
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0 || number > MAX_THRESHOLD) {
      return { ok: false, value: defaultThreshold(), reason: INVALID_THRESHOLD };
    }
    return { ok: true, value: number, reason: 'ok' };
  }

  /**
   * readState(record, handle) -> { ok, state, reason }
   *
   * Missing -> empty. Present but invalid -> refused (`corrupt-analytics`), so
   * a report never shows partial data silently.
   */
  function readState(record, handle) {
    if (!analytics) return { ok: false, state: null, reason: NO_CORE };
    if (record === undefined || record === null) {
      return { ok: true, state: emptyState(handle), reason: 'empty' };
    }
    if (!isRecord(record)) return { ok: false, state: null, reason: CORRUPT };
    let version;
    let posts;
    let threshold;
    let savedAt;
    try {
      version = record.version;
      posts = record.posts === undefined || record.posts === null ? [] : record.posts;
      threshold = record.threshold;
      savedAt = record.savedAt;
    } catch (_) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    if (version !== undefined && version !== 1) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    const parsedPosts = analytics.parsePosts(posts);
    if (!parsedPosts.ok) return { ok: false, state: null, reason: CORRUPT };
    const parsedThreshold = readThreshold(threshold);
    if (!parsedThreshold.ok) return { ok: false, state: null, reason: CORRUPT };
    const cleanSavedAt =
      savedAt === undefined || savedAt === null
        ? null
        : typeof savedAt === 'number' && Number.isFinite(savedAt) && savedAt > 0
          ? savedAt
          : NaN;
    if (Number.isNaN(cleanSavedAt)) return { ok: false, state: null, reason: CORRUPT };
    return {
      ok: true,
      state: {
        version: 1,
        handle: handleKey(handle),
        savedAt: cleanSavedAt,
        threshold: parsedThreshold.value,
        posts: parsedPosts.posts,
      },
      reason: 'ok',
    };
  }

  /**
   * parseScan(text) -> { ok, posts, reason }
   *
   * Accepts a JSON array of posts or `{ "posts": [...] }`:
   * `{"id","at","likes","reposts","replies","views","media"}` with `at` in ms
   * and `views` / `media` optional.
   */
  function parseScan(text) {
    if (!analytics) return { ok: false, posts: [], reason: NO_CORE };
    if (typeof text !== 'string') return { ok: false, posts: [], reason: INVALID_JSON };
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      return { ok: false, posts: [], reason: INVALID_JSON };
    }
    if (isRecord(parsed) && Array.isArray(parsed.posts)) parsed = parsed.posts;
    if (!Array.isArray(parsed)) return { ok: false, posts: [], reason: INVALID_SCAN };
    if (parsed.length === 0) return { ok: false, posts: [], reason: EMPTY_SCAN };
    const checked = analytics.parsePosts(parsed);
    if (!checked.ok) return { ok: false, posts: [], reason: INVALID_SCAN };
    return { ok: true, posts: checked.posts, reason: 'ok' };
  }

  /**
   * zoneOffsetMinutes(timeZone, at) -> minutes east of UTC, or null.
   *
   * Uses Intl; returns null when the zone is unknown or Intl is unavailable,
   * so the caller can fall back to UTC honestly.
   */
  function zoneOffsetMinutes(timeZone, at) {
    if (typeof timeZone !== 'string' || timeZone.trim().length === 0) return null;
    if (typeof Intl === 'undefined' || typeof Intl.DateTimeFormat !== 'function') return null;
    if (typeof at !== 'number' || !Number.isFinite(at)) return null;
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone.trim(),
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const parts = formatter.formatToParts(new Date(at));
      const map = {};
      for (const part of parts) map[part.type] = part.value;
      if (!map.year || !map.month || !map.day) return null;
      const asUTC = Date.UTC(
        Number(map.year),
        Number(map.month) - 1,
        Number(map.day),
        Number(map.hour),
        Number(map.minute),
        Number(map.second)
      );
      if (!Number.isFinite(asUTC)) return null;
      const minutes = Math.round((asUTC - Math.floor(at / 1000) * 1000) / 60000);
      if (!Number.isFinite(minutes) || Math.abs(minutes) > 14 * 60) return null;
      return minutes;
    } catch (_) {
      return null;
    }
  }

  /**
   * offsetResolver(timeZone) -> { offset(at), resolved, minutes }
   *
   * Returns a function giving that zone's offset at each timestamp; unknown
   * zones fall back to UTC (0) and report `resolved: false`.
   */
  function offsetResolver(timeZone) {
    const probe = zoneOffsetMinutes(timeZone, 1_700_000_000_000);
    if (probe === null) {
      return {
        resolved: false,
        offset: function () {
          return 0;
        },
      };
    }
    return {
      resolved: true,
      offset: function (at) {
        const minutes = zoneOffsetMinutes(timeZone, at);
        return minutes === null ? 0 : minutes;
      },
    };
  }

  /** formatOffset(minutes) -> "UTC+02:00", "UTC-05:30", "UTC". */
  function formatOffset(minutes) {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value === 0) return 'UTC';
    const sign = value > 0 ? '+' : '-';
    const abs = Math.abs(Math.round(value));
    const hours = Math.floor(abs / 60);
    const mins = abs % 60;
    return (
      'UTC' +
      sign +
      (hours < 10 ? '0' + hours : String(hours)) +
      ':' +
      (mins < 10 ? '0' + mins : String(mins))
    );
  }

  /**
   * buildReport(state, { threshold, timeZone }) -> result
   *
   * `state.posts` is the post list (from storage or a paste). Nothing is
   * mutated. Returns `{ ok, summary, best, heatmap, bestTimes, csv, timeZone,
   * offsetLabel, resolvedZone, threshold, reason }`.
   */
  function buildReport(state, options) {
    if (!analytics) return { ok: false, reason: NO_CORE };
    const source = isRecord(state) ? state : {};
    const opts = isRecord(options) ? options : {};
    const parsedPosts = analytics.parsePosts(source.posts === undefined ? [] : source.posts);
    if (!parsedPosts.ok) return { ok: false, reason: parsedPosts.reason };
    const posts = parsedPosts.posts;
    const threshold = readThreshold(
      opts.threshold === undefined || opts.threshold === null ? source.threshold : opts.threshold
    );
    if (!threshold.ok) return { ok: false, reason: threshold.reason };

    const timeZone =
      typeof opts.timeZone === 'string' && opts.timeZone.trim().length > 0
        ? opts.timeZone.trim()
        : 'UTC';
    const resolver = offsetResolver(timeZone);

    const summary = analytics.summarize(posts);
    const best = analytics.bestPosts(posts, { minLikes: threshold.value });
    const map = analytics.heatmap(posts, resolver.offset);
    const times = analytics.bestTimes(posts, resolver.offset, 5);
    const csv = analytics.toCsv(posts, resolver.offset);
    if (!summary.ok || !best.ok || !map.ok || !times.ok || !csv.ok) {
      return { ok: false, reason: 'invalid-options' };
    }

    const sampleAt = posts.length === 0 ? 0 : posts.map((post) => post.at).sort((a, b) => a - b)[Math.floor((posts.length - 1) / 2)];
    const label = resolver.resolved ? formatOffset(resolver.offset(sampleAt || 1_700_000_000_000)) : 'UTC';

    return {
      ok: true,
      summary,
      best: best.posts,
      threshold: threshold.value,
      heatmap: map,
      bestTimes: times.times,
      csv: csv.csv,
      csvRows: csv.rows,
      timeZone,
      resolvedZone: resolver.resolved,
      offsetLabel: label,
      reason: 'ok',
    };
  }

  return {
    storeKey,
    emptyState,
    readThreshold,
    readState,
    parseScan,
    zoneOffsetMinutes,
    offsetResolver,
    formatOffset,
    buildReport,
    MAX_THRESHOLD,
    DEFAULT_THRESHOLD,
    CORRUPT,
    NO_CORE,
    INVALID_JSON,
    EMPTY_SCAN,
    INVALID_SCAN,
    INVALID_THRESHOLD,
  };
});
