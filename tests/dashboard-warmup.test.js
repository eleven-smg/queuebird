'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const warmup = require('../core/warmup.js');
const model = require('../extension/dashboard/warmup-model.js');

const START = '2026-11-29';

function recordFor(plan, performed, revision) {
  return {
    value: { plan, performed: performed || {} },
    revision: typeof revision === 'number' ? revision : 1,
  };
}

test('parsePlanText accepts one line per day', () => {
  const parsed = model.parsePlanText('5,3,1\n8,5,2\n12,8,3', START);

  assert.equal(parsed.ok, true, parsed.reason);
  assert.equal(parsed.plan.startDate, START);
  assert.deepEqual(
    parsed.plan.days.map((day) => [day.posts, day.replies, day.follows]),
    [
      [5, 3, 1],
      [8, 5, 2],
      [12, 8, 3],
    ]
  );
});

test('parsePlanText ignores blank lines and surrounding spaces', () => {
  const parsed = model.parsePlanText('\n  4, 2, 0  \n\n6,3,1\n', START);
  assert.equal(parsed.ok, true, parsed.reason);
  assert.equal(parsed.plan.days.length, 2);
});

test('parsePlanText fails the whole plan on a malformed line', () => {
  for (const text of ['5,3', '5,3,1,0', 'a,3,1', '-1,3,1', '5,3,1\nx', '', '   ']) {
    const parsed = model.parsePlanText(text, START);
    assert.equal(parsed.ok, false, JSON.stringify(text));
    assert.equal(parsed.plan, null);
    assert.equal(parsed.reason, 'invalid-text');
  }
});

test('parsePlanText rejects more than 365 days', () => {
  const text = Array.from({ length: 366 }, () => '1,1,1').join('\n');
  const parsed = model.parsePlanText(text, START);
  assert.equal(parsed.ok, false);
});

test('dayIndex maps a date to a 1-based plan day', () => {
  const plan = model.parsePlanText('1,1,1\n2,2,2\n3,3,3', START).plan;

  assert.equal(model.dayIndex(plan, '2026-11-29'), 1);
  assert.equal(model.dayIndex(plan, '2026-11-30'), 2);
  assert.equal(model.dayIndex(plan, '2026-12-01'), 3);
  assert.equal(model.dayIndex(plan, '2026-12-02'), 4);
  assert.equal(model.dayIndex(plan, '2026-11-28'), 0);
  assert.equal(model.dayIndex(null, START), null);
});

test('a missing record is empty, not an error', () => {
  const state = model.buildWarmupState({ today: START });

  assert.equal(state.ok, true);
  assert.equal(state.state, 'empty');
  assert.equal(state.plan, null);
  assert.equal(state.day, null);
  assert.equal(state.csv, null);
});

test('an invalid stored plan is corrupt and is not repaired', () => {
  for (const record of [
    { value: null, revision: 1 },
    { value: {}, revision: 1 },
    { value: { plan: { days: [] } }, revision: 1 },
    { value: { plan: { days: [{ posts: -1, replies: 0, follows: 0 }] } }, revision: 1 },
    'not a record',
  ]) {
    const state = model.buildWarmupState({ record, today: START });
    assert.equal(state.ok, false, JSON.stringify(record));
    assert.equal(state.state, 'corrupt');
    assert.equal(state.plan, null);
  }
});

test('a valid plan reports the current day, level and remaining allowance', () => {
  const plan = model.parsePlanText('10,5,2\n12,6,3', START).plan;
  const state = model.buildWarmupState({
    record: recordFor(plan, {}, 4),
    today: START,
    caps: { posts: 0, replies: 0, follows: 0 },
  });

  assert.equal(state.ok, true);
  assert.equal(state.state, 'ok');
  assert.equal(state.revision, 4);
  assert.equal(state.day, 1);
  assert.equal(state.status.level, 'ok');
  assert.deepEqual(state.status.actions.posts, {
    target: 10,
    used: 0,
    remaining: 10,
    over: false,
  });
  assert.equal(state.status.actions.replies.remaining, 5);
});

