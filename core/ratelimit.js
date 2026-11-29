'use strict';

/**
 * Rate limits, spacing, cooldowns and the failure breaker.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/ratelimit.js" - issue #144).
 *
 * The defaults are the safety margins from docs/SAFETY-POLICY.md. A caller may
 * lower a cap at any time; raising one needs `allowRaise: true`, which the UI
 * must tie to an explicit confirmation. `resolveLimits` reports what it raised
 * so the caller can write the audit entry.
 *
 * `checkAction` never performs an action. It takes the counters, the caller's
 * clock and the last action time, and returns allow/deny with a reason and a
 * retry time where one exists. Counters are updated by `recordUse`; keeping
 * that separate means a denied check cannot silently consume an allowance.
 *
 * A `null` cap means "uncapped". A cap of `0` is a real cap and blocks.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_ACTION = 'invalid-action';
const INVALID_LIMITS = 'invalid-limits';
const INVALID_OVERRIDES = 'invalid-overrides';
const INVALID_USAGE = 'invalid-usage';
const INVALID_COUNT = 'invalid-count';
const INVALID_NOW = 'invalid-now';
const INVALID_LAST_AT = 'invalid-last-at';
const INVALID_COOLDOWN = 'invalid-cooldown';
const INVALID_FAILURES = 'invalid-failures';
const INVALID_THRESHOLD = 'invalid-threshold';
const CAP_RAISE_REFUSED = 'cap-raise-refused';

const ACTIONS = Object.freeze(['posts', 'likes', 'cleanup', 'harvest']);
const LIMIT_FIELDS = Object.freeze(['perDay', 'perRun', 'hardCeiling', 'minSpacingMs']);
const CAP_FIELDS = Object.freeze(['perDay', 'perRun', 'hardCeiling']);
const BREAKER_STATES = Object.freeze(['closed', 'open', 'half-open']);

const MAX_SPACING_MS = 600000;

const DEFAULTS = Object.freeze({
  posts: Object.freeze({ perDay: 48, perRun: null, hardCeiling: null, minSpacingMs: 0 }),
  likes: Object.freeze({ perDay: null, perRun: 50, hardCeiling: 80, minSpacingMs: 1800 }),
  cleanup: Object.freeze({ perDay: null, perRun: 25, hardCeiling: null, minSpacingMs: 0 }),
  harvest: Object.freeze({ perDay: null, perRun: null, hardCeiling: null, minSpacingMs: 0 }),
});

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

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function cloneDefaults() {
  const limits = {};
  for (const action of ACTIONS) limits[action] = { ...DEFAULTS[action] };
  return limits;
}

/** One validated field value, or `undefined` when it is not acceptable. */
function readLimitField(field, raw) {
  if (field === 'minSpacingMs') {
    return isCount(raw) && raw <= MAX_SPACING_MS ? raw : undefined;
  }
  if (raw === null) return null;
  return isCount(raw) ? raw : undefined;
}

/**
 * Fills a partial limits object from the defaults for one action. Returns
 * `null` for anything that is not a plain object of valid fields.
 */
function normalizeLimits(value, action) {
  if (value === undefined || value === null) return { ...DEFAULTS[action] };
  if (!isPlainObject(value)) return null;

  const limits = { ...DEFAULTS[action] };
  try {
    for (const field of LIMIT_FIELDS) {
      if (!has(value, field)) continue;
      const read = readLimitField(field, value[field]);
      if (read === undefined) return null;
      limits[field] = read;
    }
  } catch (_) {
    return null;
  }
  return limits;
}

function isRaise(field, value, base) {
  if (field === 'minSpacingMs') return value < base;
  if (base === null) return value !== null;
  return value === null || value > base;
}

/**
 * Merges overrides into the defaults.
 *
 * Returns `{ ok, limits, raised, reason }`. A raise without `allowRaise` fails
 * with `cap-raise-refused` and the offending `field` (`likes.perDay`); nothing
 * is partially applied. `raised` lists every field the caller explicitly
 * allowed to be raised.
 */
