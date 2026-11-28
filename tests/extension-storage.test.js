'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createStorageAdapter, DEFAULT_PREFIX } = require('../extension/src/storage-adapter.js');
const { createStore } = require('../core/storage.js');

function fakeStorage(initial) {
  const data = new Map(Object.entries(initial || {}));
  const listeners = new Set();
  const calls = { get: [], set: [] };
  const control = {
    data,
    calls,
    failGet: false,
    failSet: false,
  };

  control.get = async (keys) => {
    calls.get.push(keys);
    if (control.failGet) throw new Error('get failed');
    if (keys === null || keys === undefined) {
      return Object.fromEntries(data);
    }
    const wanted = Array.isArray(keys) ? keys : [keys];
    const result = {};
    for (const key of wanted) {
      if (data.has(key)) result[key] = data.get(key);
    }
    return result;
  };

  control.set = async (items) => {
    calls.set.push(items);
    if (control.failSet) throw new Error('set failed');
    for (const [key, value] of Object.entries(items)) {
      data.set(key, value);
    }
  };

  control.onChanged = {
    addListener(listener) {
      listeners.add(listener);
    },
    removeListener(listener) {
      listeners.delete(listener);
    },
  };

  control.emit = (changes, areaName = 'local') => {
    for (const listener of Array.from(listeners)) listener(changes, areaName);
  };

  control.listenerCount = () => listeners.size;

  return control;
}

test('hydrate mirrors only prefixed keys and strips the prefix', async () => {
  const storage = fakeStorage({
    'qb:plan': { value: { days: 2 }, revision: 3 },
    'qb:queue': { value: [], revision: 1 },
    unrelated: { value: 'leave me alone', revision: 9 },
  });
  const adapter = createStorageAdapter({ storage });

  const result = await adapter.hydrate();

  assert.deepEqual(result, {
    ok: true,
    keys: ['plan', 'queue'],
    reason: 'ok',
  });
  assert.deepEqual(adapter.get('plan'), { value: { days: 2 }, revision: 3 });
  assert.equal(adapter.get('unrelated'), undefined);
  assert.equal(adapter.status().hydrated, true);
  assert.deepEqual(storage.calls.get, [null]);
});

test('hydrate reports a storage failure without throwing', async () => {
  const storage = fakeStorage({ 'qb:plan': { value: 1, revision: 1 } });
  storage.failGet = true;
  const errors = [];
  const adapter = createStorageAdapter({
    storage,
    onError: (error) => errors.push(error),
  });

  const result = await adapter.hydrate();

  assert.deepEqual(result, { ok: false, keys: [], reason: 'storage-error' });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].op, 'hydrate');
  assert.equal(adapter.status().hydrated, false);
});

test('hydrate rejects a non-record snapshot', async () => {
  const adapter = createStorageAdapter({ storage: { get: async () => [], set: async () => {} } });

  assert.deepEqual(await adapter.hydrate(), {
    ok: false,
    keys: [],
    reason: 'invalid-snapshot',
  });
});

test('set mirrors synchronously and persists the prefixed key', async () => {
  const storage = fakeStorage();
  const adapter = createStorageAdapter({ storage });

  adapter.set('queue', { value: ['a'], revision: 1 });

  assert.deepEqual(adapter.get('queue'), { value: ['a'], revision: 1 });
  assert.deepEqual(await adapter.flush(), { ok: true, failed: 0, total: 1 });
  assert.deepEqual(storage.data.get(`${DEFAULT_PREFIX}queue`), {
    value: ['a'],
    revision: 1,
  });
});

test('a rejected write rolls the mirror back and reports the error', async () => {
  const storage = fakeStorage();
  storage.failSet = true;
  const errors = [];
  const adapter = createStorageAdapter({
    storage,
    onError: (error) => errors.push(error),
  });

  adapter.set('queue', { value: ['a'], revision: 1 });

  assert.deepEqual(await adapter.flush(), { ok: false, failed: 1, total: 1 });
  assert.equal(adapter.get('queue'), undefined);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].op, 'set');
  assert.equal(errors[0].key, 'queue');
});

test('a rejected write does not delete a newer envelope', async () => {
  let calls = 0;
  const storage = {
    async get() {
      return {};
    },
    async set() {
      calls += 1;
      if (calls === 1) throw new Error('first write failed');
    },
  };
  const adapter = createStorageAdapter({ storage });

  adapter.set('queue', { value: ['a'], revision: 1 });
  adapter.set('queue', { value: ['b'], revision: 2 });

  assert.deepEqual(await adapter.flush(), { ok: false, failed: 1, total: 2 });
  assert.deepEqual(adapter.get('queue'), { value: ['b'], revision: 2 });
});

test('onChanged mirrors foreign writes and notifies subscribers once', async () => {
  const storage = fakeStorage();
  const adapter = createStorageAdapter({ storage });
  const seen = [];
  adapter.subscribe((change) => seen.push(change));
  assert.equal(adapter.startWatching(), true);

  storage.emit({ 'qb:plan': { newValue: { value: { days: 3 }, revision: 2 } } });

  assert.deepEqual(adapter.get('plan'), { value: { days: 3 }, revision: 2 });
  assert.deepEqual(seen, [{ key: 'plan', value: { days: 3 }, revision: 2, removed: false }]);
});

