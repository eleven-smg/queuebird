'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createGMAdapter,
  migrateLegacyValue,
  DEFAULT_PREFIX,
} = require('../adapters/userscript/storage.js');
const { createStore } = require('../core/storage.js');

function fakeGM(initial) {
  const map = new Map(Object.entries(initial || {}));
  const calls = { get: [], set: [] };
  return {
    map,
    calls,
    getValue(key, fallback) {
      calls.get.push(key);
      return map.has(key) ? map.get(key) : fallback;
    },
    setValue(key, value) {
      calls.set.push([key, value]);
      map.set(key, value);
    },
  };
}

function build(initial, options) {
  const gm = fakeGM(initial);
  const adapter = createGMAdapter(
    Object.assign({ getValue: gm.getValue, setValue: gm.setValue }, options)
  );
  return { gm, adapter };
}

test('a missing key reads as undefined', () => {
  const { adapter } = build();

  assert.equal(adapter.get('queue'), undefined);
  assert.equal(adapter.get(''), undefined);
  assert.equal(adapter.get(null), undefined);
});

test('a JSON string is decoded, including a stored envelope', () => {
  const { adapter } = build({
    'qb:queue': JSON.stringify({ value: [1, 2], revision: 3 }),
  });

  assert.deepEqual(adapter.get('queue'), { value: [1, 2], revision: 3 });
});

test('a non-string value is returned as-is', () => {
  const { adapter } = build({ 'qb:plan': { value: { days: 2 }, revision: 1 } });

  assert.deepEqual(adapter.get('plan'), { value: { days: 2 }, revision: 1 });
});

test('an unreadable string is returned unchanged so it can be preserved', () => {
  const { adapter } = build({ 'qb:queue': '{not json' });

  assert.equal(adapter.get('queue'), '{not json');
});

test('set writes a JSON envelope under the prefix', () => {
  const { gm, adapter } = build();

  adapter.set('queue', { value: [1], revision: 1 });

  assert.deepEqual(gm.calls.set, [
    ['qb:queue', JSON.stringify({ value: [1], revision: 1 })],
  ]);
  assert.equal(gm.map.get('qb:queue'), '{"value":[1],"revision":1}');
});

test('the prefix is configurable and defaults to qb:', () => {
  const custom = build({}, { prefix: 'app/' });

  custom.adapter.set('queue', { value: [], revision: 1 });
  assert.equal(custom.gm.map.has('app/queue'), true);
  assert.equal(DEFAULT_PREFIX, 'qb:');
});

test('set rejects an invalid key instead of writing it', () => {
  const { gm, adapter } = build();

  assert.throws(() => adapter.set('', { value: 1, revision: 1 }), TypeError);
  assert.equal(gm.calls.set.length, 0);
});

test('set rejects an envelope whose value is undefined', () => {
  const { gm, adapter } = build();

  assert.throws(() => adapter.set('queue', { value: undefined, revision: 1 }), TypeError);
  assert.throws(() => adapter.set('queue', { revision: 1 }), TypeError);
  assert.equal(gm.calls.set.length, 0);
});

test('a stored null is a record, not a missing key', () => {
  const { adapter } = build({ 'qb:queue': null });
  const store = createStore(adapter);

  assert.equal(adapter.get('queue'), null);
  assert.equal(store.read('queue').reason, 'malformed');
  assert.equal(store.read('queue').value, null);
});

test('an unencodable envelope is reported and not written', () => {
  const { gm, adapter } = build();
  const circular = {};
  circular.self = circular;

  assert.throws(() => adapter.set('queue', { value: circular, revision: 1 }));
  assert.equal(gm.calls.set.length, 0);
});

test('migrateLegacyValue converts an array to revision 1', () => {
  const result = migrateLegacyValue([{ id: '1' }, { id: '2' }]);

  assert.equal(result.ok, true);
  assert.equal(result.migrated, true);
  assert.equal(result.reason, 'migrated');
  assert.deepEqual(result.envelope, { value: [{ id: '1' }, { id: '2' }], revision: 1 });
});

test('migrateLegacyValue accepts a JSON string of an array', () => {
  const result = migrateLegacyValue(JSON.stringify([{ id: '1' }]));

  assert.equal(result.ok, true);
  assert.deepEqual(result.envelope, { value: [{ id: '1' }], revision: 1 });
});

test('migrateLegacyValue adopts an existing envelope without bumping it', () => {
  const result = migrateLegacyValue({ value: [], revision: 7 });

  assert.equal(result.ok, true);
  assert.equal(result.migrated, false);
  assert.equal(result.reason, 'already-v2');
  assert.deepEqual(result.envelope, { value: [], revision: 7 });
});