function resolveLimits(input) {
  if (!isPlainObject(input)) {
    return { ok: false, limits: null, raised: [], reason: INVALID_INPUT };
  }

  let overrides;
  let allowRaise;
  try {
    overrides = input.overrides;
    allowRaise = input.allowRaise === true;
  } catch (_) {
    return { ok: false, limits: null, raised: [], reason: INVALID_INPUT };
  }

  if (overrides === undefined || overrides === null) {
    return { ok: true, limits: cloneDefaults(), raised: [], reason: OK };
  }
  if (!isPlainObject(overrides)) {
    return { ok: false, limits: null, raised: [], reason: INVALID_OVERRIDES };
  }

  let keys;
  try {
    keys = Object.keys(overrides);
  } catch (_) {
    return { ok: false, limits: null, raised: [], reason: INVALID_OVERRIDES };
  }

  const limits = cloneDefaults();
  const raised = [];

  for (const action of keys) {
    if (!ACTIONS.includes(action)) {
      return { ok: false, limits: null, raised: [], reason: INVALID_ACTION, field: action };
    }

    let value;
    try {
      value = overrides[action];
    } catch (_) {
      return { ok: false, limits: null, raised: [], reason: INVALID_OVERRIDES };
    }
    if (!isPlainObject(value)) {
      return { ok: false, limits: null, raised: [], reason: INVALID_LIMITS, field: action };
    }

    let fields;
    try {
      fields = Object.keys(value);
    } catch (_) {
      return { ok: false, limits: null, raised: [], reason: INVALID_LIMITS, field: action };
    }

    for (const field of fields) {
      if (!LIMIT_FIELDS.includes(field)) {
        return {
          ok: false,
          limits: null,
          raised: [],
          reason: INVALID_LIMITS,
          field: `${action}.${field}`,
        };
      }

      let raw;
      try {
        raw = value[field];
      } catch (_) {
        return { ok: false, limits: null, raised: [], reason: INVALID_LIMITS, field: `${action}.${field}` };
      }

      const read = readLimitField(field, raw);
      if (read === undefined) {
        return {
          ok: false,
          limits: null,
          raised: [],
          reason: INVALID_LIMITS,
          field: `${action}.${field}`,
        };
      }

      const label = `${action}.${field}`;
      const raise = isRaise(field, read, DEFAULTS[action][field]);
      if (raise && !allowRaise) {
        return { ok: false, limits: null, raised: [], reason: CAP_RAISE_REFUSED, field: label };
      }
      if (raise) raised.push(label);
      limits[action][field] = read;
    }
  }

  return { ok: true, limits, raised, reason: OK };
}

/**
 * Accepts either one action's limits or the full map from `resolveLimits`.
 *
 * A full map that lacks the requested action fails closed instead of silently
 * falling back to the defaults: a caller who lowered a cap must not get the
 * higher default because it passed the map at the wrong level.
 */
function readScopedLimits(value, action) {
  if (value === undefined || value === null) return { ...DEFAULTS[action] };
  if (!isPlainObject(value)) return null;

  let isMap = false;
  try {
    isMap = ACTIONS.some((name) => has(value, name));
  } catch (_) {
    return null;
  }
  if (!isMap) return normalizeLimits(value, action);

  let scoped;
  try {
    scoped = value[action];
  } catch (_) {
    return null;
  }
  if (scoped === undefined) return null;
  return normalizeLimits(scoped, action);
}

function emptyUsage() {
  return { run: 0, day: 0 };
}

/** Reads `{ run, day }`; missing fields become 0, unknown fields are dropped. */
function readUsage(value) {
  if (value === undefined || value === null) return emptyUsage();
  if (!isPlainObject(value)) return null;

  const usage = emptyUsage();
  try {
    for (const field of ['run', 'day']) {
      if (!has(value, field)) continue;
      if (!isCount(value[field])) return null;
      usage[field] = value[field];
    }
  } catch (_) {
    return null;
  }
  return usage;
}

/**
 * Adds to both counters. Returns `{ ok, used, reason }` with a new object; the
 * input is never mutated.
 */
