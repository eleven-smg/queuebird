'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sourceList = require('../core/source-list.js');

test('handles normalize from @, plain and URL forms', () => {
  assert.equal(sourceList.normalizeHandle('@Alice_'), 'alice_');
  assert.equal(sourceList.normalizeHandle('alice_'), 'alice_');
  assert.equal(sourceList.normalizeHandle('https://x.com/Alice_'), 'alice_');
  assert.equal(sourceList.normalizeHandle('https://twitter.com/alice/status/123'), 'alice');
  assert.equal(sourceList.normalizeHandle('  bob  '), 'bob');
});

test('bad handles and reserved routes are refused', () => {
  for (const bad of ['', '  ', 'with-dash', 'has space', '@', 'a'.repeat(16), '/home', 42, null]) {
    assert.equal(sourceList.normalizeHandle(bad), null, String(bad));
  }
  assert.equal(sourceList.normalizeHandle('home'), null);
  assert.equal(sourceList.normalizeHandle('i'), null);
  assert.equal(sourceList.normalizeHandle('settings'), null);
});

test('addHandle appends and dedupes', () => {
  let list = sourceList.emptyList('winniegoonx');
  let result = sourceList.addHandle(list, '@RightHolder');
  assert.equal(result.ok, true);
  list = result.list;
  result = sourceList.addHandle(list, 'rightholder');
  assert.equal(result.ok, false);
  assert.equal(result.reason, sourceList.DUPLICATE);
  result = sourceList.addHandle(list, 'employee1');
  assert.equal(result.ok, true);
  assert.deepEqual(sourceList.handles(result.list), ['rightholder', 'employee1']);
});

test('the input list is never mutated', () => {
  const list = { version: 1, handle: 'me', sources: [{ handle: 'a' }] };
  const snapshot = JSON.stringify(list);
  sourceList.addHandle(list, 'b');
  assert.equal(JSON.stringify(list), snapshot);
});

test('removeHandle removes only a present handle', () => {
  const list = { version: 1, handle: 'me', sources: [{ handle: 'a' }, { handle: 'b' }] };
  const out = sourceList.removeHandle(list, 'A');
  assert.equal(out.ok, true);
  assert.equal(out.removed, true);
  assert.deepEqual(sourceList.handles(out.list), ['b']);
  const again = sourceList.removeHandle(out.list, 'A');
  assert.equal(again.ok, true);
  assert.equal(again.removed, false);
  assert.equal(again.reason, 'not-found');
});

test('parseList is strict about shape and duplicates', () => {
  assert.equal(sourceList.parseList(null).ok, true);
  assert.equal(sourceList.parseList({ sources: [] }).ok, true);
  assert.equal(sourceList.parseList('nope').ok, false);
  assert.equal(sourceList.parseList({ sources: ['a', 'A'] }).reason, sourceList.DUPLICATE);
  assert.equal(sourceList.parseList({ sources: ['a', 'bad-handle'] }).reason, sourceList.INVALID_HANDLE);
  assert.equal(
    sourceList.parseList({ sources: new Array(101).fill(null).map((_, i) => 'u' + i) }).ok,
    false
  );
});

test('a full list refuses more entries', () => {
  let list = sourceList.emptyList('me');
  for (let i = 0; i < sourceList.MAX_SOURCES; i += 1) {
    list = sourceList.addHandle(list, 'user' + i).list;
  }
  const result = sourceList.addHandle(list, 'onemore');
  assert.equal(result.ok, false);
  assert.equal(result.reason, sourceList.LIST_FULL);
});
