'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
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
} = require('../core/ratelimit.js');

test('the defaults match the safety policy', () => {
  assert.deepEqual(DEFAULTS.posts, { perDay: 48, perRun: null, hardCeiling: null, minSpacingMs: 0 });
  assert.deepEqual(DEFAULTS.likes, { perDay: null, perRun: 50, hardCeiling: 80, minSpacingMs: 1800 });
  assert.deepEqual(DEFAULTS.cleanup, { perDay: null, perRun: 25, hardCeiling: null, minSpacingMs: 0 });
  assert.deepEqual(DEFAULTS.harvest, { perDay: null, perRun: null, hardCeiling: null, minSpacingMs: 0 });
});

test('resolveLimits returns a fresh copy of the defaults', () => {
  const result = resolveLimits({});

  assert.equal(result.ok, true);
  assert.deepEqual(result.raised, []);
  assert.deepEqual(result.limits, DEFAULTS);
  assert.notEqual(result.limits.posts, DEFAULTS.posts);
  result.limits.posts.perDay = 1;
  assert.equal(DEFAULTS.posts.perDay, 48);
});

test('resolveLimits lowers a cap and keeps the other fields', () => {
  const result = resolveLimits({ overrides: { posts: { perDay: 24 }, likes: { perRun: 10 } } });

  assert.equal(result.ok, true);
  assert.equal(result.limits.posts.perDay, 24);
  assert.equal(result.limits.likes.perRun, 10);
  assert.equal(result.limits.likes.hardCeiling, 80);
  assert.equal(result.limits.likes.minSpacingMs, 1800);
  assert.deepEqual(result.raised, []);
});

test('resolveLimits refuses a raise without confirmation and applies nothing', () => {
  const result = resolveLimits({
    overrides: { posts: { perDay: 60 }, likes: { perRun: 10 } },
  });

  assert.deepEqual(result, {
    ok: false,
    limits: null,
    raised: [],
    reason: 'cap-raise-refused',
    field: 'posts.perDay',
  });
});

test('resolveLimits allows a confirmed raise and reports it', () => {
  const result = resolveLimits({
    overrides: { posts: { perDay: 60 }, likes: { perRun: 60 } },
    allowRaise: true,
  });

  assert.equal(result.ok, true);
  assert.equal(result.limits.posts.perDay, 60);
  assert.equal(result.limits.likes.perRun, 60);
  assert.deepEqual(result.raised, ['posts.perDay', 'likes.perRun']);
});

test('resolveLimits treats removing a cap as a raise', () => {
  const refused = resolveLimits({ overrides: { posts: { perDay: null } } });
  assert.equal(refused.reason, 'cap-raise-refused');
  assert.equal(refused.field, 'posts.perDay');

  const allowed = resolveLimits({ overrides: { posts: { perDay: null } }, allowRaise: true });
  assert.equal(allowed.limits.posts.perDay, null);
  assert.deepEqual(allowed.raised, ['posts.perDay']);
});

test('resolveLimits treats a shorter spacing as a raise and a longer one as safe', () => {
  assert.equal(
    resolveLimits({ overrides: { likes: { minSpacingMs: 1000 } } }).reason,
    'cap-raise-refused'
  );

  const longer = resolveLimits({ overrides: { likes: { minSpacingMs: 5000 } } });
  assert.equal(longer.ok, true);
  assert.equal(longer.limits.likes.minSpacingMs, 5000);
  assert.deepEqual(longer.raised, []);

  const shorter = resolveLimits({ overrides: { likes: { minSpacingMs: 1000 } }, allowRaise: true });
  assert.deepEqual(shorter.raised, ['likes.minSpacingMs']);
});

test('resolveLimits rejects an unknown action or field', () => {
  assert.deepEqual(resolveLimits({ overrides: { likes2: {} } }), {
    ok: false,
    limits: null,
    raised: [],
    reason: 'invalid-action',
    field: 'likes2',
  });
  assert.equal(
    resolveLimits({ overrides: { likes: { perHour: 5 } } }).reason,
    'invalid-limits'
  );
});

test('resolveLimits rejects malformed values', () => {
  for (const value of [
    { perDay: -1 },
    { perDay: 1.5 },
    { perDay: '24' },
    { perRun: -1 },
    { hardCeiling: 1.5 },
    { minSpacingMs: -1 },
    { minSpacingMs: 600001 },
    { minSpacingMs: '1800' },
  ]) {
    assert.equal(
      resolveLimits({ overrides: { likes: value } }).reason,
      'invalid-limits',
      JSON.stringify(value)
    );
  }
  assert.equal(resolveLimits({ overrides: 'limits' }).reason, 'invalid-overrides');
  assert.equal(resolveLimits({ overrides: { posts: null } }).reason, 'invalid-limits');
});

