'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPlan } = require('../core/plan.js');

const MINUTE = 60_000;
// All dates in this suite are in Africa/Lagos, UTC+1 without DST.
function lagos(year, month, day, hour, minute, second = 0) {
  return Date.UTC(year, month - 1, day, hour - 1, minute, second);
}
function lagosDay(ms) {
  return new Date(ms + 60 * MINUTE).toISOString().slice(0, 10);
}
function items(count) {
  return Array.from({ length: count }, (_, i) => ({ statusId: `item-${i}` }));
}

test('a full reserved day pushes slots across the year boundary', () => {
  const reservations = [lagos(2026, 12, 31, 8, 0), lagos(2026, 12, 31, 9, 0)];
  const result = buildPlan({
    now: lagos(2026, 12, 31, 23, 50),
    items: items(3),
    settings: { timezone: 'Africa/Lagos', dailyCap: 2, spacingMinutes: 15 },
    reservations,
  });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.slots.map((slot) => lagosDay(slot.at)),
    ['2027-01-01', '2027-01-01', '2027-01-02']);
  assert.ok(result.slots.every((slot) => slot.at > lagos(2026, 12, 31, 23, 50)));
});

test('insufficient daily window capacity rolls forward without losing items', () => {
  const reservation = lagos(2028, 2, 28, 9, 0, 30);
  const input = {
    now: lagos(2028, 2, 28, 8, 59, 30),
    items: items(5),
    settings: {
      timezone: 'Africa/Lagos', dailyCap: 3, spacingMinutes: 1,
      windowStart: '09:00', windowEnd: '09:02',
    },
    reservations: [reservation],
  };
  const result = buildPlan(input);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.slots.map((slot) => slot.at), [
    lagos(2028, 2, 28, 9, 1),
    lagos(2028, 2, 29, 9, 0),
    lagos(2028, 2, 29, 9, 1),
    lagos(2028, 3, 1, 9, 0),
    lagos(2028, 3, 1, 9, 1),
  ]);
  assert.deepEqual(result.slots.map((slot) => slot.statusId), input.items.map((item) => item.statusId));
});

test('seeded multi-day plans obey independent cap, reservation and timing invariants', () => {
  let state = 0x9e3779b9;
  const next = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % n;
  };
  for (let trial = 0; trial < 80; trial += 1) {
    const dailyCap = 1 + next(5);
    const spacingMinutes = 1 + next(60);
    const count = 1 + next(12);
    const now = lagos(2026, 12, 30, next(24), next(60), next(60));
    const reservationMinutes = new Set();
    for (let i = 0; i < 8; i += 1) {
      reservationMinutes.add(lagos(2026, 12, 30 + next(5), 9, next(60)));
    }
    // Off-minute reservations still block the entire minute.
    const reservations = [...reservationMinutes].map((at) => at + 30_000);
    const input = {
      now,
      items: items(count),
      settings: {
        timezone: 'Africa/Lagos', dailyCap, spacingMinutes,
        windowStart: '09:00', windowEnd: '10:00',
      },
      reservations,
    };
    const original = structuredClone(input);
    const result = buildPlan(input);
    assert.deepEqual(input, original, `trial ${trial}: inputs changed`);
    assert.deepEqual(result.conflicts, [], `trial ${trial}: conflicts`);
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(result.slots.map((slot) => slot.statusId), input.items.map((item) => item.statusId));

    const reservedPerDay = new Map();
    for (const at of reservations) {
      const day = lagosDay(at);
      reservedPerDay.set(day, (reservedPerDay.get(day) || 0) + 1);
    }
    const plannedPerDay = new Map();
    const blockedMinutes = new Set(reservations.map((at) => Math.floor(at / MINUTE)));
    for (let i = 0; i < result.slots.length; i += 1) {
      const at = result.slots[i].at;
      assert.ok(at > now, `trial ${trial}: not future`);
      assert.equal(at % MINUTE, 0);
      assert.equal(blockedMinutes.has(Math.floor(at / MINUTE)), false);
      if (i > 0) assert.ok(at - result.slots[i - 1].at >= spacingMinutes * MINUTE);
      const local = new Date(at + 60 * MINUTE);
      assert.equal(local.getUTCHours(), 9, `trial ${trial}: outside window`);
      const day = lagosDay(at);
      plannedPerDay.set(day, (plannedPerDay.get(day) || 0) + 1);
    }
    for (const [day, planned] of plannedPerDay) {
      assert.ok(planned + (reservedPerDay.get(day) || 0) <= dailyCap,
        `trial ${trial}: daily cap exceeded on ${day}`);
    }
    assert.deepEqual(buildPlan(input), result, `trial ${trial}: not deterministic`);
  }
});
