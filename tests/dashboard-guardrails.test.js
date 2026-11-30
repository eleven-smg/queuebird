'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const model = require('../extension/dashboard/guardrails-model.js');

test('defaults produce one policy row per action and a closed breaker', () => {
  const state = model.buildGuardrailsState({});

  assert.equal(state.ok, true);
  assert.deepEqual(
    state.policy.map((row) => row.action),
    ['posts', 'likes', 'cleanup', 'harvest']
  );
  const posts = state.policy.find((row) => row.action === 'posts');
  assert.equal(posts.perDay, 48);
  assert.equal(posts.perRun, null);
  const likes = state.policy.find((row) => row.action === 'likes');
  assert.equal(likes.perRun, 50);
  assert.equal(likes.hardCeiling, 80);
  assert.equal(likes.minSpacingMs, 1800);
  assert.equal(state.breaker.state, 'closed');
  assert.equal(state.check, null);
});

test('a downward override is shown and a raise is refused', () => {
  const lowered = model.buildGuardrailsState({
    overrides: { posts: { perDay: 10 } },
  });
  assert.equal(lowered.ok, true);
  assert.equal(lowered.policy.find((row) => row.action === 'posts').perDay, 10);

  const raised = model.buildGuardrailsState({
    overrides: { posts: { perDay: 100 } },
  });
  assert.equal(raised.ok, false);
  assert.equal(raised.reason, 'cap-raise-refused');
  assert.equal(raised.field, 'posts.perDay');
});

test('a check allows one more action and reports what remains', () => {
  const state = model.buildGuardrailsState({
    action: 'posts',
    usage: { run: 0, day: 40 },
    now: 1000,
  });

  assert.equal(state.ok, true);
  assert.equal(state.check.decision, 'allow');
  assert.deepEqual(state.check.remaining, { run: null, day: 8 });
});

test('a check denies at the day cap and names the reason', () => {
  const state = model.buildGuardrailsState({
    action: 'posts',
    usage: { run: 0, day: 48 },
    now: 1000,
  });

  assert.equal(state.check.decision, 'deny');
  assert.equal(state.check.reason, 'day-cap');
  assert.equal(state.check.remaining, null);
});

test('a check denies inside the minimum spacing and allows after it', () => {
  const inside = model.buildGuardrailsState({
    action: 'likes',
    usage: { run: 0, day: 0 },
    lastAt: 10000,
    now: 10500,
  });
  assert.equal(inside.check.decision, 'deny');
  assert.equal(inside.check.reason, 'spacing');
  assert.equal(inside.check.retryAt, 11800);

  const after = model.buildGuardrailsState({
    action: 'likes',
    usage: { run: 0, day: 0 },
    lastAt: 10000,
    now: 12000,
  });
  assert.equal(after.check.decision, 'allow');
});

test('the breaker opens at the threshold and half-opens after the cooldown', () => {
  const open = model.buildGuardrailsState({
    failures: 3,
    threshold: 3,
    cooldownUntil: 5000,
    now: 4000,
  });
  assert.equal(open.ok, true);
  assert.equal(open.breaker.state, 'open');
  assert.equal(open.breaker.retryAt, 5000);

  const half = model.buildGuardrailsState({
    failures: 3,
    threshold: 3,
    cooldownUntil: 5000,
    now: 5000,
  });
  assert.equal(half.breaker.state, 'half-open');
});

test('bad input and bad usage are refused, not guessed', () => {
  assert.equal(model.buildGuardrailsState(null).reason, 'invalid-input');
  assert.equal(
    model.buildGuardrailsState({ overrides: { nope: { perDay: 1 } } }).ok,
    false
  );

  const badUsage = model.buildGuardrailsState({
    action: 'posts',
    usage: { run: -1, day: 0 },
    now: 1000,
  });
  assert.equal(badUsage.check.decision, 'deny');
  assert.equal(badUsage.check.reason, 'invalid-usage');

  const badBreaker = model.buildGuardrailsState({
    failures: 3,
    threshold: 3,
    now: 'soon',
  });
  assert.equal(badBreaker.ok, false);
  assert.equal(badBreaker.reason, 'invalid-now');
});

test('format helpers distinguish uncapped, zero and spacing', () => {
  assert.equal(model.formatLimit(null), 'uncapped');
  assert.equal(model.formatLimit(0), '0');
  assert.equal(model.formatLimit(50), '50');
  assert.equal(model.formatSpacing(0), 'none');
  assert.equal(model.formatSpacing(1800), '1.8 s');
  assert.equal(model.formatSpacing(2000), '2 s');
});
