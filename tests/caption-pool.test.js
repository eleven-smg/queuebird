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

test('a caption pinned to a clip name beats the media and general captions', () => {
  const result = captionPool.buildPlan({
    captions: [
      { text: 'general one' },
      { text: 'photo one', media: 'photo' },
      { text: 'clip-42 caption', mediaKey: 'clip-42' },
    ],
    items: [{ media: 'photo' }, { mediaKey: 'clip-42' }, { media: 'video' }],
    count: 3,
    seed: 7,
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan[0].text, 'photo one');
  assert.equal(result.plan[1].text, 'clip-42 caption');
  // No video captions are filed, so the "any" caption is the fallback.
  assert.equal(result.plan[2].text, 'general one');
});

test('a media caption is used for that media and the general pool for the rest', () => {
  const result = captionPool.buildPlan({
    captions: [
      { text: 'general' },
      { text: 'video line', media: 'video' },
    ],
    items: [{ media: 'video' }, { media: 'any' }, { media: 'photo' }],
    count: 3,
    seed: 11,
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan[0].text, 'video line');
  assert.equal(result.plan[1].text, 'general');
  // Photos have no filed captions, so the "any" caption is the fallback.
  assert.equal(result.plan[2].text, 'general');
});

test('a caption-only slot carries link false and text media', () => {
  const result = captionPool.buildPlan({
    captions: [{ text: 'a thought', media: 'text' }, { text: 'a link line' }],
    items: [{ captionOnly: true }, { media: 'video' }],
    count: 2,
    seed: 3,
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan[0].text, 'a thought');
  assert.equal(result.plan[0].link, false);
  assert.equal(result.plan[0].captionOnly, true);
  assert.equal(result.plan[0].media, 'text');
  assert.equal(result.plan[1].link, true);
  assert.equal(result.plan[1].captionOnly, false);
});

test('draws inside a group do not repeat until it is exhausted, then reshuffle', () => {
  const captions = [{ text: 'one' }, { text: 'two' }, { text: 'three' }];
  const items = Array.from({ length: 9 }, () => ({}));
  const first = captionPool.buildPlan({ captions, items, count: 9, seed: 21 });

  assert.equal(first.ok, true);
  // First pass: three distinct, second pass: three distinct again.
  for (let pass = 0; pass < 3; pass += 1) {
    const seen = new Set();
    for (let i = pass * 3; i < pass * 3 + 3; i += 1) {
      assert.equal(seen.has(first.plan[i].text), false, 'a caption repeated inside one pass');
      seen.add(first.plan[i].text);
    }
  }
  const again = captionPool.buildPlan({ captions, items, count: 9, seed: 21 });
  assert.deepEqual(first.plan, again.plan);
});

test('the same text under two media is two captions, the same text twice is refused', () => {
  const ok = captionPool.buildPlan({
    captions: [
      { text: 'same', media: 'photo' },
      { text: 'same', media: 'video' },
    ],
    items: [{ media: 'photo' }, { media: 'video' }],
    count: 2,
    seed: 4,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.plan[0].text, 'same');
  assert.equal(ok.plan[1].text, 'same');

  assert.equal(
    captionPool.buildPlan({
      captions: [{ text: 'same' }, { text: 'same' }],
      count: 1,
      seed: 1,
    }).reason,
    captionPool.INVALID_INPUT
  );
});

test('a malformed slot or pool is refused without throwing', () => {
  const base = { captions: ['a'], count: 2, seed: 1 };
  assert.equal(captionPool.buildPlan({ ...base, items: 'nope' }).reason, captionPool.INVALID_INPUT);
  assert.equal(
    captionPool.buildPlan({ ...base, items: [{ media: 'sticker' }] }).reason,
    captionPool.INVALID_INPUT
  );
  assert.equal(
    captionPool.buildPlan({ ...base, items: [{ mediaKey: 'x|y' }] }).reason,
    captionPool.INVALID_INPUT
  );
  assert.equal(
    captionPool.buildPlan({ ...base, captions: [{ text: 'a', media: 'sticker' }], count: 1, seed: 1 })
      .reason,
    captionPool.INVALID_INPUT
  );
  assert.equal(
    captionPool.buildPlan({ ...base, captions: [{ text: 'a', weight: 1.5 }], count: 1, seed: 1 })
      .reason,
    captionPool.INVALID_INPUT
  );
});

test('rotateOwnMedia hands out unused entries first and marks them used', () => {
  const entries = [
    { key: 'clip-a', url: 'https://x.com/i/status/1' },
    { key: 'clip-b' },
    { key: 'clip-c' },
  ];
  const first = captionPool.rotateOwnMedia({ entries, count: 2, seed: 5 });

  assert.equal(first.ok, true);
  assert.equal(first.picks.length, 2);
  assert.equal(first.reshuffled, false);
  const used = first.entries.filter((entry) => entry.used).map((entry) => entry.key).sort();
  assert.deepEqual(used, ['clip-a', 'clip-b'].sort());
  // The input list is never mutated.
  assert.equal(entries.filter((entry) => entry.used).length, 0);

  const second = captionPool.rotateOwnMedia({ entries: first.entries, count: 1, seed: 6 });
  assert.equal(second.picks.length, 1);
  assert.equal(second.entries.every((entry) => entry.used), true);

  // Everything used: the whole list reshuffles and starts again.
  const third = captionPool.rotateOwnMedia({ entries: second.entries, count: 2, seed: 7 });
  assert.equal(third.reshuffled, true);
  assert.equal(third.picks.length, 2);
  assert.equal(
    third.entries.filter((entry) => entry.used).length,
    2
  );
});

test('rotateOwnMedia refuses bad input and an empty list', () => {
  assert.equal(captionPool.rotateOwnMedia(null).reason, captionPool.EMPTY_OWN_MEDIA);
  assert.equal(
    captionPool.rotateOwnMedia({ entries: [], count: 1, seed: 1 }).reason,
    captionPool.EMPTY_OWN_MEDIA
  );
  assert.equal(
    captionPool.rotateOwnMedia({ entries: [{ key: 'a' }], count: 0, seed: 1 }).reason,
    captionPool.INVALID_COUNT
  );
  assert.equal(
    captionPool.rotateOwnMedia({ entries: [{ key: 'a' }], count: 1 }).reason,
    captionPool.INVALID_SEED
  );
  assert.equal(
    captionPool.rotateOwnMedia({ entries: [{ key: '' }], count: 1, seed: 1 }).reason,
    captionPool.INVALID_INPUT
  );
  assert.equal(
    captionPool.rotateOwnMedia({ entries: [{ key: 'a' }, { key: 'a' }], count: 1, seed: 1 }).reason,
    captionPool.INVALID_INPUT
  );
  assert.equal(
    captionPool.rotateOwnMedia({ entries: [{ key: 'a', url: 'ftp://x' }], count: 1, seed: 1 }).reason,
    captionPool.INVALID_INPUT
  );
  assert.equal(
    captionPool.rotateOwnMedia({ entries: [{ key: 'a', used: 'yes' }], count: 1, seed: 1 }).reason,
    captionPool.INVALID_INPUT
  );
});
