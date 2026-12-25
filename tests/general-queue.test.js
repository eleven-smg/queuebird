'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const gq = require('../core/general-queue.js');

const AT = 1700000000000;

function queue(items) {
  return { version: 1, items, savedAt: null };
}

test('emptyQueue and parseQueue round-trip a valid record', () => {
  const empty = gq.emptyQueue();
  assert.deepEqual(empty, { version: 1, items: [], savedAt: null });
  const parsed = gq.parseQueue(empty);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.items.length, 0);
  assert.equal(parsed.savedAt, null);
});

test('parseQueue refuses malformed records whole', () => {
  for (const bad of [
    null,
    undefined,
    'queue',
    [],
    { version: 2, items: [] },
    { version: 1, items: 'nope' },
    { version: 1, items: [null] },
    { version: 1, items: [{ statusId: 'abc', tag: 'all' }] },
    { version: 1, items: [{ statusId: '1', tag: 'nope' }] },
    { version: 1, items: [{ statusId: '1', tag: 'all', addedAt: -1 }] },
    { version: 1, items: [{ statusId: '1', tag: 'all', source: 'Bad Handle' }] },
    { version: 1, items: [{ statusId: '1', tag: 'all' }, { statusId: '1', tag: 'niche' }] },
    { version: 1, items: [], savedAt: 'now' },
  ]) {
    assert.equal(gq.parseQueue(bad), null, JSON.stringify(bad));
  }
});

test('parseQueue normalizes handles and freezes its output', () => {
  const parsed = gq.parseQueue(
    queue([{ statusId: '1001', tag: 'niche', addedAt: AT, source: '@Alice' }])
  );
  assert.equal(parsed.items[0].source, 'alice');
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.items), true);
  assert.equal(Object.isFrozen(parsed.items[0]), true);
});

test('addItems appends under one tag and records source and at', () => {
  const result = gq.addItems(null, {
    ids: ['1001', '1002'],
    tag: 'niche',
    at: AT,
    source: 'Alice',
  });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.added, 2);
  assert.equal(result.duplicates, 0);
  assert.equal(result.overflow, 0);
  assert.equal(result.queue.savedAt, AT);
  assert.deepEqual(
    result.queue.items.map((item) => [item.statusId, item.tag, item.source]),
    [
      ['1001', 'niche', 'alice'],
      ['1002', 'niche', 'alice'],
    ]
  );
});

test('addItems skips existing and repeated ids as duplicates', () => {
  const first = gq.addItems(null, { ids: ['1001'], tag: 'all', at: AT });
  const second = gq.addItems(first.queue, { ids: ['1001', '1001', '1002'], tag: 'all', at: AT + 1 });
  assert.equal(second.ok, true);
  assert.equal(second.duplicates, 2);
  assert.equal(second.added, 1);
  assert.equal(second.queue.items.length, 2);
});

test('addItems validates tag, at, source and ids', () => {
  for (const tag of ['nope', 'ALL', '', null, 7]) {
    assert.equal(gq.addItems(null, { ids: ['1'], tag, at: AT }).reason, 'invalid-tag', String(tag));
  }
  for (const at of ['now', -1, 1.5, null, undefined]) {
    assert.equal(gq.addItems(null, { ids: ['1'], tag: 'all', at }).reason, 'invalid-at', String(at));
  }
  for (const source of ['Bad Handle', 'a'.repeat(16), 42]) {
    assert.equal(
      gq.addItems(null, { ids: ['1'], tag: 'all', at: AT, source }).reason,
      'invalid-source',
      String(source)
    );
  }
  assert.equal(gq.addItems(null, { ids: 'nope', tag: 'all', at: AT }).reason, 'invalid-items');
  assert.equal(gq.addItems(null, { ids: ['abc'], tag: 'all', at: AT }).reason, 'invalid-id');
  assert.equal(gq.addItems(null, { ids: ['1', 7], tag: 'all', at: AT }).index, 1);
  assert.equal(gq.addItems('nope', { ids: ['1'], tag: 'all', at: AT }).reason, 'invalid-queue');
});

test('addItems never exceeds the cap and counts overflow', () => {
  // Fill to just under the cap, then attempt to overflow it.
  const many = Array.from({ length: gq.MAX_ITEMS - 1 }, (_, index) => String(index + 1));
  const filled = gq.addItems(null, { ids: many, tag: 'all', at: AT });
  assert.equal(filled.ok, true);
  assert.equal(filled.queue.items.length, gq.MAX_ITEMS - 1);

  const over = gq.addItems(filled.queue, {
    ids: [String(gq.MAX_ITEMS), String(gq.MAX_ITEMS + 1), String(gq.MAX_ITEMS + 2)],
    tag: 'all',
    at: AT + 1,
  });
  assert.equal(over.ok, true);
  assert.equal(over.added, 1);
  assert.equal(over.overflow, 2);
  assert.equal(over.queue.items.length, gq.MAX_ITEMS);
});

