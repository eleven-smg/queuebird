'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createStore } = require('../core/storage.js');
const { createRouter } = require('../extension/src/router.js');
const { TYPES } = require('../extension/src/messages.js');

function memoryAdapter(options) {
  const settings = options || {};
  const records = new Map();
  let hydrated = settings.hydrated !== false;

  return {
    records,
    get(key) {
      return records.get(key);
    },
    set(key, envelope) {
      records.set(key, envelope);
    },
    status() {
      return { hydrated };
    },
    snapshot() {
      return Object.fromEntries(records);
    },
    setHydrated(value) {
      hydrated = value;
    },
  };
}

function buildRouter(options) {
  const adapter = memoryAdapter(options);
  const store = createStore(adapter);
  const router = createRouter({ store, adapter, version: '9.9.9' });
  return { adapter, store, router };
}

test('ping answers before hydration and reports the version', () => {
  const { router } = buildRouter({ hydrated: false });

  assert.deepEqual(router.handle({ type: TYPES.PING }), {
    ok: true,
    type: 'queuebird:pong',
    version: '9.9.9',
    hydrated: false,
  });
});

test('open asks for the dashboard even before hydration', () => {
  const { router } = buildRouter({ hydrated: false });

  assert.deepEqual(router.handle({ type: TYPES.OPEN }), {
    ok: true,
    action: 'open-dashboard',
  });
});

test('list, read and write are refused until storage is hydrated', () => {
  const { router } = buildRouter({ hydrated: false });

  for (const message of [
    { type: TYPES.LIST },
    { type: TYPES.READ, key: 'plan' },
    { type: TYPES.WRITE, key: 'plan', value: 1 },
  ]) {
    assert.deepEqual(router.handle(message), {
      ok: false,
      reason: 'not-hydrated',
    });
  }
});

test('list returns the stored keys in sorted order', () => {
  const { router, store } = buildRouter();
  store.write('queue', []);
  store.write('plan', { days: 1 });

  assert.deepEqual(router.handle({ type: TYPES.LIST }), {
    ok: true,
    keys: ['plan', 'queue'],
  });
});

test('read reports the core store result, including missing keys', () => {
  const { router, store } = buildRouter();
  store.write('plan', { days: 2 });

  assert.deepEqual(router.handle({ type: TYPES.READ, key: 'plan' }), {
    ok: true,
    value: { days: 2 },
    revision: 1,
    reason: 'ok',
  });
  assert.deepEqual(router.handle({ type: TYPES.READ, key: 'nope' }), {
    ok: false,
    value: null,
    revision: 0,
    reason: 'missing',
  });
});

test('write creates and conditionally updates revisions', () => {
  const { router } = buildRouter();

  assert.deepEqual(router.handle({ type: TYPES.WRITE, key: 'plan', value: 1 }), {
    ok: true,
    revision: 1,
    reason: 'ok',
  });
  assert.deepEqual(
    router.handle({
      type: TYPES.WRITE,
      key: 'plan',
      value: 2,
      expectedRevision: 1,
    }),
    { ok: true, revision: 2, reason: 'ok' }
  );
  assert.deepEqual(
    router.handle({
      type: TYPES.WRITE,
      key: 'plan',
      value: 3,
      expectedRevision: 1,
    }),
    { ok: false, revision: 2, reason: 'stale-revision' }
  );
});

test('invalid and unknown messages get a reason, never a throw', () => {
  const { router } = buildRouter();

  assert.deepEqual(router.handle(null), { ok: false, reason: 'invalid-message' });
  assert.deepEqual(router.handle({ type: 'queuebird:nope' }), {
    ok: false,
    reason: 'unknown-message',
  });
  assert.deepEqual(router.handle({ type: TYPES.WRITE, key: 'plan' }), {
    ok: false,
    reason: 'invalid-value',
  });
});

test('publish is forwarded before hydration and never touches storage', () => {
  const { router } = buildRouter({ hydrated: false });
  const payload = {
    type: TYPES.PUBLISH,
    text: 'A queued post',
    link: 'https://x.com/example/status/1001',
    at: 1796145480000,
    handle: 'alice',
    timezone: 'UTC',
    dryRun: false,
    confirm: 'publish @alice',
  };

  assert.deepEqual(router.handle(payload), {
    ok: true,
    action: 'publish',
    request: {
      ok: true,
      type: TYPES.PUBLISH,
      text: 'A queued post',
      link: 'https://x.com/example/status/1001',
      at: 1796145480000,
      handle: 'alice',
      timezone: 'UTC',
      dryRun: false,
      confirm: 'publish @alice',
    },
  });
});

test('a router without a usable store fails closed', () => {
  const router = createRouter({});

  assert.deepEqual(router.handle({ type: TYPES.PING }), {
    ok: false,
    reason: 'invalid-router',
  });
  assert.deepEqual(router.status(), { version: '0.0.0', hydrated: true, keys: 0 });
});

test('a throwing adapter status is treated as not hydrated', () => {
  const adapter = {
    get() {
      return undefined;
    },
    set() {},
    status() {
      throw new Error('boom');
    },
    snapshot() {
      throw new Error('boom');
    },
  };
  const store = createStore(adapter);
  const router = createRouter({ store, adapter });

  assert.deepEqual(router.handle({ type: TYPES.PING }), {
    ok: true,
    type: 'queuebird:pong',
    version: '0.0.0',
    hydrated: false,
  });
  assert.deepEqual(router.handle({ type: TYPES.LIST }), {
    ok: false,
    reason: 'not-hydrated',
  });
});
