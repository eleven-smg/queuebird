'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createPool } = require('../adapters/userscript/pool.js');
const { createGMAdapter } = require('../adapters/userscript/storage.js');
const { createStore } = require('../core/storage.js');
const { scopeKey } = require('../core/queue.js');

function fakeGM(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    map,
    getValue(key, fallback) {
      return map.has(key) ? map.get(key) : fallback;
    },
    setValue(key, value) {
      map.set(key, value);
    },
  };
}

function build(initial, options) {
  const gm = fakeGM(initial);
  const adapter = createGMAdapter({
    getValue: gm.getValue,
    setValue: gm.setValue,
    prefix: 'qb:',
  });
  const store = createStore(adapter);
  let account = (options && options.account) || '';
  const pool = createPool({
    store,
    adapter,
    scopeKey,
    account: () => account,
    legacyKeyFor: (base) => (account ? `${base}::${account}` : base),
  });
  return {
    gm,
    adapter,
    store,
    pool,
    setAccount(handle) {
      account = handle || '';
    },
  };
}

test('migrate copies a legacy queue and posted list into scoped v2 keys once', () => {
  const legacyQueue = [{ id: 'a', state: 'queued' }];
  const legacyPosted = ['111'];
  const { gm, pool } = build(
    {
      'xbs_queue::alice': JSON.stringify(legacyQueue),
      'xbs_posted_ids::alice': JSON.stringify(legacyPosted),
    },
    { account: 'alice' }
  );

  assert.equal(pool.key('queue'), 'queue::alice');
  assert.equal(pool.legacyKey('queue'), 'xbs_queue::alice');

  const first = pool.migrate();
  assert.deepEqual(first.migrated.sort(), ['posted', 'queue']);
  assert.deepEqual(pool.getQueue(), legacyQueue);
  assert.deepEqual(pool.getPosted(), legacyPosted);

  const envelope = JSON.parse(gm.map.get('qb:queue::alice'));
  assert.deepEqual(envelope, { value: legacyQueue, revision: 1 });

  // The legacy keys are read, never rewritten or deleted.
  assert.equal(gm.map.get('xbs_queue::alice'), JSON.stringify(legacyQueue));
  assert.equal(gm.map.get('xbs_posted_ids::alice'), JSON.stringify(legacyPosted));

  // A second run sees the v2 keys and does nothing.
  const second = pool.migrate();
  assert.deepEqual(second.migrated, []);
});

test('an unscoped install migrates into the default-scoped key', () => {
  const { gm, pool } = build({ xbs_queue: JSON.stringify([{ id: 'solo' }]) });

  assert.equal(pool.key('queue'), 'queue::default');
  assert.equal(pool.legacyKey('queue'), 'xbs_queue');

  assert.deepEqual(pool.migrate().migrated, ['queue']);
  assert.deepEqual(pool.getQueue(), [{ id: 'solo' }]);
  assert.ok(gm.map.has('qb:queue::default'));
  assert.equal(gm.map.get('xbs_queue'), JSON.stringify([{ id: 'solo' }]));
});

test('writes round-trip and bump the revision without touching legacy keys', () => {
  const { gm, pool } = build({}, { account: 'alice' });

  assert.deepEqual(pool.setQueue([{ id: 'a' }]), { ok: true, revision: 1, reason: 'ok' });
  assert.deepEqual(pool.getQueue(), [{ id: 'a' }]);

  assert.deepEqual(pool.setPosted(['42']), { ok: true, revision: 1, reason: 'ok' });
  assert.deepEqual(pool.getPosted(), ['42']);

  pool.setQueue([{ id: 'b' }]);
  const envelope = JSON.parse(gm.map.get('qb:queue::alice'));
  assert.equal(envelope.revision, 2);
  assert.equal(gm.map.get('xbs_queue::alice'), undefined);
});

test('two accounts never read each other through the pool', () => {
  const { pool, setAccount } = build({}, { account: 'alice' });
  pool.setQueue([{ id: 'alice-only' }]);

  setAccount('bob');
  assert.deepEqual(pool.getQueue(), []);
  pool.setQueue([{ id: 'bob-only' }]);

  setAccount('alice');
  assert.deepEqual(pool.getQueue(), [{ id: 'alice-only' }]);
});

test('a corrupt legacy value is skipped and preserved', () => {
  const { gm, pool } = build({ 'xbs_queue::alice': 'not-json' }, { account: 'alice' });

  const result = pool.migrate();
  assert.deepEqual(result.migrated, []);
  assert.ok(result.skipped.some((row) => row.base === 'queue' && row.reason === 'unreadable'));
  assert.equal(gm.map.get('xbs_queue::alice'), 'not-json');
  assert.equal(gm.map.has('qb:queue::alice'), false);
  assert.deepEqual(pool.getQueue(), []);
});

test('a malformed v2 record is preserved until an explicit write', () => {
  const { gm, pool } = build({ 'qb:queue::alice': JSON.stringify([{ id: 'raw' }]) }, { account: 'alice' });

  // Not an envelope: the pool exposes the bare array but does not rewrite it.
  assert.deepEqual(pool.getQueue(), [{ id: 'raw' }]);
  assert.equal(gm.map.get('qb:queue::alice'), JSON.stringify([{ id: 'raw' }]));

  assert.equal(pool.setQueue([{ id: 'fixed' }]).ok, true);
  const envelope = JSON.parse(gm.map.get('qb:queue::alice'));
  assert.deepEqual(envelope, { value: [{ id: 'fixed' }], revision: 1 });
});

test('a non-list v2 value reads empty and a non-list write stores an empty list', () => {
  const { gm, pool } = build({ 'qb:posted::alice': JSON.stringify({ value: { not: 'a list' }, revision: 1 }) }, { account: 'alice' });

  assert.deepEqual(pool.getPosted(), []);
  assert.equal(pool.setPosted('nope').ok, true);
  assert.deepEqual(JSON.parse(gm.map.get('qb:posted::alice')), { value: [], revision: 2 });
});

test('an unusable store degrades without throwing', () => {
  const pool = createPool({});

  assert.deepEqual(pool.getQueue(), []);
  assert.deepEqual(pool.setQueue([{ id: 'a' }]), { ok: false, revision: 0, reason: 'unusable' });
  assert.equal(pool.migrate().ok, false);
});
