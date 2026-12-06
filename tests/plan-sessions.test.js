'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildPlan } = require('../core/plan.js');
const planModel = require('../extension/dashboard/plan-model.js');

const LAGOS = 'Africa/Lagos';

// Africa/Lagos is UTC+1 all year, so local wall clock = UTC + 1h.
function local(year, month, day, hour, minute, second = 0) {
  return Date.UTC(year, month - 1, day, hour - 1, minute, second);
}

function items(count) {
  return Array.from({ length: count }, (_, index) => ({
    statusId: String(1000 + index),
  }));
}

const EVENING = { windowStart: '18:30', windowEnd: '23:00' };

test('session mode replaces the daily cap with perDay × postsPerSession', () => {
  // 12 posts × 4 sessions = 48 a day; 50 items must spill into day 2.
  const result = buildPlan({
    items: items(50),
    now: local(2026, 12, 7, 9, 0),
    settings: {
      timezone: LAGOS,
      spacingMinutes: 1,
      windowStart: EVENING.windowStart,
      windowEnd: EVENING.windowEnd,
      sessions: { perDay: 4, postsPerSession: 12 },
    },
    reservations: [],
  });

  assert.equal(result.reason, 'ok');
  assert.equal(result.sessions.capacity, 48);
  const day1 = result.slots.filter((slot) => slot.at < local(2026, 12, 8, 9, 0));
  const day2 = result.slots.filter((slot) => slot.at >= local(2026, 12, 8, 9, 0));
  assert.equal(day1.length, 48);
  assert.equal(day2.length, 2);
});

test('session mode refuses a dailyCap alongside it', () => {
  const result = buildPlan({
    items: items(2),
    now: local(2026, 12, 7, 9, 0),
    settings: {
      timezone: LAGOS,
      dailyCap: 48,
      spacingMinutes: 30,
      sessions: { perDay: 4, postsPerSession: 12 },
    },
    reservations: [],
  });
  assert.equal(result.reason, 'invalid-settings');
  assert.equal(result.conflicts[0].field, 'dailyCap');
});

test('session mode validates its numbers', () => {
  for (const sessions of [
    { perDay: 0, postsPerSession: 12 },
    { perDay: 4, postsPerSession: 0 },
    { perDay: 1.5, postsPerSession: 12 },
    'nope',
  ]) {
    const result = buildPlan({
      items: items(1),
      now: local(2026, 12, 7, 9, 0),
      settings: {
        timezone: LAGOS,
        spacingMinutes: 30,
        sessions,
      },
      reservations: [],
    });
    assert.equal(result.reason, 'invalid-settings', JSON.stringify(sessions));
  }
});

test('without sessions the daily cap mode is untouched', () => {
  const result = buildPlan({
    items: items(3),
    now: local(2026, 12, 7, 9, 0),
    settings: {
      timezone: LAGOS,
      dailyCap: 2,
      spacingMinutes: 30,
      windowStart: EVENING.windowStart,
      windowEnd: EVENING.windowEnd,
    },
    reservations: [],
  });
  assert.equal(result.reason, 'ok');
  assert.equal(result.sessions, null);
  const day1 = result.slots.filter((slot) => slot.at < local(2026, 12, 8, 9, 0));
  assert.equal(day1.length, 2, 'the daily cap still binds');
});

test('the plan model forwards session settings and reports them', () => {
  const state = planModel.buildPlanState({
    text: '1001\n1002\n1003',
    now: local(2026, 12, 7, 9, 0),
    settings: {
      timezone: LAGOS,
      dailyCap: null,
      spacingMinutes: 150,
      windowStart: EVENING.windowStart,
      windowEnd: EVENING.windowEnd,
      sessions: { perDay: 4, postsPerSession: 12 },
    },
    reservations: [],
  });
  assert.equal(state.ok, true);
  assert.equal(state.summary.slots, 3);
});

test('the plan model still refuses a settings conflict', () => {
  const state = planModel.buildPlanState({
    text: '1001\n1002',
    now: local(2026, 12, 7, 9, 0),
    settings: {
      timezone: LAGOS,
      dailyCap: 48,
      spacingMinutes: 150,
      sessions: { perDay: 4, postsPerSession: 12 },
    },
    reservations: [],
  });
  assert.equal(state.ok, false);
  assert.equal(state.field, 'dailyCap');
});
