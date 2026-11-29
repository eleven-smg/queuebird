'use strict';

/**
 * Warm-up plans and account guardrails.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/warmup.js" - issue #95).
 *
 * A warm-up plan is the user's own day-by-day target for one profile: how many
 * posts, replies and follows they intend to do on each day. This module never
 * performs an action, never creates an account and never simulates a human. It
 * turns the plan and the recorded activity into an allowance and a risk level,
 * so the UI can refuse a run that would exceed the plan or the profile limits.
 *
 * `dayStatus` takes the effective target per action as the lower of the plan
 * target and the profile limit, so tightening a limit takes effect without
 * editing the plan.
 *
 * `breakerState` is a plain circuit breaker over recorded failures. It needs
 * `now` from the caller; it does not read a clock.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_DAYS = 'invalid-days';
const INVALID_START_DATE = 'invalid-start-date';
const INVALID_DAY = 'invalid-day';
const INVALID_PERFORMED = 'invalid-performed';
const INVALID_CAPS = 'invalid-caps';
const INVALID_ACTION = 'invalid-action';
const INVALID_COUNT = 'invalid-count';
const INVALID_FAILURES = 'invalid-failures';
const INVALID_THRESHOLD = 'invalid-threshold';
const INVALID_COOLDOWN = 'invalid-cooldown';
const INVALID_NOW = 'invalid-now';

const ACTION_FIELDS = Object.freeze(['posts', 'replies', 'follows']);
const LEVELS = Object.freeze(['ok', 'watch', 'high', 'over']);
const BREAKER_STATES = Object.freeze(['closed', 'open', 'half-open']);

const MAX_DAYS = 365;
const MAX_TARGET = 10000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86400000;

const LEVEL_RANK = Object.freeze({ ok: 0, watch: 1, high: 2, over: 3 });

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

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function emptyTargets() {
  return { posts: 0, replies: 0, follows: 0 };
}

/** A real calendar date, not just a well-shaped string. `null` otherwise. */
function normalizeDate(value) {
  if (typeof value !== 'string') return null;
  const match = DATE.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const stamp = Date.UTC(year, month - 1, day);
  const date = new Date(stamp);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return value;
}

/**
 * Reads one target/usage record. Missing fields become 0; unknown fields are
 * dropped. Returns `null` for anything that is not a plain object of counts.
 */
function readTargets(value) {
  if (!isPlainObject(value)) return null;

  const targets = emptyTargets();
  try {
    for (const field of ACTION_FIELDS) {
      const raw = value[field];
      if (raw === undefined) continue;
      if (!isCount(raw) || raw > MAX_TARGET) return null;
      targets[field] = raw;
    }
  } catch (_) {
    return null;
  }
  return targets;
}

/**
 * Builds a validated warm-up plan.
 *
 * `days` is the ordered list of daily targets; the plan day number is the
 * position + 1, so a `day` field in the input is ignored. `startDate` is an
 * optional `YYYY-MM-DD` date used only for reporting.
 *
 * Returns `{ ok, plan, reason }`. On failure `plan` is `null`.
 */
function createWarmupPlan(input) {
  if (!isPlainObject(input)) {
    return { ok: false, plan: null, reason: INVALID_INPUT };
  }

  let rawDays;
  let rawStartDate;
  try {
    rawDays = input.days;
    rawStartDate = input.startDate;
  } catch (_) {
    return { ok: false, plan: null, reason: INVALID_INPUT };
  }

  let isArray = false;
  let dayCount = 0;
  try {
    isArray = Array.isArray(rawDays);
    if (isArray) dayCount = rawDays.length;
  } catch (_) {
    isArray = false;
  }
  if (!isArray || dayCount === 0 || dayCount > MAX_DAYS) {
    return { ok: false, plan: null, reason: INVALID_DAYS };
  }

  const days = [];
  for (let index = 0; index < dayCount; index += 1) {
    let rawDay;
    try {
      rawDay = rawDays[index];
    } catch (_) {
      return { ok: false, plan: null, reason: INVALID_DAYS };
    }
    const targets = readTargets(rawDay);
    if (targets === null) {
      return { ok: false, plan: null, reason: INVALID_DAYS };
    }
    days.push({ day: index + 1, ...targets });
  }

  let startDate = null;
  if (rawStartDate !== undefined && rawStartDate !== null) {
    startDate = normalizeDate(rawStartDate);
    if (startDate === null) {
      return { ok: false, plan: null, reason: INVALID_START_DATE };
    }
  }

  return { ok: true, plan: { startDate, days }, reason: OK };
}

