'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const model = require('../extension/dashboard/caption-model.js');

test('parsePoolText reads weights, media groups and clip names', () => {
  const parsed = model.parsePoolText(
    [
      'general line',
      'weighted line|7',
      'photo line|3|photo',
      'video line|video',
      'text only line|text',
      'pinned line|2|clip-42',
      'no-weight pin||clip-9',
      '',
      '   ',
    ].join('\n')
  );

  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.pool, [
    { text: 'general line', weight: null, media: 'any', mediaKey: null },
    { text: 'weighted line', weight: 7, media: 'any', mediaKey: null },
    { text: 'photo line', weight: 3, media: 'photo', mediaKey: null },
    { text: 'video line', weight: null, media: 'video', mediaKey: null },
    { text: 'text only line', weight: null, media: 'text', mediaKey: null },
    { text: 'pinned line', weight: 2, media: 'any', mediaKey: 'clip-42' },
    { text: 'no-weight pin', weight: null, media: 'any', mediaKey: 'clip-9' },
  ]);
});

test('parsePoolText refuses a bad line and names it', () => {
  assert.deepEqual(model.parsePoolText('ok|not-a-number'), {
    ok: false,
    line: 1,
    reason: model.BAD_WEIGHT,
  });
  assert.deepEqual(model.parsePoolText('first\n\n|7'), {
    ok: false,
    line: 3,
    reason: model.INVALID_INPUT,
  });
  assert.deepEqual(model.parsePoolText('same\nsame'), {
    ok: false,
    line: 2,
    reason: model.DUPLICATE_TEXT,
  });
  // The same text under two media is two captions, not a duplicate.
  assert.equal(model.parsePoolText('same|photo\nsame|video').ok, true);
});

test('formatPool writes the pool back out', () => {
  const pool = [
    { text: 'general', weight: null, media: 'any', mediaKey: null },
    { text: 'weighted', weight: 7, media: 'any', mediaKey: null },
    { text: 'photo', weight: 2, media: 'photo', mediaKey: null },
    { text: 'pinned', weight: null, media: 'any', mediaKey: 'clip-9' },
  ];
  assert.equal(
    model.formatPool(pool),
    ['general', 'weighted|7', 'photo|2|photo', 'pinned||clip-9'].join('\n')
  );
  assert.equal(model.formatPool(null), '');
  // The formatted text reads back as the same pool.
  const again = model.parsePoolText(model.formatPool(pool));
  assert.equal(again.ok, true);
  assert.deepEqual(again.pool, pool);
});

test('parseOwnMediaText reads names and optional links', () => {
  const parsed = model.parseOwnMediaText('clip-a|https://x.com/i/status/1\nclip-b\n\nclip-c');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.entries, [
    { key: 'clip-a', url: 'https://x.com/i/status/1', used: false },
    { key: 'clip-b', url: null, used: false },
    { key: 'clip-c', url: null, used: false },
  ]);

  assert.deepEqual(model.parseOwnMediaText('clip-a|ftp://x'), {
    ok: false,
    line: 1,
    reason: model.BAD_URL,
  });
  assert.deepEqual(model.parseOwnMediaText('clip-a\nclip-a'), {
    ok: false,
    line: 2,
    reason: model.DUPLICATE_KEY,
  });
});

test('formatOwnMedia writes the list back out', () => {
  assert.equal(
    model.formatOwnMedia([
      { key: 'clip-a', url: 'https://x.com/i/status/1', used: true },
      { key: 'clip-b', url: null, used: false },
    ]),
    'clip-a|https://x.com/i/status/1\nclip-b'
  );
});

test('readRecord accepts a missing, legacy and full record and refuses junk', () => {
  assert.deepEqual(model.readRecord(null), {
    ok: true,
    record: { version: 1, pool: [], ownMedia: [] },
    reason: 'empty',
  });

  // A record written before own media existed still reads.
  const legacy = model.readRecord({ version: 1, pool: [{ text: 'old', weight: null }] });
  assert.equal(legacy.ok, true);
  assert.deepEqual(legacy.record, {
    version: 1,
    pool: [{ text: 'old', weight: null, media: 'any', mediaKey: null }],
    ownMedia: [],
  });

  const full = model.readRecord({
    version: 1,
    pool: [{ text: 'new', weight: 2, media: 'photo', mediaKey: null }],
    ownMedia: [{ key: 'clip-a', url: 'https://x.com/i/status/1', used: true }],
  });
  assert.equal(full.ok, true);
  assert.equal(full.record.pool[0].media, 'photo');
  assert.equal(full.record.ownMedia[0].used, true);

  for (const bad of [
    'not a record',
    { version: 2, pool: [] },
    { version: 1 },
    { version: 1, pool: 'nope' },
    { version: 1, pool: [{ text: 'x', weight: -1 }] },
    { version: 1, pool: [], ownMedia: 'nope' },
    { version: 1, pool: [], ownMedia: [{ key: 'a' }, { key: 'a' }] },
    { version: 1, pool: [], ownMedia: [{ key: 'a', used: 'yes' }] },
  ]) {
    const read = model.readRecord(bad);
    assert.equal(read.ok, false);
    assert.equal(read.reason, model.CORRUPT);
  }
});

test('writeRecord round-trips through readRecord', () => {
  const record = model.writeRecord(
    [{ text: 'a', weight: 1, media: 'video', mediaKey: null }],
    [{ key: 'clip', url: '/i/status/2', used: false }]
  );
  assert.notEqual(record, null);
  const read = model.readRecord(record);
  assert.equal(read.ok, true);
  assert.deepEqual(read.record, record);
});

test('slotForItem, captionOnlySlots and ownMediaSlots build the plan requests', () => {
  assert.deepEqual(model.slotForItem({ media: 'photo' }), { media: 'photo' });
  assert.deepEqual(model.slotForItem({ media: 'video' }), { media: 'video' });
  assert.deepEqual(model.slotForItem({ media: null }), { media: 'any' });
  assert.deepEqual(model.slotForItem(null), { media: 'any' });

  assert.deepEqual(model.captionOnlySlots(3), [
    { captionOnly: true },
    { captionOnly: true },
    { captionOnly: true },
  ]);
  assert.deepEqual(model.captionOnlySlots(0), []);
  assert.deepEqual(model.captionOnlySlots('nope'), []);

  assert.deepEqual(model.ownMediaSlots([
    { key: 'clip-a', url: 'https://x.com/i/status/1' },
    { key: 'clip-b', url: null },
  ]), [
    { mediaKey: 'clip-a' },
    { media: 'any' },
  ]);
  assert.deepEqual(model.ownMediaSlots(null), []);
});
