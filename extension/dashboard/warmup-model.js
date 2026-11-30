(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/warmup.js'));
  } else {
    root.QueuebirdWarmupModel = factory(root.QueuebirdCore.warmup);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (warmup) {
  'use strict';

  /**
   * Warm-up view model.
   *
   * Turns the stored `{ plan, performed }` value for one profile into the
   * day/risk/remaining figures the Accounts workspace shows. The plan editor
   * accepts one line per day in `posts,replies,follows` form; `core/warmup.js`
   * validates it and computes the status.
   *
   * No DOM, network, clock or randomness: `today` is passed in as `YYYY-MM-DD`.
   * The module never writes storage and never mutates its input.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const CORRUPT = 'corrupt';
  const INVALID_TEXT = 'invalid-text';
  const DAY_MS = 86400000;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function parseTargets(line) {
    const parts = line.split(',').map((part) => part.trim());
    if (parts.length !== 3) return null;
    const values = [];
    for (const part of parts) {
      if (!/^\d+$/.test(part)) return null;
      const value = Number(part);
      if (!Number.isSafeInteger(value)) return null;
      values.push(value);
    }
    return { posts: values[0], replies: values[1], follows: values[2] };
  }

  /**
   * Parses one line per day: `posts,replies,follows`.
   *
   * Blank lines are ignored. A malformed line fails the whole parse; the caller
   * shows the reason instead of saving a partial plan.
   */
  function parsePlanText(text, startDate) {
    if (typeof text !== 'string') {
      return { ok: false, plan: null, reason: INVALID_TEXT };
    }
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) {
      return { ok: false, plan: null, reason: INVALID_TEXT };
    }

    const days = [];
    for (const line of lines) {
      const targets = parseTargets(line);
      if (targets === null) {
        return { ok: false, plan: null, reason: INVALID_TEXT };
      }
      days.push(targets);
    }

    const created = warmup.createWarmupPlan({ days, startDate });
    if (!created.ok) {
      return { ok: false, plan: null, reason: created.reason };
    }
    return { ok: true, plan: created.plan, reason: OK };
  }

  /** The 1-based plan day for a `YYYY-MM-DD` date, or null when it is outside. */
  function dayIndex(plan, today) {
    if (!isRecord(plan) || typeof plan.startDate !== 'string' || typeof today !== 'string') {
      return null;
    }
    const start = Date.parse(plan.startDate + 'T00:00:00Z');
    const now = Date.parse(today + 'T00:00:00Z');
    if (!Number.isFinite(start) || !Number.isFinite(now)) return null;
    return Math.floor((now - start) / DAY_MS) + 1;
  }

  function planText(plan) {
    if (!isRecord(plan) || !Array.isArray(plan.days)) return '';
    return plan.days
      .map((day) => `${day.posts},${day.replies},${day.follows}`)
      .join('\n');
  }

  /**
   * Builds the warm-up view for one stored record.
   *
   * `record` is the `{ value, revision }` envelope, `today` is `YYYY-MM-DD`, and
   * `caps` is the active profile's limits. A missing record is `empty`; a
   * present but invalid plan is `corrupt` and is not repaired.
   */
  function buildWarmupState(input) {
    const source = isRecord(input) ? input : {};
    const record = source.record;

    if (record === undefined) {
      return emptyState(EMPTY);
    }
    if (!isRecord(record) || !isRecord(record.value)) {
      return emptyState(CORRUPT, false);
    }

    const value = record.value;
    const checked = warmup.createWarmupPlan(value.plan);
    if (!checked.ok) {
      return emptyState(CORRUPT, false);
    }

    const plan = checked.plan;
    const today = typeof source.today === 'string' ? source.today : null;
    const index = today === null ? 1 : dayIndex(plan, today);
    const day = index !== null && index >= 1 && index <= plan.days.length ? index : null;

    let status = null;
    if (day !== null) {
      const computed = warmup.dayStatus({
        plan,
        day,
        performed: value.performed,
        caps: source.caps,
      });
      if (computed.ok) {
        status = {
          day: computed.day,
          level: computed.level,
          actions: computed.actions,
        };
      }
    }

    const csv = warmup.warmupCsv({
      profile: source.profile,
      plan,
      performed: value.performed,
      caps: source.caps,
    });

    return {
      ok: true,
      state: OK,
      reason: OK,
      plan,
      text: planText(plan),
      day,
      status,
      csv: csv.ok ? csv.csv : null,
      revision: typeof record.revision === 'number' ? record.revision : 0,
    };
  }

  function emptyState(reason, ok) {
    return {
      ok: ok !== false,
      state: reason === CORRUPT ? CORRUPT : EMPTY,
      reason,
      plan: null,
      text: '',
      day: null,
      status: null,
      csv: null,
      revision: 0,
    };
  }

  /** The JSON-safe value to persist, or null when the plan is invalid. */
  function toStorageValue(plan, performed) {
    const checked = warmup.createWarmupPlan(plan);
    if (!checked.ok) return null;
    const usage = isRecord(performed) ? performed : {};
    return { plan: checked.plan, performed: usage };
  }

  /**
   * Records one manual action against a stored `{ plan, performed }` value.
   *
   * Returns the next value to persist, or a refusal when there is no readable
   * plan. `overCap` is reported, not hidden: the record still moves past a
   * configured cap so the health panel tells the truth.
   */
  function recordPerformed(value, action, count, caps) {
    if (!isRecord(value) || !isRecord(value.plan)) {
      return { ok: false, value: null, overCap: false, reason: 'no-plan' };
    }
    const checked = warmup.recordAction({
      performed: value.performed,
      action,
      count,
      caps,
    });
    if (!checked.ok) {
      return { ok: false, value: null, overCap: false, reason: checked.reason };
    }
    return {
      ok: true,
      value: { plan: value.plan, performed: checked.performed },
      overCap: checked.overCap,
      reason: OK,
    };
  }

  return {
    parsePlanText,
    buildWarmupState,
    toStorageValue,
    recordPerformed,
    planText,
    dayIndex,
    OK,
    EMPTY,
    CORRUPT,
  };
});