function levelFor(target, used) {
  if (used > target) return 'over';
  if (target === 0) return 'ok';
  // Integer arithmetic keeps the thresholds exact and platform independent.
  if (used * 10 < target * 6) return 'ok';
  if (used * 10 < target * 9) return 'watch';
  return 'high';
}

function worstLevel(levels) {
  let worst = 'ok';
  for (const level of levels) {
    if (LEVEL_RANK[level] > LEVEL_RANK[worst]) worst = level;
  }
  return worst;
}

/**
 * The allowance and risk level for one plan day.
 *
 * `performed` is the activity recorded for that day. `caps` is optional and
 * holds the profile limits; the effective target is the lower of the plan
 * target and the cap. Returns
 * `{ ok, day, actions: { posts, replies, follows }, level, reason }`, where
 * each action is `{ target, used, remaining, over }`.
 */
function dayStatus(input) {
  if (!isPlainObject(input)) {
    return { ok: false, day: null, actions: null, level: null, reason: INVALID_INPUT };
  }

  let plan;
  let day;
  let performed;
  let caps;
  try {
    plan = input.plan;
    day = input.day;
    performed = input.performed;
    caps = input.caps;
  } catch (_) {
    return { ok: false, day: null, actions: null, level: null, reason: INVALID_INPUT };
  }

  const planCheck = createWarmupPlan(plan);
  if (!planCheck.ok) {
    return {
      ok: false,
      day: null,
      actions: null,
      level: null,
      reason: planCheck.reason,
    };
  }

  if (!Number.isInteger(day) || day < 1 || day > planCheck.plan.days.length) {
    return { ok: false, day: null, actions: null, level: null, reason: INVALID_DAY };
  }

  const used = readTargets(performed === undefined ? {} : performed);
  if (used === null) {
    return { ok: false, day, actions: null, level: null, reason: INVALID_PERFORMED };
  }

  let limits = emptyTargets();
  if (caps !== undefined && caps !== null) {
    const read = readTargets(caps);
    if (read === null) {
      return { ok: false, day, actions: null, level: null, reason: INVALID_CAPS };
    }
    limits = read;
  }

  const targets = planCheck.plan.days[day - 1];
  const actions = {};
  const levels = [];
  for (const field of ACTION_FIELDS) {
    // A zero cap means "not configured"; it must not block the whole plan.
    const cap = limits[field] > 0 ? limits[field] : Infinity;
    const target = Math.min(targets[field], cap);
    const actionLevel = levelFor(target, used[field]);
    actions[field] = {
      target,
      used: used[field],
      remaining: Math.max(0, target - used[field]),
      over: used[field] > target,
    };
    levels.push(actionLevel);
  }

  return {
    ok: true,
    day,
    actions,
    level: worstLevel(levels),
    reason: OK,
  };
}

/**
 * Circuit breaker over recorded consecutive failures.
 *
 * `closed` below the threshold, `open` until `cooldownUntil`, `half-open`
 * once the cooldown has passed. With no cooldown the breaker stays open until
 * the caller resets the failure count. Returns `{ ok, state, retryAt, reason }`.
 */
function breakerState(input) {
  if (!isPlainObject(input)) {
    return { ok: false, state: null, retryAt: null, reason: INVALID_INPUT };
  }

  let failures;
  let threshold;
  let cooldownUntil;
  let now;
  try {
    failures = input.failures;
    threshold = input.threshold;
    cooldownUntil = input.cooldownUntil;
    now = input.now;
  } catch (_) {
    return { ok: false, state: null, retryAt: null, reason: INVALID_INPUT };
  }

  if (!isCount(failures)) {
    return { ok: false, state: null, retryAt: null, reason: INVALID_FAILURES };
  }
  if (!Number.isSafeInteger(threshold) || threshold < 1) {
    return { ok: false, state: null, retryAt: null, reason: INVALID_THRESHOLD };
  }
  if (cooldownUntil !== undefined && cooldownUntil !== null && !isCount(cooldownUntil)) {
    return { ok: false, state: null, retryAt: null, reason: INVALID_COOLDOWN };
  }

  if (failures < threshold) {
    return { ok: true, state: 'closed', retryAt: null, reason: OK };
  }

  if (!isCount(now)) {
    return { ok: false, state: null, retryAt: null, reason: INVALID_NOW };
  }

  if (cooldownUntil === undefined || cooldownUntil === null) {
    return { ok: true, state: 'open', retryAt: null, reason: OK };
  }
  if (now < cooldownUntil) {
    return { ok: true, state: 'open', retryAt: cooldownUntil, reason: OK };
  }
  return { ok: true, state: 'half-open', retryAt: null, reason: OK };
}

