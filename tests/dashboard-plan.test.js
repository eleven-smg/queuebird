'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const model = require('../extension/dashboard/plan-model.js');

function shuffle(text, seed, authors) {
  return model.shuffleLines({ text, seed, authors });
}

const NOW = Date.UTC(2026, 10, 30, 9, 0, 30);

function settings(overrides) {
  return {
    timezone: 'UTC',
    dailyCap: 48,
    spacingMinutes: 150,
    windowStart: '18:30',
    windowEnd: '23:00',
    ...overrides,
  };
}

function build(overrides) {
  return model.buildPlanState({
    text: '1001\n1002\n1003',
    settings: settings(),
    now: NOW,
    reservations: [],
    ...overrides,
  });
}

test('parses one status id per line, with an optional availability', () => {
  const parsed = model.parseItemText('1001\n\n 1002 , unavailable \n1003,available');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.items, [
    { statusId: '1001', availability: undefined },
    { statusId: '1002', availability: 'unavailable' },
    { statusId: '1003', availability: 'available' },
  ]);
  assert.equal(parsed.line, null);
});

test('blank input is empty, not invalid', () => {
  const parsed = model.parseItemText(' \n\t\n');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, model.EMPTY);
});

test('a malformed line fails the whole parse and names its number', () => {
  const parsed = model.parseItemText('1001\n1002,unavailable,extra\n1003');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, model.INVALID_LINE);
  assert.equal(parsed.line, 2);
  assert.deepEqual(parsed.items, []);
});

test('a non-numeric status id is rejected with its line', () => {
  const parsed = model.parseItemText('1001\nnot-an-id');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, model.INVALID_ID);
  assert.equal(parsed.line, 2);
});

test('an unknown availability word is rejected, not guessed', () => {
  const parsed = model.parseItemText('1001,dead');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, model.INVALID_AVAILABILITY);
  assert.equal(parsed.line, 1);
});

test('slots start inside the window and respect spacing across days', () => {
  const state = build();
  assert.equal(state.ok, true);
  assert.equal(state.state, model.OK);
  assert.equal(state.slots.length, 3);
  assert.deepEqual(
    state.slots.map((slot) => `${slot.day} ${slot.time}`),
    ['Mon 30 Nov 18:30', 'Mon 30 Nov 21:00', 'Tue 01 Dec 18:30']
  );
  assert.equal(state.summary.slots, 3);
  assert.equal(state.summary.days, 2);
  assert.equal(state.first.statusId, '1001');
  assert.equal(state.last.statusId, '1003');
});

test('an unavailable item is skipped, not scheduled', () => {
  const state = build({ text: '1001\n1002,unavailable\n1003' });
  assert.equal(state.ok, true);
  assert.deepEqual(
    state.slots.map((slot) => slot.statusId),
    ['1001', '1003']
  );
  assert.deepEqual(state.skipped, [{ statusId: '1002', reason: 'unavailable' }]);
  assert.equal(state.summary.skipped, 1);
});

test('the daily cap pushes later items to the next local day', () => {
  const state = build({
    text: '1001\n1002\n1003',
    settings: settings({ dailyCap: 2 }),
  });
  assert.equal(state.slots.length, 3);
  assert.deepEqual(
    state.slots.map((slot) => slot.day),
    ['Mon 30 Nov', 'Mon 30 Nov', 'Tue 01 Dec']
  );
});

test('an invalid setting fails closed and names the field', () => {
  const zeroCap = build({ settings: settings({ dailyCap: 0 }) });
  assert.equal(zeroCap.ok, false);
  assert.equal(zeroCap.state, model.INVALID);
  assert.equal(zeroCap.reason, 'invalid-settings');
  assert.equal(zeroCap.field, 'dailyCap');
  assert.deepEqual(zeroCap.slots, []);

  const badZone = build({ settings: settings({ timezone: 'Not/AZone' }) });
  assert.equal(badZone.field, 'timezone');

  const badWindow = build({
    settings: settings({ windowStart: '23:00', windowEnd: '18:30' }),
  });
  assert.equal(badWindow.field, 'windowStart');
});

test('a missing or invalid now fails closed', () => {
  const missing = build({ now: undefined });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'invalid-now');
  assert.equal(missing.field, 'now');

  const stringNow = build({ now: '2026-11-30T09:00:00Z' });
  assert.equal(stringNow.reason, 'invalid-now');
});

test('a malformed line in a preview reports the line and no slots', () => {
  const state = build({ text: '1001\n1002,extra,more' });
  assert.equal(state.ok, false);
  assert.equal(state.reason, model.INVALID_LINE);
  assert.equal(state.line, 2);
  assert.equal(state.summary.slots, 0);
  assert.equal(state.first, null);
});

test('slot labels are rendered in the profile zone, not the host zone', () => {
  const state = build({
    text: '1001',
    settings: settings({ timezone: 'Africa/Lagos' }),
  });
  // 18:30 in Lagos is 17:30 UTC: the slot is resolved in the profile zone and
  // labelled there, while the same instant reads differently in UTC.
  assert.equal(state.slots[0].time, '18:30');
  assert.equal(model.formatSlot(state.slots[0].at, 'UTC').time, '17:30');
  assert.equal(state.timezone, 'Africa/Lagos');
});