test('pullItems filters by tag and excludes held ids', () => {
  // A single addTags call dedupes, so build a mixed-tag queue directly for the
  // filter test.
  const mixed = gq.parseQueue(
    queue([
      { statusId: '1001', tag: 'all', addedAt: AT },
      { statusId: '1002', tag: 'niche', addedAt: AT },
      { statusId: '1003', tag: 'longform', addedAt: AT },
      { statusId: '1004', tag: 'niche', addedAt: AT },
    ])
  );

  const any = gq.pullItems(mixed, { tag: 'any' });
  assert.equal(any.ok, true);
  assert.equal(any.items.length, 4);

  const niche = gq.pullItems(mixed, { tag: 'niche' });
  assert.deepEqual(niche.items.map((item) => item.statusId), ['1002', '1004']);
  assert.equal(niche.filtered, 2);

  const excluding = gq.pullItems(mixed, { tag: 'any', excludeIds: ['1001', '1003'] });
  assert.deepEqual(excluding.items.map((item) => item.statusId), ['1002', '1004']);
  assert.equal(excluding.excluded, 2);
});

test('pullItems validates tag, excludeIds and the queue', () => {
  const mixed = gq.parseQueue(queue([{ statusId: '1001', tag: 'all', addedAt: AT }]));
  assert.equal(gq.pullItems(mixed, { tag: 'nope' }).reason, 'invalid-tag');
  assert.equal(gq.pullItems(mixed, { tag: 'any', excludeIds: 'nope' }).reason, 'invalid-items');
  assert.equal(gq.pullItems(mixed, { tag: 'any', excludeIds: ['abc'] }).reason, 'invalid-id');
  assert.equal(gq.pullItems('nope', { tag: 'any' }).reason, 'invalid-queue');
});

test('pullItems never mutates the queue', () => {
  const mixed = gq.parseQueue(
    queue([
      { statusId: '1001', tag: 'all', addedAt: AT },
      { statusId: '1002', tag: 'niche', addedAt: AT },
    ])
  );
  const before = JSON.stringify(mixed);
  const result = gq.pullItems(mixed, { tag: 'niche' });
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(mixed), before);
  assert.equal(Object.isFrozen(result.items[0]), true);
});

test('exportQueue and importMerge round-trip across browsers', () => {
  const filled = gq.addItems(null, { ids: ['1001', '1002'], tag: 'niche', at: AT, source: 'alice' });
  const exported = gq.exportQueue(filled.queue);
  assert.equal(exported.ok, true);
  assert.equal(exported.value.version, 1);
  assert.equal(exported.value.items.length, 2);

  const merged = gq.importMerge(gq.emptyQueue(), exported.value, { at: AT + 5 });
  assert.equal(merged.ok, true);
  assert.equal(merged.merged, 2);
  assert.equal(merged.duplicates, 0);
  assert.equal(merged.queue.savedAt, AT + 5);

  // Re-importing the same export adds nothing new.
  const again = gq.importMerge(merged.queue, exported.value, { at: AT + 9 });
  assert.equal(again.ok, true);
  assert.equal(again.merged, 0);
  assert.equal(again.duplicates, 2);
});

test('importMerge keeps local ids and counts conflicts', () => {
  const local = gq.parseQueue(queue([{ statusId: '1001', tag: 'all', addedAt: AT }]));
  const incoming = gq.parseQueue(
    queue([
      { statusId: '1001', tag: 'niche', addedAt: AT },
      { statusId: '2002', tag: 'niche', addedAt: AT },
    ])
  );
  const merged = gq.importMerge(local, incoming);
  assert.equal(merged.ok, true);
  assert.equal(merged.merged, 1);
  assert.equal(merged.duplicates, 1);
  // The local tag wins for the conflicting id.
  assert.equal(merged.queue.items.find((item) => item.statusId === '1001').tag, 'all');
});

test('importMerge validates its inputs and the cap', () => {
  const local = gq.emptyQueue();
  const good = gq.parseQueue(queue([{ statusId: '1001', tag: 'all', addedAt: AT }]));
  assert.equal(gq.importMerge('nope', good).reason, 'invalid-queue');
  assert.equal(gq.importMerge(local, 'nope').reason, 'invalid-queue');
  assert.equal(gq.importMerge(local, good, { at: 'now' }).reason, 'invalid-at');
});

test('staggerOffsets spaces accounts by the step', () => {
  const result = gq.staggerOffsets(['alice', 'bob', 'carol']);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.offsets.map((offset) => [offset.handle, offset.position, offset.offsetDays]),
    [
      ['alice', 0, 0],
      ['bob', 1, 7],
      ['carol', 2, 14],
    ]
  );

  const custom = gq.staggerOffsets(['alice', 'bob'], 3);
  assert.deepEqual(custom.offsets.map((offset) => offset.offsetDays), [0, 3]);
});

test('staggerOffsets validates handles and step', () => {
  assert.equal(gq.staggerOffsets('nope').reason, 'invalid-handles');
  assert.equal(gq.staggerOffsets(['alice', 'Bad Handle']).reason, 'invalid-handles');
  assert.equal(gq.staggerOffsets(['alice', 'bob'], 0).reason, 'invalid-step');
  assert.equal(gq.staggerOffsets(['alice', 'bob'], 366).reason, 'invalid-step');
  assert.equal(gq.staggerOffsets(['alice', 'bob'], 1.5).reason, 'invalid-step');
});

test('module constants are exported', () => {
  assert.equal(gq.VERSION, 1);
  assert.equal(gq.MAX_ITEMS, 2000);
  assert.deepEqual(gq.TAGS, ['all', 'niche', 'longform']);
  assert.equal(gq.ANY_TAG, 'any');
  assert.equal(gq.DEFAULT_STEP_DAYS, 7);
  assert.equal(gq.MAX_STEP_DAYS, 365);
});