test('the profile cap lowers the effective target', () => {
  const plan = model.parsePlanText('10,5,2', START).plan;
  const state = model.buildWarmupState({
    record: recordFor(plan),
    today: START,
    caps: { posts: 4, replies: 0, follows: 0 },
  });

  assert.equal(state.status.actions.posts.target, 4);
  assert.equal(state.status.actions.replies.target, 5);
});

test('risk level changes as recorded activity approaches the target', () => {
  const plan = model.parsePlanText('10,10,10', START).plan;

  const ok = model.buildWarmupState({
    record: recordFor(plan, { posts: 1, replies: 1, follows: 1 }),
    today: START,
  });
  assert.equal(ok.status.level, 'ok');

  const watch = model.buildWarmupState({
    record: recordFor(plan, { posts: 6, replies: 1, follows: 1 }),
    today: START,
  });
  assert.equal(watch.status.level, 'watch');

  const high = model.buildWarmupState({
    record: recordFor(plan, { posts: 9, replies: 1, follows: 1 }),
    today: START,
  });
  assert.equal(high.status.level, 'high');

  const over = model.buildWarmupState({
    record: recordFor(plan, { posts: 11, replies: 1, follows: 1 }),
    today: START,
  });
  assert.equal(over.status.actions.posts.over, true);
});

test('a date outside the plan has no current-day status', () => {
  const plan = model.parsePlanText('5,3,1', START).plan;
  const state = model.buildWarmupState({
    record: recordFor(plan),
    today: '2026-12-31',
  });

  assert.equal(state.ok, true);
  assert.equal(state.day, null);
  assert.equal(state.status, null);
});

test('the CSV has a header and one row per day and action', () => {
  const plan = model.parsePlanText('5,3,1\n6,4,2', START).plan;
  const state = model.buildWarmupState({
    record: recordFor(plan),
    today: START,
    profile: { handle: 'alice' },
  });

  const lines = state.csv.trim().split('\n');
  assert.equal(lines[0], 'handle,day,date,action,target,used,remaining,level');
  assert.equal(lines.length, 1 + 2 * 3);
  assert.match(lines[1], /^alice,1,2026-11-29,posts,5,0,5,/);
});

test('toStorageValue round-trips through buildWarmupState', () => {
  const plan = model.parsePlanText('5,3,1', START).plan;
  const value = model.toStorageValue(plan, { posts: 2 });
  const state = model.buildWarmupState({
    record: { value, revision: 2 },
    today: START,
  });

  assert.deepEqual(value.plan, plan);
  assert.equal(value.performed.posts, 2);
  assert.equal(state.ok, true);
  assert.equal(state.status.actions.posts.used, 2);
  assert.equal(model.toStorageValue({ days: [] }, {}), null);
});

test('planText rebuilds the editor text', () => {
  const plan = model.parsePlanText('5,3,1\n8,5,2', START).plan;
  assert.equal(model.planText(plan), '5,3,1\n8,5,2');
  assert.equal(model.planText(null), '');
});

test('recordPerformed adds one action and keeps the plan', () => {
  const plan = model.parsePlanText('5,3,1', START).plan;
  const value = model.toStorageValue(plan, { posts: 1 });
  const result = model.recordPerformed(value, 'posts', 1, { posts: 5 });
  assert.equal(result.ok, true);
  assert.equal(result.overCap, false);
  assert.deepEqual(result.value.performed, { posts: 2, replies: 0, follows: 0 });
  assert.deepEqual(result.value.plan, plan);
});

test('recordPerformed reports overCap without hiding the record', () => {
  const plan = model.parsePlanText('2,0,0', START).plan;
  const value = model.toStorageValue(plan, { posts: 2 });
  const result = model.recordPerformed(value, 'posts', 1, { posts: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.overCap, true);
  assert.equal(result.value.performed.posts, 3);
});

test('recordPerformed refuses a missing plan or bad action', () => {
  const plan = model.parsePlanText('5,3,1', START).plan;
  assert.equal(model.recordPerformed(null, 'posts', 1).reason, 'no-plan');
  assert.equal(
    model.recordPerformed({ performed: {} }, 'posts', 1).reason,
    'no-plan'
  );
  const value = model.toStorageValue(plan, {});
  assert.equal(model.recordPerformed(value, 'nope', 1).ok, false);
  assert.equal(model.recordPerformed(value, 'posts', 0).ok, false);
});
