'use strict';

/**
 * Session windows for the posting timetable.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The owner schedules in sessions: a few sittings a day, a dozen posts each,
 * both numbers editable, and no separate daily cap — the sessions ARE the cap
 * (posts per session × sessions per day). This module turns a daily window
 * into that session structure; `core/plan.js` places slots inside the windows.
 *
 * A window `[windowStart, windowEnd)` in minutes is divided into `perDay`
 * equal sub-windows. A shorter final sub-window absorbs the rounding
 * remainder, so no minute is ever lost or doubled. With no window given, the
 * whole day `[0, 1440)` is divided.
 */

const INVALID_INPUT = 'invalid-input';
const INVALID_PER_DAY = 'invalid-per-day';
const INVALID_POSTS = 'invalid-posts';
const INVALID_WINDOW = 'invalid-window';

const DAY_MINUTES = 1440;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readMinute(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return null;
  if (value < 0 || value > DAY_MINUTES) return null;
  return value;
}

/**
 * sessionWindows({ windowStart, windowEnd, perDay, postsPerSession }) ->
 *   { ok, windows, capacity, reason }
 *
 * - `windows` is `{ index, start, end }` list in ascending minute order,
 *   `end` exclusive.
 * - `capacity` is `perDay * postsPerSession` — the effective day cap.
 * - Without `windowStart`/`windowEnd` the day is divided from 00:00.
 */
function sessionWindows(input) {
  if (!isRecord(input)) return failure(INVALID_INPUT);

  let perDay;
  let postsPerSession;
  let windowStart;
  let windowEnd;
  try {
    perDay = input.perDay;
    postsPerSession = input.postsPerSession;
    windowStart = input.windowStart === undefined ? 0 : input.windowStart;
    windowEnd = input.windowEnd === undefined ? DAY_MINUTES : input.windowEnd;
  } catch (_) {
    return failure(INVALID_INPUT);
  }

  if (!Number.isSafeInteger(perDay) || perDay < 1) return failure(INVALID_PER_DAY);
  if (!Number.isSafeInteger(postsPerSession) || postsPerSession < 1) {
    return failure(INVALID_POSTS);
  }

  const start = readMinute(windowStart);
  const end = readMinute(windowEnd);
  if (start === null || end === null) return failure(INVALID_WINDOW);
  if (start >= end) return failure(INVALID_WINDOW);

  const span = end - start;
  const length = Math.floor(span / perDay);
  if (length < 1) return failure(INVALID_WINDOW);

  const windows = [];
  let cursor = start;
  for (let index = 0; index < perDay; index += 1) {
    const isLast = index === perDay - 1;
    const windowEnd_ = isLast ? end : cursor + length;
    windows.push({ index, start: cursor, end: windowEnd_ });
    cursor = windowEnd_;
  }

  return {
    ok: true,
    windows,
    capacity: perDay * postsPerSession,
    reason: 'ok',
  };
}

/** The session a minute falls into, or null when it is outside the windows. */
function sessionAt(windows, minute) {
  if (!Array.isArray(windows)) return null;
  if (typeof minute !== 'number' || !Number.isSafeInteger(minute)) return null;
  for (const window of windows) {
    if (!isRecord(window)) continue;
    if (minute >= window.start && minute < window.end) return window.index;
  }
  return null;
}

/** The start minute of a session index, or null when out of range. */
function sessionStart(windows, index) {
  if (!Array.isArray(windows) || !Number.isSafeInteger(index)) return null;
  const window = windows[index];
  return isRecord(window) && typeof window.start === 'number' ? window.start : null;
}

function failure(reason) {
  return { ok: false, windows: [], capacity: null, reason };
}

module.exports = {
  sessionWindows,
  sessionAt,
  sessionStart,
  INVALID_INPUT,
  INVALID_PER_DAY,
  INVALID_POSTS,
  INVALID_WINDOW,
  DAY_MINUTES,
};
