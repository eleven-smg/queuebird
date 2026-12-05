'use strict';

/**
 * Trickle planner for paced write actions.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Self-contained like every core module: the rate-limit module is passed in as
 * `ratelimit`, so the safety policy still has exactly one home in
 * `core/ratelimit.js` and nothing is duplicated here.
 *
 * "Unbookmark/unlike during harvest" and "like the next N from here" are write
 * loops. Running them at full speed is what gets an account limited. This
 * planner turns "do N of them" into a concrete, checkable schedule: which steps
 * may run in this pass, at what time each may start, and which steps are held
 * back (run cap, day cap, hard ceiling, spacing, or a stop the operator
 * pressed).
 *
 * The caller executes only the `ready` steps and only at or after `dueAt`.
 * `held` steps stay where they are; a later run plans them again. Nothing here
 * performs an action or touches X.
 */

const INVALID_INPUT = 'invalid-input';
const INVALID_ACTION = 'invalid-action';
const INVALID_COUNT = 'invalid-count';
const INVALID_NOW = 'invalid-now';
const INVALID_LIMITS = 'invalid-limits';
const INVALID_RATELIMIT = 'invalid-ratelimit';
const STOPPED = 'stopped';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRatelimit(value) {
  return (
    isRecord(value) &&
    typeof value.checkAction === 'function' &&
    typeof value.recordUse === 'function' &&
    typeof value.emptyUsage === 'function' &&
    Array.isArray(value.ACTIONS) &&
    isRecord(value.DEFAULTS)
  );
}

/** `{ run, day }` with missing fields as 0; anything malformed is refused. */
function readUsage(value) {
  if (value === undefined || value === null) return { run: 0, day: 0 };
  if (!isRecord(value)) return null;
  const usage = { run: 0, day: 0 };
  for (const field of ['run', 'day']) {
    if (value[field] === undefined) continue;
    if (!Number.isSafeInteger(value[field]) || value[field] < 0) return null;
    usage[field] = value[field];
  }
  return usage;
}

/**
 * planSteps({ action, count, used, limits, now, lastAt, cooldownUntil, stop })
 *   -> { ok, steps, ready, held, stopAt, reason }
 *
 * - `count` is how many actions the caller wants; there is no maximum here.
 * - `used` is `{ run, day }` so far in this run / day.
 * - `limits` is the same object `core/ratelimit.js` accepts; `null` fields are
 *   uncapped. A caller that wants "no cap" passes nulls deliberately and owns
 *   that choice; the planner only reports what it was given.
 * - `stop: true` holds every step: the operator already asked to stop.
 * - The first step may be pushed past `now` to honour the spacing since
 *   `lastAt`; later ready steps follow at `minSpacingMs` intervals.
 * - The first refusal ends the pass: that step and every later one is held
 *   with the same reason, at the retry time when there is one. A later run
 *   plans again from fresh counters.
 * - Each step is `{ index, state, dueAt, waitMs, reason }`. `state` is
 *   `ready` or `held`; `waitMs` is how long from `now`, 0 when immediate.
 */
function planSteps(input, ratelimit) {
  if (!isRatelimit(ratelimit)) return failure(INVALID_RATELIMIT);
  if (!isRecord(input)) return failure(INVALID_INPUT);

  let action;
  let count;
  let used;
  let limits;
  let now;
  let lastAt;
  let cooldownUntil;
  let stop;
  try {
    action = input.action;
    count = input.count;
    used = input.used;
    limits = input.limits;
    now = input.now;
    lastAt = input.lastAt;
    cooldownUntil = input.cooldownUntil;
    stop = input.stop;
  } catch (_) {
    return failure(INVALID_INPUT);
  }

  if (typeof action !== 'string' || !ratelimit.ACTIONS.includes(action)) {
    return failure(INVALID_ACTION);
  }
  if (!Number.isSafeInteger(count) || count < 1) return failure(INVALID_COUNT);
  if (!Number.isSafeInteger(now) || now < 0) return failure(INVALID_NOW);
  if (limits !== undefined && limits !== null && !isRecord(limits)) {
    return failure(INVALID_LIMITS);
  }

  const running = readUsage(used);
  if (running === null) return failure('invalid-usage');

  const spacing = spacingOf(limits, action, ratelimit);
  const steps = [];
  let ready = 0;
  let held = 0;
  let cursor = now;
  let previousDueAt =
    typeof lastAt === 'number' && Number.isSafeInteger(lastAt) && lastAt >= 0 ? lastAt : null;
  let blocked = null;

  for (let index = 0; index < count; index += 1) {
    if (stop === true) {
      steps.push(step(index, 'held', cursor, now, STOPPED));
      held += 1;
      continue;
    }
    if (blocked !== null) {
      steps.push(step(index, 'held', blocked.dueAt, now, blocked.reason));
      held += 1;
      continue;
    }

    const dueAt =
      previousDueAt !== null && previousDueAt + spacing > cursor
        ? previousDueAt + spacing
        : cursor;

    const decision = ratelimit.checkAction({
      action,
      used: running,
      limits,
      now: dueAt,
      lastAt: previousDueAt,
      cooldownUntil,
    });

    if (decision.ok) {
      steps.push(step(index, 'ready', dueAt, now, 'ok'));
      ready += 1;
      const recorded = ratelimit.recordUse({ used: running, count: 1 });
      if (recorded.ok) {
        running.run = recorded.used.run;
        running.day = recorded.used.day;
      }
      previousDueAt = dueAt;
      cursor = dueAt + spacing;
      continue;
    }

    const retryAt = decision.retryAt === null ? cursor : decision.retryAt;
    blocked = { reason: decision.reason, dueAt: retryAt };
    steps.push(step(index, 'held', retryAt, now, decision.reason));
    held += 1;
  }

  const last = steps[steps.length - 1];
  return {
    ok: true,
    steps,
    ready,
    held,
    stopAt: last ? last.dueAt : now,
    reason: 'ok',
  };
}

function spacingOf(limits, action, ratelimit) {
  if (!isRecord(limits)) {
    return ratelimit.DEFAULTS[action] ? ratelimit.DEFAULTS[action].minSpacingMs : 0;
  }
  if (typeof limits.minSpacingMs === 'number' && limits.minSpacingMs >= 0) {
    return limits.minSpacingMs;
  }
  return ratelimit.DEFAULTS[action] ? ratelimit.DEFAULTS[action].minSpacingMs : 0;
}

function step(index, state, dueAt, now, reason) {
  return {
    index,
    state,
    dueAt,
    waitMs: Math.max(0, dueAt - now),
    reason: state === 'ready' ? 'ok' : reason,
  };
}

function failure(reason) {
  return { ok: false, steps: [], ready: 0, held: 0, stopAt: null, reason };
}

/**
 * shouldStop(signals) -> boolean
 *
 * The stop button writes `{ stopped: true }`. Anything else — a missing object,
 * a stale flag — means keep going, so a lost signal can never stop a run.
 */
function shouldStop(signals) {
  return isRecord(signals) && signals.stopped === true;
}

module.exports = {
  planSteps,
  shouldStop,
  INVALID_INPUT,
  INVALID_ACTION,
  INVALID_COUNT,
  INVALID_NOW,
  INVALID_LIMITS,
  INVALID_RATELIMIT,
  STOPPED,
};