test('formatSlot is stable for a known instant', () => {
  assert.deepEqual(model.formatSlot(Date.UTC(2026, 10, 30, 18, 30), 'UTC'), {
    day: 'Mon 30 Nov',
    time: '18:30',
  });
});

test('buildPlanState does not mutate its input', () => {
  const source = {
    text: '1001',
    settings: settings(),
    now: NOW,
    reservations: [],
  };
  const before = JSON.stringify(source);
  model.buildPlanState(source);
  assert.equal(JSON.stringify(source), before);
});

test('optional spread reorders slots deterministically by harvest groups', () => {
  const { spread } = require('../core/spread.js');
  const text = '1001\n1002\n1003\n1004\n1005\n1006';
  const expected = spread(
    text.split('\n').map((statusId) => ({ statusId })),
    { groupSize: 2, seed: 7 }
  );

  const state = build({ text, spread: { groupSize: 2, seed: 7 } });

  assert.equal(state.ok, true);
  assert.equal(state.spread.applied, true);
  assert.equal(state.spread.groupSize, 2);
  assert.equal(state.spread.seed, 7);
  assert.equal(typeof state.spread.adjacentSameGroup, 'number');
  assert.deepEqual(
    state.slots.map((slot) => slot.statusId),
    expected.items.map((item) => item.statusId)
  );
});

test('the same spread seed gives the same order and a different seed does not have to', () => {
  const text = '1001\n1002\n1003\n1004\n1005\n1006\n1007\n1008';
  const first = build({ text, spread: { groupSize: 3, seed: 11 } });
  const again = build({ text, spread: { groupSize: 3, seed: 11 } });
  assert.deepEqual(
    first.slots.map((slot) => slot.statusId),
    again.slots.map((slot) => slot.statusId)
  );
});

test('spread without a group size or seed is refused, not ignored', () => {
  const noGroup = build({ text: '1001\n1002', spread: { seed: 1 } });
  assert.equal(noGroup.ok, false);
  assert.equal(noGroup.reason, model.INVALID_SPREAD);
  assert.equal(noGroup.field, 'groupSize');

  const noSeed = build({ text: '1001\n1002', spread: { groupSize: 2 } });
  assert.equal(noSeed.ok, false);
  assert.equal(noSeed.reason, model.INVALID_SPREAD);
  assert.equal(noSeed.field, 'seed');
});

test('without a spread request the order is unchanged', () => {
  const state = build({ text: '1001\n1002\n1003' });
  assert.equal(state.spread, null);
  assert.deepEqual(
    state.slots.map((slot) => slot.statusId),
    ['1001', '1002', '1003']
  );
});

test('shuffleLines keeps every line and is reproducible from the seed', () => {
  const text = '1001\n1002\n1003\n1004\n1005,unavailable';
  const first = shuffle(text, 7);
  const second = shuffle(text, 7);
  assert.equal(first.ok, true);
  assert.equal(first.reason, model.OK);
  assert.deepEqual(first.lines, second.lines);
  assert.equal(first.lines.length, 5);
  assert.deepEqual(first.lines.slice().sort(), ['1001', '1002', '1003', '1004', '1005,unavailable'].sort());
  assert.equal(first.text, first.lines.join('\n'));
  assert.equal(first.seed, 7);
});

test('shuffleLines pulls same-creator neighbours apart using the Library authors', () => {
  const text = '101\n102\n103\n104\n105\n106';
  const authors = {
    '101': 'creatorA',
    '102': 'creatorA',
    '103': 'creatorA',
    '104': 'creatorB',
    '105': 'creatorC',
    '106': 'creatorD',
  };
  const result = shuffle(text, 42, authors);
  assert.equal(result.ok, true);
  assert.equal(result.adjacentSame, 0);
});

test('shuffleLines reports unavoidable same-creator neighbours', () => {
  const result = shuffle('201\n202\n203', 9, { '201': 'a', '202': 'a', '203': 'a' });
  assert.equal(result.ok, true);
  assert.equal(result.adjacentSame, 2);
});

test('shuffleLines refuses a bad list with the same reason as the plan parse', () => {
  const invalid = shuffle('1001\nnot-an-id\n1003', 1);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, model.INVALID_ID);
  assert.equal(invalid.line, 2);

  const malformed = shuffle('1001\n1002,used-up', 1);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.reason, model.INVALID_AVAILABILITY);
  assert.equal(malformed.line, 2);
});

test('shuffleLines refuses one id and an invalid seed', () => {
  const one = shuffle('1001', 1);
  assert.equal(one.ok, false);
  assert.equal(one.reason, model.TOO_FEW);

  const empty = shuffle('   \n  ', 1);
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, model.EMPTY);

  for (const seed of [undefined, null, -1, 1.5, 0x100000000, '7']) {
    const badSeed = shuffle('1001\n1002', seed);
    assert.equal(badSeed.ok, false);
    assert.equal(badSeed.reason, model.INVALID_SEED);
    assert.equal(badSeed.seed, null);
  }
});

test('shuffleLines rebuilds text the plan can parse and preview', () => {
  const text = '3001\n3002,unavailable\n3003\n3004\n3005';
  const result = shuffle(text, 3);
  assert.equal(result.ok, true);
  const state = build({ text: result.text });
  assert.equal(state.ok, true);
  assert.equal(state.summary.slots, 4);
  assert.equal(state.summary.skipped, 1);
});
