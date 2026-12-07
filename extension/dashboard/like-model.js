(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdLikeModel = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Like/save day counter.
   *
   * Pure view model: no chrome.*, no DOM, no network, no clock of its own —
   * `now` is passed in. The stored record is `{ day, used }` where `day` is
   * the local date string the counter belongs to. A record from another day
   * reads as unused: the ceiling is per day, not per life.
   *
   * The default ceiling is the safety-policy like ceiling (80/day). The owner
   * can run with the rails off, in which case the caller skips the gate but
   * still records usage, so the counter never lies.
   */

  const OK = 'ok';
  const INVALID_INPUT = 'invalid-input';
  const INVALID_HANDLED = 'invalid-handled';
  const DAY_CEILING = 'day-ceiling';

  const DEFAULT_CEILING = 80;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function dayKeyOf(now) {
    if (typeof now !== 'number' || !Number.isFinite(now)) return null;
    try {
      return new Date(now).toDateString();
    } catch (_) {
      return null;
    }
  }

  function readUsage(record) {
    if (record === undefined || record === null) return { day: null, used: 0 };
    if (!isRecord(record)) return null;
    const day = typeof record.day === 'string' ? record.day : null;
    const used = record.used;
    if (used === undefined || used === null) return { day, used: 0 };
    if (!Number.isSafeInteger(used) || used < 0) return null;
    return { day, used };
  }

  /**
   * remainingDay(record, ceiling, now) -> number
   *
   * How many actions the day ceiling still allows. A record from another day,
   * a missing record, or a corrupt record all read as a fresh day. `ceiling`
   * of null means uncapped (the rails are off).
   */
  function remainingDay(record, ceiling, now) {
    if (ceiling === null || ceiling === undefined) return Infinity;
    if (!Number.isSafeInteger(ceiling) || ceiling < 0) return 0;
    const usage = readUsage(record);
    if (usage === null) return 0;
    const today = dayKeyOf(now);
    if (today === null) return 0;
    if (usage.day !== today) return ceiling;
    return Math.max(0, ceiling - usage.used);
  }

  /**
   * nextUsage({ record, handled, now }) -> { ok, value, reason }
   *
   * Adds `handled` to today's counter and returns the record to store. A
   * record from another day resets the counter first.
   */
  function nextUsage(input) {
    if (!isRecord(input)) return { ok: false, value: null, reason: INVALID_INPUT };
    const handled = input.handled;
    if (!Number.isSafeInteger(handled) || handled < 0) {
      return { ok: false, value: null, reason: INVALID_HANDLED };
    }
    const usage = readUsage(input.record);
    if (usage === null) return { ok: false, value: null, reason: INVALID_INPUT };
    const today = dayKeyOf(input.now);
    if (today === null) return { ok: false, value: null, reason: INVALID_INPUT };
    const base = usage.day === today ? usage.used : 0;
    return {
      ok: true,
      value: { day: today, used: base + handled },
      reason: OK,
    };
  }

  return {
    remainingDay,
    nextUsage,
    readUsage,
    DEFAULT_CEILING,
    OK,
    INVALID_INPUT,
    INVALID_HANDLED,
    DAY_CEILING,
  };
});
