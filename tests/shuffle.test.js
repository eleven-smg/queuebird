'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { shuffle, authorFromUrl, defaultAuthorOf } = require('../core/shuffle.js');

function items(...authors) {
  return authors.map((author, index) => ({
    id: String(index),
    author,
    url: 'https://x.com/' + author + '/status/' + (100 + index),
  }));
}

function everyOccurrence(actual, expected) {
  assert.equal(actual.length, expected.length);
  const counts = new Map();
  for (const item of expected) counts.set(item, (counts.get(item) || 0) + 1);
  for (const item of actual) {
    assert.ok(counts.get(item) > 0, 'unexpected item or too many occurrences');
    counts.set(item, counts.get(item) - 1);
  }
  for (const count of counts.values()) assert.equal(count, 0);
}

test('a seed reproduces the same order exactly', () => {
  const input = items('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h');
  const first = shuffle(input, { seed: 7 });
  const second = shuffle(input, { seed: 7 });
  assert.deepEqual(first.items, second.items);
  assert.equal(first.ok, true);
});

test('different seeds usually differ and every record is kept', () => {
  const input = items('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h');
  const first = shuffle(input, { seed: 1 });
  const second = shuffle(input, { seed: 2 });
  everyOccurrence(first.items, input);
  everyOccurrence(second.items, input);
  assert.equal(first.items.length, input.length);
  assert.notDeepEqual(first.items, second.items);
});

test('the input array and its records are not mutated', () => {
  const input = items('a', 'b', 'c');
  const snapshot = input.slice();
  const before = JSON.stringify(input);
  shuffle(input, { seed: 3 });
  assert.deepEqual(input, snapshot);
  assert.equal(JSON.stringify(input), before);
});

test('records are not edited, only reordered', () => {
  const input = items('a', 'b', 'c');
  const result = shuffle(input, { seed: 5 });
  for (const item of result.items) {
    assert.equal(typeof item.id, 'string');
    assert.equal(item.url.indexOf('/status/'), item.url.indexOf('/status/'));
    assert.ok(input.includes(item));
  }
});

test('same-author neighbours are pulled apart when the list allows it', () => {
  const input = items('a', 'a', 'a', 'b', 'c');
  const result = shuffle(input, { seed: 42 });
  assert.equal(result.adjacentSame, 0);
});

test('an impossible list reports the unavoidable same-author neighbours', () => {
  const only = items('a', 'a', 'a');
  const result = shuffle(only, { seed: 9 });
  assert.equal(result.adjacentSame, 2);
});

test('unknown authors are never treated as the same author', () => {
  const input = [
    { id: '1' },
    { id: '2' },
    { id: '3' },
  ];
  const result = shuffle(input, { seed: 11 });
  assert.equal(result.adjacentSame, 0);
});

test('a custom authorOf decides what counts as the same author', () => {
  const input = [
    { id: '1', source: 'x' },
    { id: '2', source: 'x' },
    { id: '3', source: 'y' },
  ];
  const result = shuffle(input, { seed: 4, authorOf: (item) => item.source });
  assert.equal(result.adjacentSame, 0);
});

test('authorFromUrl reads x and twitter status links', () => {
  assert.equal(authorFromUrl('https://x.com/OpenAI/status/123'), 'openai');
  assert.equal(authorFromUrl('https://twitter.com/some_one/status/123/video/1'), 'some_one');
  assert.equal(authorFromUrl('https://x.com/i/status/123'), null);
  assert.equal(authorFromUrl('https://x.com/i/web/status/123'), null);
  assert.equal(authorFromUrl('https://example.com/openai/status/123'), null);
  assert.equal(authorFromUrl(null), null);
});

test('defaultAuthorOf prefers author, then handle, then the URL', () => {
  assert.equal(defaultAuthorOf({ author: 'One' }), 'one');
  assert.equal(defaultAuthorOf({ handle: '@Two' }), '@two');
  assert.equal(defaultAuthorOf({ url: 'https://x.com/three/status/1' }), 'three');
  assert.equal(defaultAuthorOf({}), null);
  assert.equal(defaultAuthorOf('https://x.com/four/status/1'), 'four');
  assert.equal(defaultAuthorOf(null), null);
});

test('invalid input is refused with a copy of the list', () => {
  assert.deepEqual(shuffle(null, { seed: 1 }), {
    ok: false,
    items: [],
    adjacentSame: null,
    reason: 'invalid-items',
  });
  const input = items('a');
  for (const seed of [undefined, null, -1, 1.5, 0x100000000, '1']) {
    const result = shuffle(input, { seed });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-seed');
    assert.deepEqual(result.items, input);
  }
});
