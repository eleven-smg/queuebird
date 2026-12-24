'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const rules = require('../core/cleanup-rules.js');

const NOW = Date.parse('2026-12-24T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function row(id, extra = {}) {
  return { id, at: null, hasVideo: false, hasPhoto: false, availability: 'unknown', ...extra };
}

function assertAccounting(result, total) {
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.candidates.length + result.skipped.length, total);
}

test('all keeps every item and echoes the evidence', () => {
  const items = [
    row('1', { at: NOW - 30 * DAY, hasVideo: true, availability: 'available' }),
    row('2', { hasPhoto: true }),
  ];
  const result = rules.applyRules(items, { rule: 'all' });
  assertAccounting(result, 2);
  assert.deepEqual(result.candidates.map((c) => c.id), ['1', '2']);
  assert.equal(result.candidates[0].rule, 'all');
  assert.equal(result.candidates[0].at, NOW - 30 * DAY);
  assert.equal(result.candidates[0].hasVideo, true);
  assert.equal(result.candidates[0].availability, 'available');
  assert.equal(result.skipped.length, 0);
});

test('firstN takes the first count in order and defaults to 25', () => {
  const many = Array.from({ length: 30 }, (_, index) => row(String(index + 1)));
  const byDefault = rules.applyRules(many, { rule: 'firstN' });
  assertAccounting(byDefault, 30);
  assert.equal(byDefault.candidates.length, 25);
  assert.deepEqual(byDefault.candidates.map((c) => c.id)[24], '25');
  assert.deepEqual(
    byDefault.skipped.map((s) => [s.id, s.reason]),
    ['26', '27', '28', '29', '30'].map((id) => [id, 'beyond-limit'])
  );

  const custom = rules.applyRules(many, { rule: 'firstN', count: 3 });
  assert.equal(custom.candidates.length, 3);
  assert.equal(custom.skipped.length, 27);
  assert.equal(custom.skipped[0].reason, 'beyond-limit');
});

test('firstN count bounds fail closed', () => {
  for (const count of [0, -1, 201, 1.5, '25', null]) {
    const result = rules.applyRules([row('1')], { rule: 'firstN', count });
    assert.equal(result.ok, false, String(count));
    assert.equal(result.reason, 'invalid-count', String(count));
  }
});

test('pastWeek keeps only posts older than the window and needs now', () => {
  const items = [
    row('old', { at: NOW - 8 * DAY }),
    row('edge', { at: NOW - 7 * DAY }),
    row('new', { at: NOW - 6 * DAY }),
    row('undated', { at: null }),
    row('future', { at: NOW + DAY }),
  ];
  const result = rules.applyRules(items, { rule: 'pastWeek', now: NOW });
  assertAccounting(result, 5);
  assert.deepEqual(result.candidates.map((c) => c.id), ['old']);
  assert.deepEqual(
    result.skipped.map((s) => [s.id, s.reason]),
    [
      ['edge', 'too-recent'],
      ['new', 'too-recent'],
      ['undated', 'no-date'],
      ['future', 'too-recent'],
    ]
  );

  // An unknown age is never "old enough" and a missing clock refuses the rule.
  assert.equal(rules.applyRules(items, { rule: 'pastWeek' }).reason, 'invalid-now');
  assert.equal(rules.applyRules(items, { rule: 'pastWeek', now: 'today' }).reason, 'invalid-now');
  assert.equal(rules.applyRules(items, { rule: 'pastWeek', now: NOW }).candidates.length, 1);
});

test('pastWeek windowDays is configurable and bounded', () => {
  const items = [row('a', { at: NOW - 3 * DAY }), row('b', { at: NOW - 10 * DAY })];
  const three = rules.applyRules(items, { rule: 'pastWeek', windowDays: 2, now: NOW });
  assert.deepEqual(three.candidates.map((c) => c.id), ['a', 'b']);
  const nine = rules.applyRules(items, { rule: 'pastWeek', windowDays: 9, now: NOW });
  assert.deepEqual(nine.candidates.map((c) => c.id), ['b']);

  for (const windowDays of [0, 366, 1.5, '7', null]) {
    assert.equal(
      rules.applyRules(items, { rule: 'pastWeek', windowDays, now: NOW }).reason,
      'invalid-window',
      String(windowDays)
    );
  }
});

