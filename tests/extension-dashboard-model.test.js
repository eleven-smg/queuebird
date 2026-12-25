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

test('the Queued count comes from the shared General Queue record', () => {
  const state = buildDashboardState({
    ping: { ok: true, hydrated: true },
    entries: {
      plan: { value: { days: 2 }, revision: 3 },
      'general::shared': {
        value: {
          version: 1,
          items: [{ statusId: '1', tag: 'all' }, { statusId: '2', tag: 'niche' }, { statusId: '3' }],
          savedAt: null,
        },
        revision: 4,
      },
    },
  });

  assert.equal(state.keyCount, 2);
  assert.equal(state.queued, 3);
  // General Queue items carry no scheduled time, so the slot stays unplanned.
  assert.equal(state.nextSlot, 'not planned');
  assert.equal(state.label, '2 stored keys');
});

test('a malformed or missing queue record counts as empty', () => {
  for (const value of [null, 'items', { version: 1, items: 'nope' }, 7, { items: [] }]) {
    const state = buildDashboardState({
      ping: { ok: true, hydrated: true },
      entries: { 'general::shared': { value, revision: 1 } },
    });
    assert.equal(state.queued, 0, JSON.stringify(value));
    assert.equal(state.nextSlot, 'not planned');
  }
  // No record at all is also empty.
  const missing = buildDashboardState({ ping: { ok: true, hydrated: true }, entries: {} });
  assert.equal(missing.queued, 0);
});

test('next slot picks the earliest scheduled time when an item carries one', () => {
  // The current General Queue does not store scheduled times, so this exercises
  // the generic next-slot read: bad times are ignored and the earliest wins.
  const state = buildDashboardState({
    ping: { ok: true, hydrated: true },
    entries: {
      'general::shared': {
        value: {
          version: 1,
          items: [
            { scheduledAt: 5 },
            { scheduledAt: '' },
            { scheduledAt: '2026-12-03T10:00' },
            null,
          ],
          savedAt: null,
        },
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
