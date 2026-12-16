'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const captionPool = require('../core/caption-pool.js');

test('the owner example: 10 posts, caption 1 seven times, caption 2 once, rest shuffled', () => {
  const result = captionPool.buildPlan({
    captions: [
      { text: 'caption-1', weight: 7 },
      { text: 'caption-2', weight: 1 },
      { text: 'caption-3' },
      { text: 'caption-4' },
    ],
    count: 10,
    seed: 1,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 10);
  const counts = new Map();
  for (const entry of result.plan) {
    counts.set(entry.text, (counts.get(entry.text) || 0) + 1);
  }
  assert.equal(counts.get('caption-1'), 7);
  assert.equal(counts.get('caption-2'), 1);
  const rest = (counts.get('caption-3') || 0) + (counts.get('caption-4') || 0);
  assert.equal(rest, 2);
});

test('weights that undershoot fill the leftover slots from the pool', () => {
  const result = captionPool.buildPlan({
    captions: [
      { text: 'heavy', weight: 2 },
      { text: 'light' },
      { text: 'light2' },
    ],
    count: 6,
    seed: 5,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 6);
  const counts = new Map();
  for (const entry of result.plan) counts.set(entry.text, (counts.get(entry.text) || 0) + 1);
  assert.equal(counts.get('heavy'), 2);
  const leftovers = (counts.get('light') || 0) + (counts.get('light2') || 0);
  assert.equal(leftovers, 4);
});

test('weights that overshoot are scaled down to exactly count', () => {
  const result = captionPool.buildPlan({
    captions: [
      { text: 'a', weight: 8 },
      { text: 'b', weight: 4 },
    ],
    count: 3,
    seed: 2,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 3);
  const counts = new Map();
  for (const entry of result.plan) counts.set(entry.text, (counts.get(entry.text) || 0) + 1);
  const total = (counts.get('a') || 0) + (counts.get('b') || 0);
  assert.equal(total, 3);
  // 8:4 ratio scaled to 3 slots is 2:1.
  assert.equal(counts.get('a'), 2);
  assert.equal(counts.get('b'), 1);
});

test('a single caption fills every slot', () => {
  const result = captionPool.buildPlan({
    captions: [{ text: 'only', weight: 3 }],
    count: 5,
    seed: 3,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 5);
  for (const entry of result.plan) assert.equal(entry.text, 'only');
});

test('the same seed reproduces the same plan', () => {
  const captions = [
    { text: 'a', weight: 3 },
    { text: 'b' },
    { text: 'c' },
  ];
  const first = captionPool.buildPlan({ captions, count: 8, seed: 42 });
  const second = captionPool.buildPlan({ captions, count: 8, seed: 42 });
  assert.deepEqual(first.plan, second.plan);
});

test('plain strings work as an unweighted pool', () => {
  const result = captionPool.buildPlan({
    captions: ['one', 'two'],
    count: 4,
    seed: 9,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 4);
  for (const entry of result.plan) {
    assert.ok(entry.text === 'one' || entry.text === 'two');
  }
});

test('invalid input is refused without throwing', () => {
  assert.equal(captionPool.buildPlan(null).reason, captionPool.INVALID_INPUT);
  assert.equal(captionPool.buildPlan({ captions: [], count: 1, seed: 1 }).reason, captionPool.EMPTY_POOL);
  assert.equal(captionPool.buildPlan({ captions: ['a'], count: 0, seed: 1 }).reason, captionPool.INVALID_COUNT);
  assert.equal(captionPool.buildPlan({ captions: ['a'], count: 1 }).reason, captionPool.INVALID_SEED);
  assert.equal(
    captionPool.buildPlan({ captions: ['a', 'a'], count: 1, seed: 1 }).reason,
    captionPool.INVALID_INPUT,
    'duplicate captions are refused'
  );
  assert.equal(
    captionPool.buildPlan({ captions: [{ text: 'a', weight: -1 }], count: 1, seed: 1 }).reason,
    captionPool.INVALID_INPUT
  );
  assert.equal(
    captionPool.buildPlan({ captions: [{ text: '' }], count: 1, seed: 1 }).reason,
    captionPool.INVALID_INPUT
  );
});