function recordUse(input) {
  if (!isPlainObject(input)) {
    return { ok: false, used: null, reason: INVALID_INPUT };
  }

  let used;
  let count;
  try {
    used = input.used;
    count = input.count;
  } catch (_) {
    return { ok: false, used: null, reason: INVALID_INPUT };
  }

  const current = readUsage(used);
  if (current === null) {
    return { ok: false, used: null, reason: INVALID_USAGE };
  }
  if (!Number.isSafeInteger(count) || count < 1) {
    return { ok: false, used: null, reason: INVALID_COUNT };
  }

  const next = { run: current.run + count, day: current.day + count };
  if (!Number.isSafeInteger(next.run) || !Number.isSafeInteger(next.day)) {
    return { ok: false, used: null, reason: INVALID_COUNT };
  }
  return { ok: true, used: next, reason: OK };
}

function deny(reason, retryAt) {
  return { ok: false, decision: 'deny', reason, retryAt: retryAt === undefined ? null : retryAt, remaining: null };
}

/**
 * Decides whether one more action may run now.
 *
 * `used` is `{ run, day }`; `limits` is optional and fills from the defaults.
 * `now`, `lastAt` and `cooldownUntil` are caller clock values. Returns
 * `{ ok, decision, reason, retryAt, remaining }` where `remaining` is
 * `{ run, day }`, each `null` when the matching cap is uncapped.
 *
 * Deny reasons: `cooldown`, `run-cap`, `hard-ceiling`, `day-cap`, `spacing`.
 */
function checkAction(input) {
  if (!isPlainObject(input)) return deny(INVALID_INPUT);

  let action;
  let used;
  let limits;
  let now;
  let lastAt;
  let cooldownUntil;
  try {
    action = input.action;
    used = input.used;
    limits = input.limits;
    now = input.now;
    lastAt = input.lastAt;
    cooldownUntil = input.cooldownUntil;
  } catch (_) {
    return deny(INVALID_INPUT);
  }

  if (typeof action !== 'string' || !ACTIONS.includes(action)) {
    return deny(INVALID_ACTION);
  }

  const usage = readUsage(used);
  if (usage === null) return deny(INVALID_USAGE);

  const effective = readScopedLimits(limits, action);
  if (effective === null) return deny(INVALID_LIMITS);

  if (now !== undefined && now !== null && !isCount(now)) return deny(INVALID_NOW);
  if (lastAt !== undefined && lastAt !== null && !isCount(lastAt)) return deny(INVALID_LAST_AT);
  if (cooldownUntil !== undefined && cooldownUntil !== null && !isCount(cooldownUntil)) {
    return deny(INVALID_COOLDOWN);
  }

  const clock = now === undefined || now === null ? null : now;

  if (cooldownUntil !== undefined && cooldownUntil !== null) {
    if (clock === null) return deny(INVALID_NOW);
    if (clock < cooldownUntil) return deny('cooldown', cooldownUntil);
  }

  if (effective.perRun !== null && usage.run >= effective.perRun) {
    return deny('run-cap');
  }
  if (effective.hardCeiling !== null && usage.day >= effective.hardCeiling) {
    return deny('hard-ceiling');
  }
  if (effective.perDay !== null && usage.day >= effective.perDay) {
    return deny('day-cap');
  }

  if (effective.minSpacingMs > 0 && lastAt !== undefined && lastAt !== null) {
    if (clock === null) return deny(INVALID_NOW);
    if (clock - lastAt < effective.minSpacingMs) {
      return deny('spacing', lastAt + effective.minSpacingMs);
    }
  }

  const dayCaps = [effective.perDay, effective.hardCeiling].filter((cap) => cap !== null);
  const dayCap = dayCaps.length === 0 ? null : Math.min(...dayCaps);

  return {
    ok: true,
    decision: 'allow',
    reason: OK,
    retryAt: null,
    remaining: {
      run: effective.perRun === null ? null : Math.max(0, effective.perRun - usage.run),
      day: dayCap === null ? null : Math.max(0, dayCap - usage.day),
    },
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

module.exports = {
  resolveLimits,
  checkAction,
  breakerState,
  emptyUsage,
  recordUse,
  DEFAULTS,
  ACTIONS,
  LIMIT_FIELDS,
  CAP_FIELDS,
  BREAKER_STATES,
};