test('resolveLimits fails closed on hostile input', () => {
  assert.equal(resolveLimits(null).reason, 'invalid-input');
  assert.equal(
    resolveLimits({
      get overrides() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-input'
  );
  assert.equal(
    resolveLimits({
      overrides: {
        get likes() {
          throw new Error('nope');
        },
      },
    }).reason,
    'invalid-overrides'
  );
  assert.equal(
    resolveLimits({ overrides: { likes: { get perRun() { throw new Error('nope'); } } } }).reason,
    'invalid-limits'
  );
  assert.equal(
    resolveLimits({
      overrides: new Proxy({}, {
        ownKeys() {
          throw new Error('nope');
        },
      }),
    }).reason,
    'invalid-overrides'
  );
});

test('checkAction allows an action inside every cap', () => {
  const result = checkAction({
    action: 'likes',
    used: { run: 3, day: 4 },
    now: 100000,
    lastAt: 90000,
  });

  assert.deepEqual(result, {
    ok: true,
    decision: 'allow',
    reason: 'ok',
    retryAt: null,
    remaining: { run: 47, day: 76 },
  });
});

test('checkAction denies a run cap', () => {
  const result = checkAction({ action: 'likes', used: { run: 50, day: 50 } });

  assert.deepEqual(result, {
    ok: false,
    decision: 'deny',
    reason: 'run-cap',
    retryAt: null,
    remaining: null,
  });
});

test('checkAction denies the likes hard ceiling before the day cap', () => {
  const result = checkAction({ action: 'likes', used: { run: 0, day: 80 } });

  assert.equal(result.reason, 'hard-ceiling');
});

test('checkAction denies a day cap', () => {
  const result = checkAction({ action: 'posts', used: { run: 48, day: 48 } });

  assert.equal(result.reason, 'day-cap');
});

test('checkAction treats a zero cap as a block and null as uncapped', () => {
  assert.equal(
    checkAction({ action: 'cleanup', used: { run: 0, day: 0 }, limits: { perRun: 0 } }).reason,
    'run-cap'
  );
  assert.equal(
    checkAction({ action: 'harvest', used: { run: 10000, day: 10000 } }).decision,
    'allow'
  );
});

test('checkAction enforces the minimum spacing with a retry time', () => {
  const result = checkAction({
    action: 'likes',
    used: { run: 1, day: 1 },
    lastAt: 10000,
    now: 11000,
  });

  assert.equal(result.reason, 'spacing');
  assert.equal(result.retryAt, 11800);
});

test('checkAction allows exactly at the spacing boundary', () => {
  const result = checkAction({
    action: 'likes',
    used: { run: 1, day: 1 },
    lastAt: 10000,
    now: 11800,
  });

  assert.equal(result.decision, 'allow');
});

test('checkAction enforces a cooldown and allows after it', () => {
  const blocked = checkAction({
    action: 'cleanup',
    cooldownUntil: 50000,
    now: 40000,
  });
  assert.equal(blocked.reason, 'cooldown');
  assert.equal(blocked.retryAt, 50000);

  assert.equal(
    checkAction({ action: 'cleanup', cooldownUntil: 50000, now: 50000 }).decision,
    'allow'
  );
});

test('checkAction needs a clock for a cooldown or spacing check', () => {
  assert.equal(checkAction({ action: 'cleanup', cooldownUntil: 50000 }).reason, 'invalid-now');
  assert.equal(
    checkAction({ action: 'likes', lastAt: 10000, used: { run: 1, day: 1 } }).reason,
    'invalid-now'
  );
});

test('checkAction uses the lower of perDay and hardCeiling for the day allowance', () => {
  const result = checkAction({
    action: 'posts',
    used: { run: 10, day: 20 },
    limits: { perDay: 30, hardCeiling: 25 },
  });

  assert.equal(result.remaining.day, 5);
});

test('checkAction accepts the full resolved map as well as one action', () => {
  const { limits } = resolveLimits({ overrides: { likes: { perRun: 2 } } });

  assert.equal(
    checkAction({ action: 'likes', used: { run: 2, day: 2 }, limits }).reason,
    'run-cap'
  );
  assert.equal(
    checkAction({ action: 'posts', used: { run: 0, day: 0 }, limits }).decision,
    'allow'
  );

  const partial = { likes: { perRun: 2 } };
  assert.equal(
    checkAction({ action: 'cleanup', used: { run: 0, day: 0 }, limits: partial }).reason,
    'invalid-limits'
  );
});

test('checkAction rejects malformed input without consuming anything', () => {
  const used = { run: 0, day: 0 };

  for (const action of ['follows', '', 1, null]) {
    assert.equal(checkAction({ action, used }).reason, 'invalid-action');
  }
  for (const usage of [{ run: -1 }, { day: 1.5 }, { run: '1' }, [], 'x']) {
    assert.equal(checkAction({ action: 'posts', used: usage }).reason, 'invalid-usage');
  }
  for (const limits of [{ perDay: -1 }, { perDay: '1' }, { minSpacingMs: 600001 }, [], 'x']) {
    assert.equal(checkAction({ action: 'posts', limits }).reason, 'invalid-limits');
  }
  for (const now of [-1, 1.5, '1', false]) {
    assert.equal(checkAction({ action: 'posts', used, now }).reason, 'invalid-now');
  }
  for (const lastAt of [-1, 1.5, '1']) {
    assert.equal(checkAction({ action: 'posts', used, lastAt }).reason, 'invalid-last-at');
  }
  for (const cooldownUntil of [-1, 1.5, '1']) {
    assert.equal(checkAction({ action: 'posts', used, cooldownUntil }).reason, 'invalid-cooldown');
  }
  assert.deepEqual(used, { run: 0, day: 0 });
});

test('checkAction fails closed on hostile input', () => {
  assert.equal(checkAction(null).reason, 'invalid-input');
  assert.equal(
    checkAction({
      get action() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-input'
  );
  assert.equal(
    checkAction({
      action: 'likes',
      used: {
        get run() {
          throw new Error('nope');
        },
      },
    }).reason,
    'invalid-usage'
  );
});

test('recordUse increments both counters without mutating the input', () => {
  const used = { run: 1, day: 2 };

  const result = recordUse({ used, count: 3 });

  assert.equal(result.ok, true);
  assert.deepEqual(result.used, { run: 4, day: 5 });
  assert.deepEqual(used, { run: 1, day: 2 });
  assert.deepEqual(emptyUsage(), { run: 0, day: 0 });
});

test('recordUse rejects a bad count or usage', () => {
  for (const count of [0, -1, 1.5, '1', null]) {
    assert.equal(recordUse({ count }).reason, 'invalid-count', String(count));
  }
  assert.equal(recordUse({ used: { run: -1 }, count: 1 }).reason, 'invalid-usage');
  assert.equal(recordUse({ used: [], count: 1 }).reason, 'invalid-usage');
  assert.equal(recordUse(null).reason, 'invalid-input');
});

test('recordUse refuses a total that is no longer a safe integer', () => {
  const result = recordUse({
    used: { run: Number.MAX_SAFE_INTEGER, day: 0 },
    count: 1,
  });

  assert.equal(result.reason, 'invalid-count');
});

test('the breaker stays closed below the threshold', () => {
  assert.deepEqual(breakerState({ failures: 2, threshold: 3 }), {
    ok: true,
    state: 'closed',
    retryAt: null,
    reason: 'ok',
  });
});

test('the breaker opens until the cooldown passes', () => {
  assert.deepEqual(
    breakerState({ failures: 3, threshold: 3, cooldownUntil: 2000, now: 1000 }),
    { ok: true, state: 'open', retryAt: 2000, reason: 'ok' }
  );
});

test('the breaker stays open with no cooldown until it is reset', () => {
  assert.deepEqual(breakerState({ failures: 5, threshold: 3, now: 1000 }), {
    ok: true,
    state: 'open',
    retryAt: null,
    reason: 'ok',
  });
});

test('the breaker is half-open once the cooldown is reached', () => {
  for (const now of [2000, 3000]) {
    assert.deepEqual(
      breakerState({ failures: 3, threshold: 3, cooldownUntil: 2000, now }),
      { ok: true, state: 'half-open', retryAt: null, reason: 'ok' }
    );
  }
});

test('the breaker needs a clock only once it is open', () => {
  assert.equal(breakerState({ failures: 0, threshold: 1 }).ok, true);
  assert.equal(breakerState({ failures: 1, threshold: 1 }).reason, 'invalid-now');
});

test('the breaker rejects malformed inputs', () => {
  const valid = { failures: 1, threshold: 1, now: 0 };

  for (const failures of [-1, 1.5, '1', null]) {
    assert.equal(breakerState({ ...valid, failures }).reason, 'invalid-failures');
  }
  for (const threshold of [0, -1, 1.5, '1', null]) {
    assert.equal(breakerState({ ...valid, threshold }).reason, 'invalid-threshold');
  }
  for (const cooldownUntil of [-1, 1.5, '1', false]) {
    assert.equal(breakerState({ ...valid, cooldownUntil }).reason, 'invalid-cooldown');
  }
  for (const now of [-1, 1.5, '1', null]) {
    assert.equal(breakerState({ ...valid, now }).reason, 'invalid-now');
  }
  assert.equal(breakerState(null).reason, 'invalid-input');
  assert.equal(
    breakerState({
      get failures() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-input'
  );
});

test('the exported vocabularies are frozen and complete', () => {
  assert.deepEqual([...ACTIONS], ['posts', 'likes', 'cleanup', 'harvest']);
  assert.deepEqual([...LIMIT_FIELDS], ['perDay', 'perRun', 'hardCeiling', 'minSpacingMs']);
  assert.deepEqual([...CAP_FIELDS], ['perDay', 'perRun', 'hardCeiling']);
  assert.deepEqual([...BREAKER_STATES], ['closed', 'open', 'half-open']);
  assert.equal(Object.isFrozen(ACTIONS), true);
  assert.equal(Object.isFrozen(LIMIT_FIELDS), true);
  assert.equal(Object.isFrozen(CAP_FIELDS), true);
  assert.equal(Object.isFrozen(BREAKER_STATES), true);
  assert.equal(Object.isFrozen(DEFAULTS), true);
  assert.equal(Object.isFrozen(DEFAULTS.likes), true);
});
