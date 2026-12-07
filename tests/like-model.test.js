'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const likeModel = require('../extension/dashboard/like-model.js');

const TUESDAY = Date.UTC(2026, 11, 8, 12, 0, 0);
const WEDNESDAY = Date.UTC(2026, 11, 9, 12, 0, 0);

test('a fresh or missing record allows the full ceiling', () => {
  assert.equal(likeModel.remainingDay(null, 80, TUESDAY), 80);
  assert.equal(likeModel.remainingDay(undefined, 80, TUESDAY), 80);
});

test('a record from another day reads as a fresh day', () => {
  const record = { day: new Date(WEDNESDAY).toDateString(), used: 80 };
  assert.equal(likeModel.remainingDay(record, 80, TUESDAY), 80);
});

test('a same-day record counts against the ceiling', () => {
  const record = { day: new Date(TUESDAY).toDateString(), used: 30 };
  assert.equal(likeModel.remainingDay(record, 80, TUESDAY), 50);
  const full = { day: new Date(TUESDAY).toDateString(), used: 80 };
  assert.equal(likeModel.remainingDay(full, 80, TUESDAY), 0);
});

test('a null ceiling means uncapped, and a bad record fails closed', () => {
  const record = { day: new Date(TUESDAY).toDateString(), used: 79 };
  assert.equal(likeModel.remainingDay(record, null, TUESDAY), Infinity);
  assert.equal(likeModel.remainingDay({ used: -5 }, 80, TUESDAY), 0);
  assert.equal(likeModel.remainingDay('nope', 80, TUESDAY), 0);
});

test('nextUsage adds to today and resets after midnight', () => {
  const added = likeModel.nextUsage({
    record: { day: new Date(TUESDAY).toDateString(), used: 10 },
    handled: 3,
    now: TUESDAY,
  });
  assert.equal(added.ok, true);
  assert.deepEqual(added.value, { day: new Date(TUESDAY).toDateString(), used: 13 });

  const rolled = likeModel.nextUsage({
    record: { day: new Date(TUESDAY).toDateString(), used: 80 },
    handled: 2,
    now: WEDNESDAY,
  });
  assert.equal(rolled.ok, true);
  assert.deepEqual(rolled.value, { day: new Date(WEDNESDAY).toDateString(), used: 2 });
});

test('nextUsage refuses bad input without throwing', () => {
  assert.equal(likeModel.nextUsage(null).reason, likeModel.INVALID_INPUT);
  assert.equal(likeModel.nextUsage({ handled: -1, now: TUESDAY }).reason, likeModel.INVALID_HANDLED);
  assert.equal(likeModel.nextUsage({ handled: 1.5, now: TUESDAY }).reason, likeModel.INVALID_HANDLED);
  assert.equal(likeModel.nextUsage({ handled: 1, now: 'tuesday' }).reason, likeModel.INVALID_INPUT);
  assert.equal(likeModel.nextUsage({ record: 42, handled: 1, now: TUESDAY }).reason, likeModel.INVALID_INPUT);
});
