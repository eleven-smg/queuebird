'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const model = require('../extension/dashboard/general-queue-model.js');

const AT = 1700000000000;

test('storeKey is the shared browser-wide record', () => {
  assert.equal(model.storeKey(), 'general::shared');
  assert.equal(model.STORE_KEY, 'general::shared');
});

test('readState treats a missing record as empty and a bad record as corrupt', () => {
  const missing = model.readState(null);
  assert.equal(missing.ok, true);
  assert.equal(missing.reason, 'empty');
  assert.equal(missing.state.items.length, 0);

  const valid = model.addToQueue({ state: null, ids: ['1001'], tag: 'all', at: AT });
  const ok = model.readState(valid.queue);
  assert.equal(ok.ok, true);
  assert.equal(ok.reason, 'ok');
  assert.equal(ok.state.items.length, 1);

  for (const bad of [{ version: 2, items: [] }, { version: 1, items: 'x' }, 7, 'queue']) {
    const refused = model.readState(bad);
    assert.equal(refused.ok, false, JSON.stringify(bad));
    assert.equal(refused.reason, 'corrupt-queue');
    assert.equal(refused.state, null);
  }
});

test('buildQueueState reports stats by tag and refuses corrupt records', () => {
  const added = model.addToQueue({
    state: null,
    ids: ['1001', '1002', '1003'],
    tag: 'niche',
    at: AT,
  });
  // Add one more under a different tag by merging a second add.
  const second = model.addToQueue({ state: added.queue, ids: ['2002'], tag: 'longform', at: AT + 1 });
  const view = model.buildQueueState({ record: second.queue });
  assert.equal(view.ok, true);
  assert.equal(view.stats.total, 4);
  assert.deepEqual(view.stats.byTag, { all: 0, niche: 3, longform: 1 });
  assert.equal(view.items.length, 4);

  const corrupt = model.buildQueueState({ record: { version: 9, items: [] } });
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.reason, 'corrupt-queue');
  assert.equal(corrupt.stats.total, 0);
  assert.deepEqual(corrupt.items, []);
});

test('buildQueueState of a missing record is an empty ok state', () => {
  const view = model.buildQueueState({ record: null });
  assert.equal(view.ok, true);
  assert.equal(view.reason, 'empty');
  assert.equal(view.stats.total, 0);
});

test('addToQueue attributes the source handle and validates inputs', () => {
  const added = model.addToQueue({
    state: null,
    ids: ['1001'],
    tag: 'all',
    source: '@Alice',
    at: AT,
  });
  assert.equal(added.ok, true);
  assert.equal(added.queue.items[0].source, 'alice');

  assert.equal(model.addToQueue({ state: null, ids: ['1'], tag: 'nope', at: AT }).reason, 'invalid-tag');
  assert.equal(model.addToQueue({ state: null, ids: ['1'], tag: 'all', at: 'now' }).reason, 'invalid-at');
  assert.equal(model.addToQueue({ state: 'bad', ids: ['1'], tag: 'all', at: AT }).reason, 'invalid-queue');
});

test('pullForPlan returns ids and counts, never mutating the queue', () => {
  const added = model.addToQueue({ state: null, ids: ['1001', '1002', '1003'], tag: 'niche', at: AT });
  const before = JSON.stringify(added.queue);
  const pull = model.pullForPlan({ state: added.queue, tag: 'niche', excludeIds: ['1001'] });
  assert.equal(pull.ok, true);
  assert.deepEqual(pull.ids, ['1002', '1003']);
  assert.equal(pull.excluded, 1);
  assert.equal(pull.filtered, 0);
  assert.equal(JSON.stringify(added.queue), before);

  const any = model.pullForPlan({ state: added.queue, tag: 'any' });
  assert.equal(any.ids.length, 3);
  assert.equal(model.pullForPlan({ state: added.queue, tag: 'nope' }).reason, 'invalid-tag');
});

test('exportText and parseImport round-trip, with size and JSON guards', () => {
  const added = model.addToQueue({ state: null, ids: ['1001', '1002'], tag: 'all', at: AT });
  const exported = model.exportText(added.queue);
  assert.equal(exported.ok, true);
  assert.equal(typeof exported.text, 'string');

  const parsed = model.parseImport(exported.text);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.queue.items.length, 2);

  assert.equal(model.parseImport('').reason, 'invalid-text');
  assert.equal(model.parseImport('not json').reason, 'invalid-json');
  assert.equal(model.parseImport('{"version":9,"items":[]}').reason, 'corrupt-queue');
  assert.equal(model.parseImport('x'.repeat(model.MAX_IMPORT_TEXT + 1)).reason, 'invalid-text');
  assert.equal(model.exportText('bad').reason, 'invalid-queue');
});

test('mergeImport keeps local ids and counts duplicates', () => {
  const local = model.addToQueue({ state: null, ids: ['1001'], tag: 'all', at: AT });
  const incoming = model.addToQueue({ state: null, ids: ['1001', '2002'], tag: 'niche', at: AT });
  const merged = model.mergeImport({ state: local.queue, imported: incoming.queue, at: AT + 1 });
  assert.equal(merged.ok, true);
  assert.equal(merged.merged, 1);
  assert.equal(merged.duplicates, 1);
  assert.equal(merged.queue.savedAt, AT + 1);
});

test('stagger returns read-only offsets per account', () => {
  const result = model.stagger(['alice', 'bob', 'carol'], 7);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.offsets.map((offset) => [offset.handle, offset.offsetDays]),
    [
      ['alice', 0],
      ['bob', 7],
      ['carol', 14],
    ]
  );
  assert.equal(model.stagger(['alice', 'Bad Handle']).reason, 'invalid-handles');
});
