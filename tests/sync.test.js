'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reconcile } = require('../core/sync.js');

const key = 'queue::alice';
const record = (value, revision) => ({ value, revision });
const event = (value, revision, name = key) => ({ key: name, value, revision });
const input = (current, snapshot = {}, events = []) => ({ current, snapshot, events });

test('newer events win while stale, delayed and duplicate events are ignored', () => {
  const result = reconcile(input({ [key]: record('A', 1) }, {}, [
    event('C', 3), event('B', 2), event('C', 3), event('A', 1),
  ]));
  assert.equal(result.ok, true);
  assert.deepEqual(result.records[key], record('C', 3));
  assert.equal(result.changed, true);
  assert.deepEqual(result.conflicts, []);
});

test('a later snapshot repairs a missed event and cannot be rolled back', () => {
  const result = reconcile(input({ [key]: record('A', 1) }, { [key]: record('C', 3) }, [event('B', 2)]));
  assert.deepEqual(result.records[key], record('C', 3));
  assert.equal(result.changed, true);
  assert.deepEqual(result.conflicts, []);
});

test('A to B to A is distinguished by revision, not value alone', () => {
  const result = reconcile(input({ [key]: record('A', 1) }, {}, [event('A', 3), event('B', 2)]));
  assert.deepEqual(result.records[key], record('A', 3));
  assert.equal(result.changed, true);
});

test('divergent values with equal revisions retain both as a conflict', () => {
  const current = record({ post: 'A' }, 2);
  const other = event({ post: 'B' }, 2);
  const result = reconcile(input({ [key]: current }, {}, [other]));
  assert.deepEqual(result.records[key], current);
  assert.equal(result.changed, false);
  assert.deepEqual(result.conflicts, [{ key, reason: 'revision-conflict', source: 'event', record: other, current }]);
});

test('equal nested records with different key order are duplicate events', () => {
  const current = record({ a: 1, b: [2, { x: 3, y: 4 }] }, 7);
  const result = reconcile(input({ [key]: current }, {}, [event({ b: [2, { y: 4, x: 3 }], a: 1 }, 7)]));
  assert.equal(result.changed, false);
  assert.deepEqual(result.conflicts, []);
});

test('malformed current and incoming records are preserved and reported', () => {
  const malformed = { value: 'original', revision: 'bad' };
  const incoming = record('new', 5);
  const invalidSnapshot = { value: 'unreadable' };
  const brokenEvent = { key, revision: 9 };
  const result = reconcile(input({ [key]: malformed }, { [key]: incoming, 'settings::alice': invalidSnapshot }, [brokenEvent]));
  assert.equal(result.records[key], malformed);
  assert.equal(result.records['settings::alice'], invalidSnapshot);
  assert.ok(result.conflicts.some((c) => c.reason === 'malformed-current' && c.record === incoming));
  assert.ok(result.conflicts.some((c) => c.reason === 'malformed-record' && c.record === invalidSnapshot));
  assert.ok(result.conflicts.some((c) => c.reason === 'malformed-event' && c.record === brokenEvent));
});

test('unknown keys and malformed events are preserved and reported', () => {
  const unknown = record('legacy', 1);
  const result = reconcile(input({ legacy: unknown }, {}, [{ key: 'legacy', revision: 'bad' }]));
  assert.equal(result.records.legacy, unknown);
  assert.ok(result.conflicts.some((c) => c.reason === 'unknown-key' && c.record === unknown));
  assert.ok(result.conflicts.some((c) => c.reason === 'malformed-event'));
});

test('a scoped key absent from current is added without a conflict', () => {
  const first = record('first', 1);
  const result = reconcile(input({}, { 'queue::alice': first }));
  assert.deepEqual(result.records['queue::alice'], first);
  assert.equal(result.changed, true);
  assert.deepEqual(result.conflicts, []);
});

test('different accounts remain separate and events never update another key', () => {
  const bob = 'queue::bob';
  const result = reconcile(input({ [key]: record(['alice'], 1), [bob]: record(['bob'], 10) }, {}, [
    event(['bob-new'], 11, bob), event(['alice-new'], 2, key),
  ]));
  assert.deepEqual(result.records[key], record(['alice-new'], 2));
  assert.deepEqual(result.records[bob], record(['bob-new'], 11));
  assert.deepEqual(result.conflicts, []);
});

test('reconciliation does not mutate any inputs', () => {
  const data = input({ [key]: record({ links: ['a'] }, 1) }, { [key]: record({ links: ['b'] }, 2) }, [event({ links: ['c'] }, 3)]);
  const before = structuredClone(data);
  const result = reconcile(data);
  assert.deepEqual(data, before);
  assert.notEqual(result.records, data.current);
  assert.deepEqual(result.records[key], record({ links: ['c'] }, 3));
});

test('invalid inputs and hostile getters fail without throwing', () => {
  const hostile = { get current() { throw new Error('no'); } };
  for (const bad of [null, {}, input([], {}, []), input({}, null, []), input({}, {}, {}), hostile]) {
    assert.doesNotThrow(() => {
      const result = reconcile(bad);
      assert.equal(result.ok, false);
      assert.equal(result.reason, 'invalid-input');
    });
  }
});

test('dangerous property names remain own data properties and do not pollute prototypes', () => {
  const current = JSON.parse('{"__proto__":{"value":"keep","revision":1}}');
  const result = reconcile(input(current));
  assert.equal(Object.hasOwn(result.records, '__proto__'), true);
  assert.equal(result.records.__proto__.value, 'keep');
  assert.equal({}.value, undefined);
  assert.equal(result.conflicts[0].reason, 'unknown-key');
});