test('an echo of a local write is not delivered twice', async () => {
  const storage = fakeStorage();
  const adapter = createStorageAdapter({ storage });
  const seen = [];
  adapter.subscribe((change) => seen.push(change));
  adapter.startWatching();

  adapter.set('plan', { value: { days: 1 }, revision: 1 });
  storage.emit({ 'qb:plan': { newValue: { value: { days: 1 }, revision: 1 } } });

  assert.deepEqual(seen, []);
});

test('onChanged removals clear the mirror and are marked removed', async () => {
  const storage = fakeStorage({ 'qb:plan': { value: 1, revision: 1 } });
  const adapter = createStorageAdapter({ storage });
  await adapter.hydrate();
  const seen = [];
  adapter.subscribe((change) => seen.push(change));
  adapter.startWatching();

  storage.emit({ 'qb:plan': { oldValue: { value: 1, revision: 1 }, newValue: undefined } });

  assert.equal(adapter.get('plan'), undefined);
  assert.deepEqual(seen, [{ key: 'plan', value: null, revision: 0, removed: true }]);
});

test('changes from another area and unrelated keys are ignored', async () => {
  const storage = fakeStorage();
  const adapter = createStorageAdapter({ storage });
  const seen = [];
  adapter.subscribe((change) => seen.push(change));
  adapter.startWatching();

  storage.emit({ 'qb:plan': { newValue: { value: 1, revision: 1 } } }, 'sync');
  storage.emit({ unrelated: { newValue: 1 } });

  assert.deepEqual(seen, []);
  assert.equal(adapter.get('plan'), undefined);
});

test('unsubscribe stops delivery and a throwing listener cannot break peers', async () => {
  const storage = fakeStorage();
  const adapter = createStorageAdapter({ storage });
  const seen = [];
  const stop = adapter.subscribe(() => {
    throw new Error('listener exploded');
  });
  adapter.subscribe((change) => seen.push(change));
  adapter.startWatching();

  storage.emit({ 'qb:plan': { newValue: { value: 1, revision: 1 } } });
  stop();
  storage.emit({ 'qb:plan': { newValue: { value: 2, revision: 2 } } });

  assert.deepEqual(seen, [
    { key: 'plan', value: 1, revision: 1, removed: false },
    { key: 'plan', value: 2, revision: 2, removed: false },
  ]);
});

test('stopWatching detaches the chrome listener', () => {
  const storage = fakeStorage();
  const adapter = createStorageAdapter({ storage });

  assert.equal(adapter.startWatching(), true);
  assert.equal(storage.listenerCount(), 1);
  adapter.stopWatching();
  assert.equal(storage.listenerCount(), 0);
  assert.equal(adapter.status().watching, false);
});

test('the core store runs unchanged on top of the adapter', async () => {
  const storage = fakeStorage();
  const adapter = createStorageAdapter({ storage });
  await adapter.hydrate();
  const store = createStore(adapter);

  assert.deepEqual(store.write('plan', { days: 2 }), {
    ok: true,
    revision: 1,
    reason: 'ok',
  });
  assert.deepEqual(store.write('plan', { days: 3 }, { expectedRevision: 1 }), {
    ok: true,
    revision: 2,
    reason: 'ok',
  });
  assert.deepEqual(store.write('plan', { days: 4 }, { expectedRevision: 1 }), {
    ok: false,
    revision: 2,
    reason: 'stale-revision',
  });
  assert.deepEqual(store.read('plan'), {
    ok: true,
    value: { days: 3 },
    revision: 2,
    reason: 'ok',
  });
  assert.deepEqual(await adapter.flush(), { ok: true, failed: 0, total: 2 });
  assert.deepEqual(storage.data.get('qb:plan'), {
    value: { days: 3 },
    revision: 2,
  });
});

test('malformed persisted records are preserved for the core store to report', async () => {
  const storage = fakeStorage({ 'qb:legacy': 'not-an-envelope' });
  const adapter = createStorageAdapter({ storage });
  await adapter.hydrate();
  const store = createStore(adapter);

  assert.deepEqual(store.read('legacy'), {
    ok: false,
    value: 'not-an-envelope',
    revision: 0,
    reason: 'malformed',
  });
  assert.equal(storage.data.get('qb:legacy'), 'not-an-envelope');
});

test('invalid input never throws from the adapter factory', async () => {
  const adapter = createStorageAdapter();

  assert.deepEqual(await adapter.hydrate(), {
    ok: false,
    keys: [],
    reason: 'invalid-storage',
  });
  assert.equal(adapter.startWatching(), false);
  assert.equal(adapter.get('plan'), undefined);
  assert.throws(() => adapter.set('plan', { value: 1, revision: 1 }), /invalid-storage/);
});
