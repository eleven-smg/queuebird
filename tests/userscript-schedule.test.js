'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSlots } = require('../adapters/userscript/schedule.js');

const BURSTS = {
  postsPerSession: 2,
  sessions: 2,
  sessionHours: 6,
  gapSeconds: 30,
};

function items(count) {
  return Array.from({ length: count }, (_, index) => ({ id: String(index + 1) }));
}

function localParts(iso) {
  const date = new Date(iso);
  return {
    day: date.getDate(),
    hours: date.getHours(),
    minutes: date.getMinutes(),
    seconds: date.getSeconds(),
  };
}

test('preset bursts keep the shipped day/session/slot arithmetic', () => {
  const now = new Date(2026, 11, 1, 0, 0, 0);
  const queue = items(10);
  const built = buildSlots({
    items: queue,
    preset: BURSTS,
    active: '12x4',
    startTime: '00:00',
    gapMinutes: 0,
    daysAhead: 2,
    dailyCap: 10,
    now,
  });

  assert.equal(built.ok, true);
  assert.equal(built.cap, 8);
  assert.equal(built.perDay, 4);
  assert.equal(built.spacing, '12x4 bursts');
  assert.deepEqual(built.slots.map((slot) => slot.item), queue.slice(0, 8));
  assert.deepEqual(built.slots.map((slot) => [slot.day, slot.session, slot.slot]), [
    [0, 0, 0], [0, 0, 1], [0, 1, 0], [0, 1, 1],
    [1, 0, 0], [1, 0, 1], [1, 1, 0], [1, 1, 1],
  ]);

  const first = localParts(built.slots[0].scheduledAt);
  assert.deepEqual(first, { day: 1, hours: 0, minutes: 0, seconds: 0 });

  const second = localParts(built.slots[1].scheduledAt);
  assert.deepEqual(second, { day: 1, hours: 0, minutes: 0, seconds: 30 });

  const third = localParts(built.slots[2].scheduledAt);
  assert.deepEqual(third, { day: 1, hours: 6, minutes: 0, seconds: 0 });

  const fifth = localParts(built.slots[4].scheduledAt);
  assert.deepEqual(fifth, { day: 2, hours: 0, minutes: 0, seconds: 0 });
});

test('a steady drip spaces posts from the start time and ignores bursts', () => {
  const now = new Date(2026, 11, 1, 8, 0, 0);
  const built = buildSlots({
    items: items(3),
    preset: { postsPerSession: 2, sessions: 1, sessionHours: 5, gapSeconds: 25 },
    active: '10x5',
    startTime: '09:15',
    gapMinutes: 45,
    daysAhead: 1,
    dailyCap: 2,
    now,
  });

  assert.equal(built.ok, true);
  assert.equal(built.cap, 2);
  assert.equal(built.spacing, '45 min apart (drip)');
  assert.deepEqual(localParts(built.slots[0].scheduledAt), {
    day: 1, hours: 9, minutes: 15, seconds: 0,
  });
  assert.deepEqual(localParts(built.slots[1].scheduledAt), {
    day: 1, hours: 10, minutes: 0, seconds: 0,
  });
});

test('caps still apply and an empty or invalid plan reports empty', () => {
  const base = {
    items: items(6),
    preset: BURSTS,
    startTime: '00:00',
    gapMinutes: 0,
    daysAhead: 1,
    dailyCap: 1,
    now: new Date(2026, 11, 1, 0, 0, 0),
  };
  assert.equal(buildSlots(base).cap, 1);
  assert.equal(buildSlots({ ...base, daysAhead: 0 }).cap, 0);
  assert.equal(buildSlots({ ...base, items: [] }).ok, false);
  assert.equal(buildSlots({ ...base, preset: {} }).ok, false);
  assert.equal(buildSlots(null).ok, false);
  assert.equal(buildSlots({ ...base, now: new Date(0) }).ok, true);
});
