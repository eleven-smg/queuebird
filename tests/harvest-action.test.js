'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planActions, INVALID_INPUT, UNSURFACE } = require('../core/harvest-action.js');

test('likes surface plans an unlike for each harvested id', () => {
  const result = planActions({
    surface: 'likes',
    unlike: true,
    unbookmark: false,
    dryRun: false,
    statusIds: ['111', '222', '333'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'ok');
  assert.deepEqual(result.actions, [
    { statusId: '111', kind: 'like' },
    { statusId: '222', kind: 'like' },
    { statusId: '333', kind: 'like' },
  ]);
});

test('bookmarks surface plans an unbookmark for each harvested id', () => {
  const result = planActions({
    surface: 'bookmarks',
    unlike: false,
    unbookmark: true,
    dryRun: false,
    statusIds: ['444'],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.actions, [{ statusId: '444', kind: 'bookmark' }]);
});

test('dry run plans nothing even when both flags are on', () => {
  const result = planActions({
    surface: 'likes',
    unlike: true,
    unbookmark: true,
    dryRun: true,
    statusIds: ['1', '2'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'dry-run');
  assert.deepEqual(result.actions, []);
});

test('no flags plans nothing', () => {
  const result = planActions({
    surface: 'likes',
    unlike: false,
    unbookmark: false,
    dryRun: false,
    statusIds: ['1'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'no-request');
  assert.deepEqual(result.actions, []);
});

test('only the matching surface gets an action', () => {
  // unlike on bookmarks: no like action
  const a = planActions({ surface: 'bookmarks', unlike: true, statusIds: ['1'] });
  assert.equal(a.ok, true);
  assert.equal(a.reason, UNSURFACE);
  assert.deepEqual(a.actions, []);

  // unbookmark on likes: no bookmark action
  const b = planActions({ surface: 'likes', unbookmark: true, statusIds: ['1'] });
  assert.equal(b.ok, true);
  assert.equal(b.reason, UNSURFACE);
  assert.deepEqual(b.actions, []);

  // neither flag on a profile
  const c = planActions({ surface: 'profile', unlike: true, unbookmark: true, statusIds: ['1'] });
  assert.equal(c.ok, true);
  assert.equal(c.reason, UNSURFACE);
  assert.deepEqual(c.actions, []);
});

test('duplicate ids are de-duplicated and counted as skipped', () => {
  const result = planActions({
    surface: 'likes',
    unlike: true,
    statusIds: ['1', '1', '2', '2', '3'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.actions.length, 3);
  assert.equal(result.skipped, 2);
});

test('bad ids are skipped, not planned', () => {
  const result = planActions({
    surface: 'bookmarks',
    unbookmark: true,
    statusIds: ['123', '', 'abc', null, '456'],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.actions.map((a) => a.statusId), ['123', '456']);
  assert.equal(result.skipped, 3);
});

test('invalid input is refused without throwing', () => {
  assert.equal(planActions(null).ok, false);
  assert.equal(planActions({}).ok, false);
  assert.equal(planActions({ surface: 'likes', statusIds: 'nope' }).ok, false);
  assert.equal(planActions({ statusIds: [] }).ok, true);
  assert.equal(planActions({ statusIds: [] }).reason, 'no-request');
  for (const bad of [null, undefined, 0, '', [], {}]) {
    const result = planActions(bad);
    assert.equal(result.ok, false);
    assert.equal(result.reason, INVALID_INPUT);
    assert.deepEqual(result.actions, []);
  }
});
