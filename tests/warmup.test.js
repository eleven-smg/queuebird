'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createWarmupPlan,
  dayStatus,
  breakerState,
  recordAction,
  warmupCsv,
  ACTION_FIELDS,
  LEVELS,
  BREAKER_STATES,
} = require('../core/warmup.js');

const PLAN = {
  startDate: '2026-11-29',
  days: [
    { posts: 1, replies: 3, follows: 2 },
    { posts: 2, replies: 5, follows: 3 },
  ],
};

test('createWarmupPlan numbers days by position and fills missing targets', () => {
  const result = createWarmupPlan({
    days: [{ posts: 2 }, { replies: 4, follows: 1 }],
  });

  assert.equal(result.ok, true);
  assert.equal(result.reason, 'ok');
  assert.equal(result.plan.startDate, null);
  assert.deepEqual(result.plan.days, [
    { day: 1, posts: 2, replies: 0, follows: 0 },
    { day: 2, posts: 0, replies: 4, follows: 1 },
  ]);
});

test('createWarmupPlan ignores a supplied day number', () => {
  const result = createWarmupPlan({ days: [{ day: 9, posts: 1 }] });

  assert.equal(result.plan.days[0].day, 1);
});

test('createWarmupPlan keeps a valid start date and rejects impossible dates', () => {
  assert.equal(createWarmupPlan({ ...PLAN, startDate: '2028-02-29' }).plan.startDate, '2028-02-29');
  assert.equal(createWarmupPlan({ ...PLAN, startDate: null }).plan.startDate, null);
  assert.equal(createWarmupPlan({ ...PLAN, startDate: undefined }).plan.startDate, null);

  for (const startDate of [
    '2026-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-1-1',
    '20261129',
    '2026-11-29T00:00:00Z',
    '',
    5,
  ]) {
    assert.equal(
      createWarmupPlan({ ...PLAN, startDate }).reason,
      'invalid-start-date',
      String(startDate)
    );
  }
});

test('createWarmupPlan bounds the plan length', () => {
  assert.equal(createWarmupPlan({ days: [] }).reason, 'invalid-days');
  assert.equal(createWarmupPlan({ days: 'days' }).reason, 'invalid-days');
  assert.equal(createWarmupPlan({ days: null }).reason, 'invalid-days');
  assert.equal(createWarmupPlan({ days: Array(366).fill({ posts: 1 }) }).reason, 'invalid-days');
  assert.equal(createWarmupPlan({ days: Array(365).fill({ posts: 1 }) }).ok, true);
});

test('createWarmupPlan rejects malformed day targets', () => {
  for (const day of [
    null,
    'posts',
    [],
    { posts: -1 },
    { posts: 1.5 },
    { replies: '2' },
    { follows: 10001 },
  ]) {
    assert.equal(createWarmupPlan({ days: [day] }).reason, 'invalid-days', JSON.stringify(day));
  }
});

test('createWarmupPlan drops unknown fields instead of copying them', () => {
  const result = createWarmupPlan({ days: [{ posts: 1, secret: 'nope' }], extra: true });

  assert.deepEqual(result.plan.days[0], { day: 1, posts: 1, replies: 0, follows: 0 });
  assert.equal('extra' in result.plan, false);
});