/**
 * Records manually performed actions, for example activity done outside the
 * tool. The record is never mutated. Returns `{ ok, performed, overCap, reason }`.
 *
 * An action that pushes past a configured cap is still recorded and flagged
 * with `overCap: true`: refusing the record would make the health panel lie.
 * Enforcement happens before a new automated run, not in the log.
 */
function recordAction(input) {
  if (!isPlainObject(input)) {
    return { ok: false, performed: null, overCap: false, reason: INVALID_INPUT };
  }

  let performed;
  let action;
  let count;
  let caps;
  try {
    performed = input.performed;
    action = input.action;
    count = input.count;
    caps = input.caps;
  } catch (_) {
    return { ok: false, performed: null, overCap: false, reason: INVALID_INPUT };
  }

  const current = readTargets(performed === undefined ? {} : performed);
  if (current === null) {
    return { ok: false, performed: null, overCap: false, reason: INVALID_PERFORMED };
  }

  if (typeof action !== 'string' || !ACTION_FIELDS.includes(action)) {
    return { ok: false, performed: null, overCap: false, reason: INVALID_ACTION };
  }

  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_TARGET) {
    return { ok: false, performed: null, overCap: false, reason: INVALID_COUNT };
  }

  let cap = 0;
  if (caps !== undefined && caps !== null) {
    const read = readTargets(caps);
    if (read === null) {
      return { ok: false, performed: null, overCap: false, reason: INVALID_CAPS };
    }
    cap = read[action];
  }

  const next = { ...current, [action]: current[action] + count };
  // Keep the recorded total readable by `readTargets`; a larger value would be
  // rejected by the next call and silently lose the record.
  if (next[action] > MAX_TARGET) {
    return { ok: false, performed: null, overCap: false, reason: INVALID_COUNT };
  }
  return {
    ok: true,
    performed: next,
    overCap: cap > 0 && next[action] > cap,
    reason: OK,
  };
}

function dateFor(startDate, day) {
  if (startDate === null) return null;
  const stamp = Date.parse(`${startDate}T00:00:00Z`) + (day - 1) * DAY_MS;
  return new Date(stamp).toISOString().slice(0, 10);
}

function csvField(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * A long-format CSV of the plan and recorded activity, one row per day and
 * action. `profile` is optional and contributes a `handle` column. Returns
 * `{ ok, csv, reason }`. This is a plain string; writing a file is the caller's
 * job.
 */
function warmupCsv(input) {
  if (!isPlainObject(input)) {
    return { ok: false, csv: null, reason: INVALID_INPUT };
  }

  let profile;
  let plan;
  let performed;
  let caps;
  try {
    profile = input.profile;
    plan = input.plan;
    performed = input.performed;
    caps = input.caps;
  } catch (_) {
    return { ok: false, csv: null, reason: INVALID_INPUT };
  }

  const planCheck = createWarmupPlan(plan);
  if (!planCheck.ok) {
    return { ok: false, csv: null, reason: planCheck.reason };
  }

  let handle = '';
  if (profile !== undefined && profile !== null) {
    if (!isPlainObject(profile)) {
      return { ok: false, csv: null, reason: INVALID_INPUT };
    }
    try {
      if (typeof profile.handle === 'string') handle = profile.handle;
    } catch (_) {
      return { ok: false, csv: null, reason: INVALID_INPUT };
    }
  }

  let usage = emptyTargets();
  if (performed !== undefined && performed !== null) {
    const read = readTargets(performed);
    if (read === null) {
      return { ok: false, csv: null, reason: INVALID_PERFORMED };
    }
    usage = read;
  }

  let limits = emptyTargets();
  if (caps !== undefined && caps !== null) {
    const read = readTargets(caps);
    if (read === null) {
      return { ok: false, csv: null, reason: INVALID_CAPS };
    }
    limits = read;
  }

  const lines = ['handle,day,date,action,target,used,remaining,level'];
  for (const day of planCheck.plan.days) {
    const status = dayStatus({
      plan: planCheck.plan,
      day: day.day,
      performed: usage,
      caps: limits,
    });
    const date = dateFor(planCheck.plan.startDate, day.day);
    for (const field of ACTION_FIELDS) {
      const action = status.actions[field];
      lines.push(
        [
          csvField(handle),
          day.day,
          csvField(date),
          field,
          action.target,
          action.used,
          action.remaining,
          levelFor(action.target, action.used),
        ].join(',')
      );
    }
  }

  return { ok: true, csv: `${lines.join('\n')}\n`, reason: OK };
}

module.exports = {
  createWarmupPlan,
  dayStatus,
  breakerState,
  recordAction,
  warmupCsv,
  ACTION_FIELDS,
  LEVELS,
  BREAKER_STATES,
};