test('migrateLegacyValue refuses missing, unreadable and unexpected values', () => {
  assert.deepEqual(migrateLegacyValue(undefined), {
    ok: false,
    envelope: null,
    migrated: false,
    reason: 'missing',
  });
  assert.equal(migrateLegacyValue('{not json').reason, 'unreadable');
  assert.equal(migrateLegacyValue(42).reason, 'unexpected-shape');
  assert.equal(migrateLegacyValue({ days: 2 }).reason, 'unexpected-shape');
});

test('migrate copies a legacy array to the v2 key and leaves the legacy key alone', () => {
  const legacy = JSON.stringify([{ id: '1' }]);
  const { gm, adapter } = build({ 'xbs_queue::alice': legacy });

  const result = adapter.migrate({
    key: 'xbs_queue::alice',
    legacyKey: 'xbs_queue::alice',
  });

  assert.equal(result.ok, true);
  assert.equal(result.migrated, true);
  assert.equal(gm.map.get('xbs_queue::alice'), legacy);
  assert.deepEqual(JSON.parse(gm.map.get('qb:xbs_queue::alice')), {
    value: [{ id: '1' }],
    revision: 1,
  });
});

test('migrate is idempotent: the second call writes nothing', () => {
  const { gm, adapter } = build({ 'xbs_queue': JSON.stringify([{ id: '1' }]) });

  const first = adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' });
  const writesAfterFirst = gm.calls.set.length;
  const second = adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' });

  assert.equal(first.migrated, true);
  assert.equal(second.ok, true);
  assert.equal(second.migrated, false);
  assert.equal(second.reason, 'existing');
  assert.equal(gm.calls.set.length, writesAfterFirst);
});

test('migrate does not overwrite a value the v2 key already holds', () => {
  const { gm, adapter } = build({
    'qb:queue': JSON.stringify({ value: [{ id: 'new' }], revision: 4 }),
    'xbs_queue': JSON.stringify([{ id: 'old' }]),
  });

  const result = adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' });

  assert.equal(result.migrated, false);
  assert.equal(gm.map.get('qb:queue'), '{"value":[{"id":"new"}],"revision":4}');
});

test('a stored null at the v2 key blocks migration instead of being replaced', () => {
  const { gm, adapter } = build({
    'qb:queue': null,
    'xbs_queue': JSON.stringify([{ id: 'old' }]),
  });

  const result = adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' });

  assert.equal(result.migrated, false);
  assert.equal(result.reason, 'existing');
  assert.equal(gm.map.get('qb:queue'), null);
});

test('migrate refuses a missing or unreadable legacy value without writing', () => {
  const missing = build();
  const unreadable = build({ 'xbs_queue': '{oops' });

  assert.equal(
    missing.adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' }).reason,
    'missing'
  );
  assert.equal(
    unreadable.adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' }).reason,
    'unreadable'
  );
  assert.equal(missing.gm.calls.set.length, 0);
  assert.equal(unreadable.gm.calls.set.length, 0);
});

test('migrate reports a storage failure and keeps the legacy value', () => {
  const gm = fakeGM({ 'xbs_queue': JSON.stringify([{ id: '1' }]) });
  const adapter = createGMAdapter({
    getValue: gm.getValue,
    setValue() {
      throw new Error('quota');
    },
  });

  const result = adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'storage-error');
  assert.equal(gm.map.get('xbs_queue'), JSON.stringify([{ id: '1' }]));
});

test('the core store reads and conditionally writes through the adapter', () => {
  const { adapter } = build({ 'xbs_queue': JSON.stringify([{ id: '1' }]) });
  const store = createStore(adapter);

  const migration = adapter.migrate({ key: 'queue', legacyKey: 'xbs_queue' });
  assert.equal(migration.migrated, true);

  const read = store.read('queue');
  assert.equal(read.ok, true);
  assert.equal(read.revision, 1);
  assert.deepEqual(read.value, [{ id: '1' }]);

  assert.equal(store.write('queue', [{ id: '1' }, { id: '2' }], { expectedRevision: 1 }).ok, true);
  assert.deepEqual(store.read('queue').value, [{ id: '1' }, { id: '2' }]);

  const stale = store.write('queue', [{ id: '9' }], { expectedRevision: 1 });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale-revision');
  assert.deepEqual(store.read('queue').value, [{ id: '1' }, { id: '2' }]);
});

test('a throwing GM read surfaces as adapter-error, not a crash in the store', () => {
  const adapter = createGMAdapter({
    getValue() {
      throw new Error('blocked');
    },
    setValue() {},
  });
  const store = createStore(adapter);

  const read = store.read('queue');
  assert.equal(read.ok, false);
  assert.equal(read.reason, 'adapter-error');
});

test('a malformed stored record is preserved by the core store', () => {
  const { adapter } = build({ 'qb:queue': '{not json' });
  const store = createStore(adapter);

  const read = store.read('queue');
  assert.equal(read.ok, false);
  assert.equal(read.reason, 'malformed');
  assert.equal(read.value, '{not json');
});
