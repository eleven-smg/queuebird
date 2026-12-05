'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const trickle = require('../core/trickle.js');
const ratelimit = require('../core/ratelimit.js');

const NOW = 1767225600000;

function plan(input) {
  return trickle.planSteps(input, ratelimit);
}

test('uncapped spacing-free actions are all ready immediately', () => {
  const result = plan({ action: 'posts', count: 3, now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.ready, 3);
  assert.equal(result.held, 0);
  assert.deepEqual(
    result.steps.map((step) => step.state),
    ['ready', 'ready', 'ready']
  );
  for (const step of result.steps) {
    assert.equal(step.dueAt, NOW);
    assert.equal(step.waitMs, 0);
  }
  assert.equal(result.stopAt, NOW);
});

test('likes are spaced by their default minimum gap', () => {
  const result = plan({ action: 'likes', count: 3, now: NOW, limits: { perRun: null, perDay: null, hardCeiling: null, minSpacingMs: 1800 } });
  assert.equal(result.ready, 3);
  assert.deepEqual(
    result.steps.map((step) => step.dueAt - NOW),
    [0, 1800, 3600]
  );
  assert.equal(result.stopAt, NOW + 3600);
});

test('a per-run cap holds the tail for a later run', () => {
  const result = plan({
    action: 'likes',
    count: 5,
    now: NOW,
    limits: { perRun: 2, perDay: null, hardCeiling: null, minSpacingMs: 0 },
  });
  assert.equal(result.ready, 2);
  assert.equal(result.held, 3);
  assert.equal(result.steps[0].state, 'ready');
  assert.equal(result.steps[2].state, 'held');
  assert.equal(result.steps[2].reason, 'run-cap');
});

test('a day cap is respected through the used counter', () => {
  const result = plan({
    action: 'likes',
    count: 4,
    now: NOW,
    used: { run: 0, day: 78 },
    limits: { perRun: null, perDay: null, hardCeiling: 80, minSpacingMs: 0 },
  });
  assert.equal(result.ready, 2);
  assert.equal(result.held, 2);
  assert.equal(result.steps[2].reason, 'hard-ceiling');
});

test('spacing from the last action delays the first step, not the pace', () => {
  const result = plan({
    action: 'likes',
    count: 2,
    now: NOW,
    lastAt: NOW - 500,
    limits: { perRun: null, perDay: null, hardCeiling: null, minSpacingMs: 1800 },
  });
  assert.equal(result.ready, 2);
  assert.equal(result.steps[0].dueAt, NOW - 500 + 1800);
  assert.equal(result.steps[0].waitMs, 1300);
  assert.equal(result.steps[1].dueAt, NOW - 500 + 3600);
});

test('stop is explicit and holds every step', () => {
  const result = plan({ action: 'posts', count: 2, now: NOW, stop: true });
  assert.equal(result.ready, 0);
  assert.equal(result.held, 2);
  for (const step of result.steps) {
    assert.equal(step.reason, trickle.STOPPED);
    assert.equal(step.state, 'held');
  }
});

test('shouldStop only reacts to an explicit true', () => {
  assert.equal(trickle.shouldStop({ stopped: true }), true);
  assert.equal(trickle.shouldStop({ stopped: false }), false);
  assert.equal(trickle.shouldStop({}), false);
  assert.equal(trickle.shouldStop(null), false);
  assert.equal(trickle.shouldStop(undefined), false);
});

test('invalid input is refused without throwing', () => {
  assert.equal(trickle.planSteps(null, ratelimit).reason, trickle.INVALID_INPUT);
  assert.equal(trickle.planSteps({ action: 'posts', count: 1, now: NOW }).reason, trickle.INVALID_RATELIMIT);
  assert.equal(trickle.planSteps({ action: 'posts', count: 1, now: NOW }, {}).reason, trickle.INVALID_RATELIMIT);
  assert.equal(plan({ action: 'nonsense', count: 1, now: NOW }).reason, trickle.INVALID_ACTION);
  assert.equal(plan({ action: 'posts', count: 0, now: NOW }).reason, trickle.INVALID_COUNT);
  assert.equal(plan({ action: 'posts', count: 1.5, now: NOW }).reason, trickle.INVALID_COUNT);
  assert.equal(plan({ action: 'posts', count: 1 }).reason, trickle.INVALID_NOW);
  assert.equal(
    plan({ action: 'posts', count: 1, now: NOW, limits: 'nope' }).reason,
    trickle.INVALID_LIMITS
  );
});

test('a cooldown holds steps until it passes', () => {
  const result = plan({
    action: 'likes',
    count: 2,
    now: NOW,
    cooldownUntil: NOW + 60000,
    limits: { perRun: null, perDay: null, hardCeiling: null, minSpacingMs: 0 },
  });
  assert.equal(result.ready, 0);
  assert.equal(result.held, 2);
  assert.equal(result.steps[0].reason, 'cooldown');
  assert.equal(result.steps[0].dueAt, NOW + 60000);
  assert.equal(result.steps[1].dueAt, NOW + 60000);
});

test('the default likes pacing applies when limits are omitted', () => {
  const result = plan({ action: 'likes', count: 3, now: NOW });
  assert.equal(result.ready, 3);
  assert.equal(result.steps[1].dueAt - result.steps[0].dueAt, ratelimit.DEFAULTS.likes.minSpacingMs);
  assert.equal(result.steps[2].dueAt - result.steps[1].dueAt, ratelimit.DEFAULTS.likes.minSpacingMs);
});
