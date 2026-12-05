'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pickNew } = require('../core/harvest-window.js');

function items(...ids) {
  return ids.map((statusId) => ({ statusId, observation: { href: 'https://x.com/a/status/' + statusId } }));
}

test('picks new items in page order up to the target', () => {
  const result = pickNew({ items: items('1', '2', '3', '4'), target: 2 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.items.map((item) => item.statusId), ['1', '2']);
  assert.equal(result.reachedTarget, true);
  assert.equal(result.duplicates, 0);
});

test('skips ids already in the Library', () => {
  const result = pickNew({ items: items('1', '2', '3'), known: ['1', '2'], target: 5 });
  assert.deepEqual(result.items.map((item) => item.statusId), ['3']);
  assert.equal(result.duplicates, 2);
  assert.equal(result.reachedTarget, false);
});

test('skips ids already picked in this run', () => {
  const result = pickNew({ items: items('3', '4', '4', '5'), seen: ['3'], target: 5 });
  assert.deepEqual(result.items.map((item) => item.statusId), ['4', '5']);
  assert.equal(result.duplicates, 2);
});

test('a repeated id inside one pass is only picked once', () => {
  const result = pickNew({ items: items('7', '7', '7'), target: 10 });
  assert.deepEqual(result.items.map((item) => item.statusId), ['7']);
  assert.equal(result.duplicates, 2);
});

test('the input records are returned unchanged', () => {
  const source = items('9');
  const result = pickNew({ items: source, target: 1 });
  assert.equal(result.items[0], source[0]);
});

test('no new items returns an empty ok result', () => {
  const result = pickNew({ items: items('1', '2'), known: ['1', '2'], target: 5 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.items, []);
  assert.equal(result.reachedTarget, false);
});

test('invalid input is refused without throwing', () => {
  assert.equal(pickNew(null).reason, 'invalid-items');
  assert.equal(pickNew({ items: 'nope', target: 1 }).reason, 'invalid-items');
  assert.equal(pickNew({ items: [null], target: 1 }).reason, 'invalid-item');
  assert.equal(pickNew({ items: [{ statusId: ' ' }], target: 1 }).reason, 'invalid-id');
  assert.equal(pickNew({ items: items('1'), target: 0 }).reason, 'invalid-target');
  assert.equal(pickNew({ items: items('1'), known: 'nope', target: 1 }).reason, 'invalid-list');
  assert.equal(pickNew({ items: items('1'), seen: [''], target: 1 }).reason, 'invalid-list');
});

test('ids are trimmed for comparison', () => {
  const result = pickNew({ items: items(' 42 '), known: ['42'], target: 1 });
  assert.deepEqual(result.items, []);
  assert.equal(result.duplicates, 1);
});
