'use strict';

/**
 * Future slot planning for the native scheduler.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/plan.js" - issues #96, #106 and #123).
 *
 * A plan is built only from the arguments: `now` is the clock, `reservations`
 * are minutes already used, and `settings.timezone` decides which local day a
 * timestamp belongs to. Inputs are never mutated.
 *
 * Optional `settings.windowStart` / `settings.windowEnd` ("HH:MM", local time)
 * restrict slots to `[windowStart, windowEnd)`. Both are absent by default, in
 * which case planning is unchanged. Overnight windows are not supported.
 *
 * Optional `settings.sessions = { perDay, postsPerSession }` replaces the
 * standalone daily cap with the owner's session structure: the effective cap
 * is `perDay × postsPerSession` (12 × 4 = 48 by default). In session mode
 * `dailyCap` must be absent. Slots are still spaced by `spacingMinutes` inside
 * the window; the sessions bound how many a day may take.
 */

const OK = 'ok';
const INVALID_SETTINGS = 'invalid-settings';
const INVALID_NOW = 'invalid-now';
const INVALID_INPUT = 'invalid-input';
const MISSING_STATUS_ID = 'missing-status-id';
const UNAVAILABLE = 'unavailable';
const NO_SLOT = 'no-slot';

const MINUTE = 60000;

// Defensive bound for pathological settings, for example a spacing so large
// that the candidate overflows. Normal plans need only a handful of advances.
const MAX_ADVANCES = 1000000;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainObject(value) {
  if (!isRecord(value)) return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch (_) {
    return false;
  }
}