test('linkDeadEmbed keeps only confirmed unavailable posts', () => {
  const items = [
    row('dead', { availability: 'unavailable' }),
    row('alive', { availability: 'available' }),
    row('unknown', { availability: 'unknown' }),
    { id: 'missing' },
  ];
  const result = rules.applyRules(items, { rule: 'linkDeadEmbed' });
  assertAccounting(result, 4);
  assert.deepEqual(result.candidates.map((c) => c.id), ['dead']);
  assert.deepEqual(
    result.skipped.map((s) => [s.id, s.reason]),
    [
      ['alive', 'not-confirmed-dead'],
      ['unknown', 'not-confirmed-dead'],
      ['missing', 'not-confirmed-dead'],
    ]
  );
});

test('liveMedia keeps rendered media that is not confirmed dead', () => {
  const items = [
    row('video', { hasVideo: true, availability: 'available' }),
    row('photo', { hasPhoto: true, availability: 'unknown' }),
    row('both', { hasVideo: true, hasPhoto: true }),
    row('dead', { hasPhoto: true, availability: 'unavailable' }),
    row('text', { availability: 'available' }),
  ];
  const result = rules.applyRules(items, { rule: 'liveMedia' });
  assertAccounting(result, 5);
  assert.deepEqual(result.candidates.map((c) => c.id), ['video', 'photo', 'both']);
  assert.deepEqual(
    result.skipped.map((s) => [s.id, s.reason]),
    [
      ['dead', 'confirmed-dead'],
      ['text', 'no-media'],
    ]
  );
});

test('malformed input fails the whole call', () => {
  assert.equal(rules.applyRules(null, { rule: 'all' }).reason, 'invalid-items');
  assert.equal(rules.applyRules('nope', { rule: 'all' }).reason, 'invalid-items');
  assert.equal(
    rules.applyRules(Array.from({ length: 501 }, (_, index) => row(String(index + 1))), {
      rule: 'all',
    }).reason,
    'invalid-items'
  );
  for (const options of [null, [], 'nope']) {
    assert.equal(rules.applyRules([row('1')], options).reason, 'invalid-input', String(options));
  }
  for (const options of [{}, { rule: 'nope' }, { rule: 7 }]) {
    assert.equal(rules.applyRules([row('1')], options).reason, 'invalid-rule', String(options));
  }

  assert.equal(rules.applyRules([null], { rule: 'all' }).reason, 'invalid-item');
  assert.equal(rules.applyRules([row('')], { rule: 'all' }).reason, 'invalid-id');
  assert.equal(rules.applyRules([row('1'), row('1')], { rule: 'all' }).reason, 'duplicate-id');
  assert.equal(
    rules.applyRules([row('1'), row('1')], { rule: 'all' }).index,
    1
  );
  assert.equal(rules.applyRules([row('1', { at: -1 })], { rule: 'all' }).reason, 'invalid-at');
  assert.equal(rules.applyRules([row('1', { at: 'x' })], { rule: 'all' }).reason, 'invalid-at');
  assert.equal(
    rules.applyRules([row('1', { availability: 'dead' })], { rule: 'all' }).reason,
    'invalid-availability'
  );
});

test('hostile getters and frozen input never break the accounting', () => {
  const hostile = {
    get id() {
      throw new Error('boom');
    },
  };
  assert.equal(rules.applyRules([hostile], { rule: 'all' }).reason, 'invalid-item');
  assert.equal(
    rules.applyRules([row('1')], {
      get rule() {
        throw new Error('boom');
      },
    }).reason,
    'invalid-input'
  );

  const items = Object.freeze([Object.freeze(row('1', { at: NOW - 10 * DAY }))]);
  const before = JSON.stringify(items);
  const result = rules.applyRules(items, { rule: 'pastWeek', now: NOW });
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(items), before);
  assert.equal(Object.isFrozen(result.candidates[0]), true);
});

test('module constants describe the five rules and skip reasons', () => {
  assert.deepEqual(rules.RULES, ['all', 'firstN', 'pastWeek', 'linkDeadEmbed', 'liveMedia']);
  assert.equal(rules.DEFAULT_COUNT, 25);
  assert.equal(rules.DEFAULT_WINDOW_DAYS, 7);
  assert.equal(rules.MAX_ITEMS, 500);
  assert.equal(rules.SKIP_REASONS.BEYOND_LIMIT, 'beyond-limit');
  assert.equal(rules.SKIP_REASONS.NO_DATE, 'no-date');
});
