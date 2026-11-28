'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spread } = require('../core/spread.js');

function records(count) {
  return Array.from({ length: count }, (_, id) => ({ id, metadata: { preserved: true } }));
}

function sameOccurrences(actual, expected) {
  assert.equal(actual.length, expected.length);
  const counts = new Map();
  for (const item of expected) counts.set(item, (counts.get(item) || 0) + 1);
  for (const item of actual) {
    assert.ok(counts.get(item) > 0, 'unexpected item or too many occurrences');
    counts.set(item, counts.get(item) - 1);
  }
  for (const count of counts.values()) assert.equal(count, 0);
}

test('seeded results are reproducible and preserve records and input', () => {
  const input = records(31);
  const original = input.slice();
  const before = JSON.stringify(input);
  const first = spread(input, { groupSize: 5, seed: 42 });
  const second = spread(input, { groupSize: 5, seed: 42 });
  assert.equal(first.ok, true);
  assert.deepEqual(first, second);
  sameOccurrences(first.items, input);
  assert.deepEqual(input, original);
  assert.equal(JSON.stringify(input), before);
});

test('round boundaries do not repeat groups when multiple groups remain', () => {
  for (let seed = 0; seed < 100; seed += 1) {
    const result = spread(records(20), { groupSize: 5, seed });
    assert.equal(result.adjacentSameGroup, 0);
    for (let i = 1; i < result.items.length; i += 1) {
      assert.notEqual(Math.floor(result.items[i - 1].id / 5), Math.floor(result.items[i].id / 5));
    }
  }
});

test('uneven last group is preserved and reports actual repeated boundaries', () => {
  const input = records(11);
  for (let seed = 0; seed < 50; seed += 1) {
    const result = spread(input, { groupSize: 5, seed });
    sameOccurrences(result.items, input);
    let adjacent = 0;
    for (let i = 1; i < result.items.length; i += 1) {
      if (Math.floor(result.items[i - 1].id / 5) === Math.floor(result.items[i].id / 5)) adjacent += 1;
    }
    assert.equal(result.adjacentSameGroup, adjacent);
  }
});

test('empty, short and single-group queues are handled', () => {
  for (const count of [0, 1, 2, 5]) {
    const input = records(count);
    const result = spread(input, { groupSize: 5, seed: 0 });
    assert.equal(result.ok, true);
    sameOccurrences(result.items, input);
    assert.equal(result.adjacentSameGroup, Math.max(0, count - 1));
  }
});

test('duplicate identities and malformed records are retained as occurrences', () => {
  const item = { id: 'same', nested: { value: 1 } };
  const input = [item, null, item, undefined, 'text', null];
  sameOccurrences(spread(input, { groupSize: 2, seed: 7 }).items, input);
});

test('invalid options fail without changing the input', () => {
  const input = records(2);
  for (const options of [null, {}, { groupSize: 1, seed: 1 }, { groupSize: 2.5, seed: 1 },
    { groupSize: 2, seed: -1 }, { groupSize: 2, seed: 4294967296 }, { groupSize: 2, seed: 1.5 }]) {
    const result = spread(input, options);
    assert.equal(result.ok, false);
    assert.deepEqual(result.items, input);
    assert.notEqual(result.items, input);
  }
  assert.equal(spread(null, { groupSize: 2, seed: 1 }).reason, 'invalid-items');
});