function failure(reason, field) {
  return { slots: [], skipped: [], conflicts: [{ reason, field }], reason };
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

/**
 * Parses a strict "HH:MM" wall-clock string to minutes since local midnight.
 * Rejects seconds, non-zero-padded input and 24:00. Returns `null` otherwise.
 */
function parseWindowTime(value) {
  if (typeof value !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

const PART_TYPES = new Set(['year', 'month', 'day', 'hour', 'minute']);

/**
 * Builds a formatter-backed local-parts helper. `en-CA` with `hourCycle: 'h23'`
 * gives ISO-like parts; assembling them explicitly keeps the values stable
 * across hosts. Returns `null` for invalid timestamps.
 */
function createLocalParts(timezone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  return function localParts(ms) {
    if (!Number.isFinite(ms)) return null;
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return null;
    const parts = {};
    for (const part of formatter.formatToParts(date)) {
      if (PART_TYPES.has(part.type)) parts[part.type] = Number(part.value);
    }
    for (const type of PART_TYPES) {
      if (!Number.isFinite(parts[type])) return null;
    }
    // Some ICU builds report midnight as hour 24 even with h23.
    if (parts.hour === 24) parts.hour = 0;
    return parts;
  };
}

function wallClockToMs(parts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

function matchesWallClock(parts, actual) {
  return actual !== null && wallClockToMs(actual) === wallClockToMs(parts);
}

/**
 * Converts a local wall clock to epoch milliseconds by iterating the zone
 * offset. Three passes converge everywhere except a DST gap, where the
 * requested wall clock does not exist.
 */
function convertWallClock(parts, localParts) {
  const target = wallClockToMs(parts);
  let guess = target;
  for (let pass = 0; pass < 3; pass += 1) {
    const actual = localParts(guess);
    if (actual === null) return null;
    const diff = target - wallClockToMs(actual);
    if (diff === 0) return guess;
    guess += diff;
  }
  return guess;
}

/**
 * `zonedToUtc({ year, month, day, hour, minute }, timezone)` -> epoch ms.
 *
 * If the requested wall clock falls inside a DST gap (for example 01:30 on the
 * London spring-forward day), advancing the requested wall clock one minute at
 * a time (at most 180) until the zone reports it yields the first instant after
 * the gap. We return that instant instead of failing, so a window jump on a
 * spring-forward day still produces a usable slot. This choice is documented
 * in the lane report.
 *
 * An ambiguous autumn-back wall clock (for example 01:30 in London) is not a
 * gap: the offset iteration starts from the wall clock read as UTC and settles
 * on the later, post-transition occurrence. That is the choice used here.
 */
function zonedToUtc(parts, timezone) {
  const localParts = createLocalParts(timezone);
  const guess = convertWallClock(parts, localParts);
  if (guess === null) return null;
  if (matchesWallClock(parts, localParts(guess))) return guess;

  let wall = wallClockToMs(parts);
  for (let shift = 0; shift < 180; shift += 1) {
    wall += MINUTE;
    const date = new Date(wall);
    const shifted = {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
    };
    const instant = convertWallClock(shifted, localParts);
    if (instant !== null && matchesWallClock(shifted, localParts(instant))) {
      return instant;
    }
  }
  return null;
}

/** Calendar-day arithmetic on a local date, free of zone offsets. */
function addDays(date, days) {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** The instant of `windowStart` on `local`'s day plus `daysAhead` days. */
function windowStartInstant(local, daysAhead, ctx) {
  const date = addDays(local, daysAhead);
  return zonedToUtc(
    {
      year: date.year,
      month: date.month,
      day: date.day,
      hour: Math.floor(ctx.window.start / 60),
      minute: ctx.window.start % 60,
    },
    ctx.timezone
  );
}

/**
 * Jumps to the window start on the same day (when still in the future) or on
 * the next local day. Day jumps go through `zonedToUtc`, never
 * `+ 24 * 60 * 60 * 1000`, so a DST change cannot shift the window.
 */
function nextWindowStart(at, local, ctx, daysAhead) {
  const instant = windowStartInstant(local, daysAhead, ctx);
  if (instant === null) return null;
  if (instant > at) return instant;
  if (daysAhead > 0) return null;
  return windowStartInstant(local, 1, ctx);
}

function checkSettings(settings) {
  if (!isPlainObject(settings)) return { ok: false, field: 'settings' };

  let timezone;
  let dailyCap;
  let spacingMinutes;
  let windowStart;
  let windowEnd;
  let sessions;
  try {
    ({ timezone, dailyCap, spacingMinutes, windowStart, windowEnd, sessions } = settings);
  } catch (_) {
    return { ok: false, field: 'settings' };
  }

  if (typeof timezone !== 'string' || timezone.trim().length === 0) {
    return { ok: false, field: 'timezone' };
  }

  let localParts;
  try {
    localParts = createLocalParts(timezone);
  } catch (_) {
    return { ok: false, field: 'timezone' };
  }

  // Session mode: the daily cap is derived from the session structure
  // (posts per session × sessions per day) instead of a standalone number.
  let sessionInfo = null;
  if (sessions !== undefined && sessions !== null) {
    if (!isPlainObject(sessions)) return { ok: false, field: 'sessions' };
    if (dailyCap !== undefined && dailyCap !== null) {
      return { ok: false, field: 'dailyCap' };
    }
    if (!Number.isSafeInteger(sessions.perDay) || sessions.perDay < 1) {
      return { ok: false, field: 'sessions' };
    }
    if (!Number.isSafeInteger(sessions.postsPerSession) || sessions.postsPerSession < 1) {
      return { ok: false, field: 'sessions' };
    }
    if (sessions.perDay * sessions.postsPerSession > 1000000) {
      return { ok: false, field: 'sessions' };
    }
    sessionInfo = {
      perDay: sessions.perDay,
      postsPerSession: sessions.postsPerSession,
      capacity: sessions.perDay * sessions.postsPerSession,
    };
    dailyCap = sessionInfo.capacity;
  }

  if (!Number.isInteger(dailyCap) || dailyCap < 1) {
    return { ok: false, field: 'dailyCap' };
  }
  if (!Number.isInteger(spacingMinutes) || spacingMinutes < 1) {
    return { ok: false, field: 'spacingMinutes' };
  }

  let window = null;
  const hasStart = windowStart !== undefined;
  const hasEnd = windowEnd !== undefined;
  if (hasStart !== hasEnd) {
    // Only one bound present: name the bound that was supplied.
    return { ok: false, field: hasStart ? 'windowStart' : 'windowEnd' };
  }
  if (hasStart) {
    const start = parseWindowTime(windowStart);
    if (start === null) return { ok: false, field: 'windowStart' };
    const end = parseWindowTime(windowEnd);
    if (end === null) return { ok: false, field: 'windowEnd' };
    // Overnight windows are out of scope: start must be strictly before end.
    if (start >= end) return { ok: false, field: 'windowStart' };
    window = { start, end };
  }

  const dayKey = (ms) => {
    const parts = localParts(ms);
    if (parts === null) return null;
    return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  };

  return {
    ok: true,
    timezone,
    localParts,
    dayKey,
    dailyCap,
    spacingMinutes,
    window,
    sessions: sessionInfo,
  };
}

/**
 * Finds the first candidate at or after `start` whose minute is not reserved
 * and whose local day still has room under the daily cap. With a window, a
 * candidate outside it (or on a full day) jumps to the next usable window
 * start; without one, the old spacing-only behaviour is kept exactly.
 */
function findSlot(start, ctx) {
  const { dayKey, dailyCap, spacingMs, window } = ctx;
  let at = start;

  for (let advances = 0; advances < MAX_ADVANCES; advances += 1) {
    let local = null;
    if (window !== null) {
      local = ctx.localParts(at);
      if (local === null) return null;
      const minutes = local.hour * 60 + local.minute;
      if (minutes < window.start || minutes >= window.end) {
        const jump = nextWindowStart(at, local, ctx, minutes >= window.end ? 1 : 0);
        if (jump === null) return null;
        at = jump;
        continue;
      }
    }

    if (!ctx.reserved.has(Math.floor(at / MINUTE))) {
      const key = dayKey(at);
      if (key !== null) {
        if ((ctx.counts.get(key) || 0) < dailyCap) return { at, key };
        if (window !== null) {
          const jump = nextWindowStart(at, local, ctx, 1);
          if (jump === null) return null;
          at = jump;
          continue;
        }
      }
    }

    const next = at + spacingMs;
    if (!Number.isFinite(next) || next <= at) return null;
    at = next;
  }
  return null;
}

/**
 * buildPlan({ items, settings, now, reservations }) ->
 *   { slots, skipped, conflicts, reason }
 *
 * slots:     [{ statusId, at }] ascending, strictly after `now`
 * skipped:   [{ statusId, reason: 'unavailable' }]
 * conflicts: [{ reason, field }] for validation, or { reason, item } for items
 */
function buildPlan(input) {
  if (!isPlainObject(input)) return failure(INVALID_SETTINGS, 'settings');

  let settings;
  let now;
  let items;
  let reservations;
  try {
    ({ settings, now, items, reservations } = input);
  } catch (_) {
    return failure(INVALID_SETTINGS, 'settings');
  }

  const checked = checkSettings(settings);
  if (!checked.ok) return failure(INVALID_SETTINGS, checked.field);

  if (typeof now !== 'number' || !Number.isFinite(now)) {
    return failure(INVALID_NOW, 'now');
  }

  const inputConflicts = [];
  if (!Array.isArray(items)) {
    inputConflicts.push({ reason: INVALID_INPUT, field: 'items' });
  }
  if (!Array.isArray(reservations)) {
    inputConflicts.push({ reason: INVALID_INPUT, field: 'reservations' });
  }
  if (inputConflicts.length > 0) {
    return {
      slots: [],
      skipped: [],
      conflicts: inputConflicts,
      reason: INVALID_INPUT,
    };
  }

  const { timezone, localParts, dayKey, dailyCap, spacingMinutes, window } = checked;
  const counts = new Map();
  const reserved = new Set();

  // Historical minutes are reserved and count toward their local day, but are
  // not treated as delivered slots.
  for (const entry of reservations) {
    if (typeof entry !== 'number' || !Number.isFinite(entry)) continue;
    reserved.add(Math.floor(entry / MINUTE));
    const key = dayKey(entry);
    if (key !== null) counts.set(key, (counts.get(key) || 0) + 1);
  }

  const ctx = {
    timezone,
    localParts,
    dayKey,
    dailyCap,
    reserved,
    counts,
    spacingMs: spacingMinutes * MINUTE,
    window,
  };

  const slots = [];
  const skipped = [];
  const conflicts = [];
  let candidate = (Math.floor(now / MINUTE) + 1) * MINUTE;

  for (const item of items) {
    if (!isPlainObject(item)) {
      conflicts.push({ reason: MISSING_STATUS_ID, item });
      continue;
    }

    let statusId;
    try {
      statusId = item.statusId;
    } catch (_) {
      statusId = undefined;
    }
    if (typeof statusId !== 'string' || statusId.trim().length === 0) {
      conflicts.push({ reason: MISSING_STATUS_ID, item });
      continue;
    }

    let availability;
    try {
      availability = item.availability;
    } catch (_) {
      // An unreadable classification is not proof of unavailability.
      availability = undefined;
    }
    if (availability === UNAVAILABLE) {
      skipped.push({ statusId, reason: UNAVAILABLE });
      continue;
    }

    const found = findSlot(candidate, ctx);
    if (found === null) {
      conflicts.push({ reason: NO_SLOT, item });
      continue;
    }

    slots.push({ statusId, at: found.at });
    counts.set(found.key, (counts.get(found.key) || 0) + 1);
    candidate = found.at + ctx.spacingMs;
  }

  return { slots, skipped, conflicts, reason: OK, sessions: checked.sessions };
}

module.exports = { buildPlan };
