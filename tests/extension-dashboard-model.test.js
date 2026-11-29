'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildDashboardState } = require('../extension/src/dashboard-model.js');

test('an unreachable worker is reported, not faked', () => {
  const state = buildDashboardState({ ping: null, entries: {} });

  assert.deepEqual(state, {
    connected: false,
    hydrated: false,
    keyCount: 0,
    queued: 0,
    nextSlot: 'not planned',
    label: 'Worker unavailable',
  });
});

test('a connected but unhydrated worker is still loading', () => {
  const state = buildDashboardState({
    ping: { ok: true, hydrated: false },
    entries: { plan: { value: {}, revision: 1 } },
  });

  assert.equal(state.connected, true);
  assert.equal(state.hydrated, false);
  assert.equal(state.label, 'Loading storage');
});

test('an empty hydrated store reports zero', () => {
  const state = buildDashboardState({ ping: { ok: true, hydrated: true }, entries: {} });

  assert.deepEqual(state, {
    connected: true,
    hydrated: true,
    keyCount: 0,
    queued: 0,
    nextSlot: 'not planned',
    label: '0 stored keys',
  });
});

test('the queue count and earliest slot come from the queue record', () => {
  const state = buildDashboardState({
    ping: { ok: true, hydrated: true },
    entries: {
      plan: { value: { days: 2 }, revision: 3 },
      queue: {
        value: [
          { id: '1', scheduledAt: '2026-12-02T18:30' },
          { id: '2', scheduledAt: '2026-12-01T09:00' },
          { id: '3' },
        ],
        revision: 4,
      },
    },
  });

  assert.equal(state.keyCount, 2);
  assert.equal(state.queued, 3);
  assert.equal(state.nextSlot, '2026-12-01T09:00');
  assert.equal(state.label, '2 stored keys');
});

test('a malformed or non-array queue value counts as empty', () => {
  for (const value of [null, 'items', { length: 2 }, 7]) {
    const state = buildDashboardState({
      ping: { ok: true, hydrated: true },
      entries: { queue: { value, revision: 1 } },
    });
    assert.equal(state.queued, 0);
    assert.equal(state.nextSlot, 'not planned');
  }
});

test('non-string and empty slot times are ignored', () => {
  const state = buildDashboardState({
    ping: { ok: true, hydrated: true },
    entries: {
      queue: {
        value: [
          { scheduledAt: 5 },
          { scheduledAt: '' },
          { scheduledAt: '2026-12-03T10:00' },
          null,
        ],
        revision: 1,
      },
    },
  });

  assert.equal(state.queued, 4);
  assert.equal(state.nextSlot, '2026-12-03T10:00');
});

test('invalid input degrades to the disconnected state', () => {
  for (const input of [null, undefined, 1, 'state', []]) {
    const state = buildDashboardState(input);
    assert.equal(state.connected, false);
    assert.equal(state.label, 'Worker unavailable');
  }
});