test('createWarmupPlan fails closed on hostile input', () => {
  assert.equal(createWarmupPlan(null).reason, 'invalid-input');
  assert.equal(createWarmupPlan('plan').reason, 'invalid-input');
  assert.equal(
    createWarmupPlan({
      get days() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-input'
  );
  assert.equal(
    createWarmupPlan({ days: [{ get posts() { throw new Error('nope'); } }] }).reason,
    'invalid-days'
  );

  const hostileArray = new Proxy([{ posts: 1 }], {
    get() {
      throw new Error('nope');
    },
  });
  assert.equal(createWarmupPlan({ days: hostileArray }).reason, 'invalid-days');
});

test('dayStatus reports the remaining allowance', () => {
  const result = dayStatus({
    plan: PLAN,
    day: 2,
    performed: { posts: 1, replies: 2 },
  });

  assert.equal(result.ok, true);
  assert.equal(result.day, 2);
  assert.deepEqual(result.actions, {
    posts: { target: 2, used: 1, remaining: 1, over: false },
    replies: { target: 5, used: 2, remaining: 3, over: false },
    follows: { target: 3, used: 0, remaining: 3, over: false },
  });
  assert.equal(result.level, 'ok');
});

test('dayStatus raises the level as the target is used', () => {
  const cases = [
    [0, 'ok'],
    [5, 'ok'],
    [6, 'watch'],
    [8, 'watch'],
    [9, 'high'],
    [10, 'high'],
    [11, 'over'],
  ];

  for (const [used, level] of cases) {
    const result = dayStatus({
      plan: { days: [{ posts: 10 }] },
      day: 1,
      performed: { posts: used },
    });
    assert.equal(result.level, level, `used ${used}`);
  }
});

test('dayStatus reports the worst level across the actions', () => {
  const result = dayStatus({
    plan: { days: [{ posts: 10, replies: 10, follows: 10 }] },
    day: 1,
    performed: { posts: 1, replies: 10, follows: 7 },
  });

  assert.equal(result.actions.posts.over, false);
  assert.equal(result.actions.replies.over, false);
  assert.equal(result.level, 'high');
});

test('dayStatus treats a zero target with usage as over, and zero usage as ok', () => {
  assert.equal(dayStatus({ plan: { days: [{}] }, day: 1 }).level, 'ok');
  assert.equal(
    dayStatus({ plan: { days: [{}] }, day: 1, performed: { follows: 1 } }).level,
    'over'
  );
});

test('dayStatus takes the lower of plan target and cap', () => {
  const result = dayStatus({
    plan: { days: [{ posts: 10, replies: 10 }] },
    day: 1,
    performed: { posts: 4 },
    caps: { posts: 5, replies: 0 },
  });

  assert.deepEqual(result.actions.posts, { target: 5, used: 4, remaining: 1, over: false });
  // A zero cap means "not configured", not "no replies allowed".
  assert.equal(result.actions.replies.target, 10);
  assert.equal(result.level, 'watch');
});

test('dayStatus refuses an unknown day and bad usage', () => {
  for (const day of [0, 3, 1.5, '1', null]) {
    assert.equal(dayStatus({ plan: PLAN, day }).reason, 'invalid-day', String(day));
  }
  for (const performed of [{ posts: -1 }, { replies: 1.5 }, { follows: '2' }, [], 'x']) {
    assert.equal(
      dayStatus({ plan: PLAN, day: 1, performed }).reason,
      'invalid-performed',
      JSON.stringify(performed)
    );
  }
  for (const caps of [{ posts: -1 }, { replies: 1.5 }, [], 'x']) {
    assert.equal(
      dayStatus({ plan: PLAN, day: 1, caps }).reason,
      'invalid-caps',
      JSON.stringify(caps)
    );
  }
});

test('dayStatus fails closed on hostile input', () => {
  assert.equal(dayStatus(null).reason, 'invalid-input');
  assert.equal(
    dayStatus({
      get plan() {
        throw new Error('nope');
      },
      day: 1,
    }).reason,
    'invalid-input'
  );
  assert.equal(
    dayStatus({
      plan: PLAN,
      day: 1,
      performed: {
        get posts() {
          throw new Error('nope');
        },
      },
    }).reason,
    'invalid-performed'
  );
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
});

test('recordAction adds to the usage without mutating the input', () => {
  const performed = { posts: 1, replies: 2 };

  const result = recordAction({ performed, action: 'posts', count: 2 });

  assert.equal(result.ok, true);
  assert.deepEqual(result.performed, { posts: 3, replies: 2, follows: 0 });
  assert.deepEqual(performed, { posts: 1, replies: 2 });
  assert.equal(result.overCap, false);
});

test('recordAction records an over-cap action and flags it', () => {
  const result = recordAction({
    performed: { follows: 2 },
    action: 'follows',
    count: 2,
    caps: { follows: 3 },
  });

  assert.equal(result.ok, true);
  assert.equal(result.performed.follows, 4);
  assert.equal(result.overCap, true);
});

test('recordAction does not flag a zero cap', () => {
  const result = recordAction({
    performed: {},
    action: 'replies',
    count: 5,
    caps: { replies: 0 },
  });

  assert.equal(result.overCap, false);
});

test('recordAction rejects an unknown action or bad count', () => {
  for (const action of ['likes', '', 1, null]) {
    assert.equal(
      recordAction({ action, count: 1 }).reason,
      'invalid-action',
      String(action)
    );
  }
  for (const count of [0, -1, 1.5, '1', null]) {
    assert.equal(
      recordAction({ action: 'posts', count }).reason,
      'invalid-count',
      String(count)
    );
  }
});

test('recordAction rejects malformed usage and caps', () => {
  assert.equal(
    recordAction({ performed: { posts: -1 }, action: 'posts', count: 1 }).reason,
    'invalid-performed'
  );
  assert.equal(
    recordAction({ action: 'posts', count: 1, caps: { posts: '5' } }).reason,
    'invalid-caps'
  );
  assert.equal(
    recordAction({ performed: { posts: 9999 }, action: 'posts', count: 2 }).reason,
    'invalid-count'
  );
});

test('recordAction fails closed on hostile input', () => {
  assert.equal(recordAction(null).reason, 'invalid-input');
  assert.equal(
    recordAction({
      get action() {
        throw new Error('nope');
      },
      count: 1,
    }).reason,
    'invalid-input'
  );
});

test('warmupCsv writes one row per day and action', () => {
  const result = warmupCsv({
    profile: { handle: 'alice' },
    plan: PLAN,
    performed: { posts: 1, replies: 1 },
  });

  assert.equal(result.ok, true);
  const lines = result.csv.trimEnd().split('\n');
  assert.equal(lines[0], 'handle,day,date,action,target,used,remaining,level');
  assert.equal(lines.length, 1 + PLAN.days.length * ACTION_FIELDS.length);
  assert.equal(lines[1], 'alice,1,2026-11-29,posts,1,1,0,high');
  assert.equal(lines[2], 'alice,1,2026-11-29,replies,3,1,2,ok');
  assert.equal(lines[4], 'alice,2,2026-11-30,posts,2,1,1,ok');
  assert.equal(result.csv.endsWith('\n'), true);
});

test('warmupCsv rolls the date across a month boundary', () => {
  const result = warmupCsv({
    plan: { startDate: '2026-12-31', days: [{ posts: 1 }, { posts: 1 }] },
  });

  const lines = result.csv.trimEnd().split('\n');
  assert.equal(lines[1], ',1,2026-12-31,posts,1,0,1,ok');
  assert.equal(lines[4], ',2,2027-01-01,posts,1,0,1,ok');
});

test('warmupCsv leaves the date empty without a start date', () => {
  const result = warmupCsv({ plan: { days: [{ posts: 1 }] } });

  assert.match(result.csv, /^,1,,posts,1,0,1,ok$/m);
});

test('warmupCsv quotes a handle that needs escaping', () => {
  const result = warmupCsv({
    profile: { handle: 'a,"b"' },
    plan: { days: [{ posts: 1 }] },
  });

  assert.equal(result.csv.split('\n')[1], '"a,""b""",1,,posts,1,0,1,ok');
});

test('warmupCsv refuses bad input instead of writing a partial file', () => {
  assert.equal(warmupCsv(null).reason, 'invalid-input');
  assert.equal(warmupCsv({ plan: { days: [] } }).reason, 'invalid-days');
  assert.equal(
    warmupCsv({ plan: { days: [{ posts: 1 }] }, performed: { posts: -1 } }).reason,
    'invalid-performed'
  );
  assert.equal(
    warmupCsv({ plan: { days: [{ posts: 1 }] }, caps: { posts: 1.5 } }).reason,
    'invalid-caps'
  );
  assert.equal(warmupCsv({ plan: { days: [{ posts: 1 }] }, profile: 'alice' }).reason, 'invalid-input');
});

test('the exported vocabularies are frozen and complete', () => {
  assert.deepEqual([...ACTION_FIELDS], ['posts', 'replies', 'follows']);
  assert.deepEqual([...LEVELS], ['ok', 'watch', 'high', 'over']);
  assert.deepEqual([...BREAKER_STATES], ['closed', 'open', 'half-open']);
  assert.equal(Object.isFrozen(ACTION_FIELDS), true);
  assert.equal(Object.isFrozen(LEVELS), true);
  assert.equal(Object.isFrozen(BREAKER_STATES), true);
});
