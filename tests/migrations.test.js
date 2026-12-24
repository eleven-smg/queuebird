'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { CURRENT_VERSION, parseKey, migrateRecord } = require('../core/migrations.js');

test('parseKey recognises the six profile-scoped families and rejects others', () => {
  assert.deepEqual(parseKey('captions::alice'), { family: 'captions', handle: 'alice' });
  assert.deepEqual(parseKey('photos:alice'), { family: 'photos', handle: 'alice' });
  assert.deepEqual(parseKey('library:alice'), { family: 'library', handle: 'alice' });
  assert.deepEqual(parseKey('communities:alice'), { family: 'communities', handle: 'alice' });
  assert.deepEqual(parseKey('dm:alice'), { family: 'dm', handle: 'alice' });
  assert.deepEqual(parseKey('analytics:alice'), { family: 'analytics', handle: 'alice' });
  assert.deepEqual(parseKey('qb:captions::alice'), { family: 'captions', handle: 'alice' });

  assert.equal(parseKey('profiles'), null);
  assert.equal(parseKey('log'), null);
  assert.equal(parseKey('communities-done:alice'), null);
  assert.equal(parseKey('photos:not a handle'), null);
  assert.equal(parseKey('photos:'), null);
  assert.equal(parseKey(42), null);
});

test('a current-version record is returned unchanged and not marked migrated', () => {
  const record = { version: CURRENT_VERSION, pool: [{ text: 'hi' }], ownMedia: [] };
  const result = migrateRecord('captions::alice', record);
  assert.equal(result.ok, true);
  assert.equal(result.migrated, false);
  assert.equal(result.family, 'captions');
  assert.equal(result.value, record);
});

test('unknown keys pass through untouched, including arrays and primitives', () => {
  for (const value of [[1, 2], 'text', 7, { anything: true }, null]) {
    const result = migrateRecord('profiles', value);
    assert.equal(result.ok, true);
    assert.equal(result.migrated, false);
    assert.equal(result.family, null);
    assert.equal(result.value, value);
  }
});

test('a legacy caption record without version upgrades with ownMedia default', () => {
  const legacy = { pool: [{ text: 'one', weight: 2 }] };
  const result = migrateRecord('captions::alice', legacy);
  assert.equal(result.ok, true);
  assert.equal(result.migrated, true);
  assert.equal(result.from, 0);
  assert.equal(result.to, CURRENT_VERSION);
  assert.deepEqual(result.value, {
    version: CURRENT_VERSION,
    pool: [{ text: 'one', weight: 2 }],
    ownMedia: [],
  });
  assert.equal(legacy.version, undefined, 'input record is not mutated');

  const withMedia = migrateRecord('captions::alice', {
    pool: [],
    ownMedia: [{ key: 'clip-a', link: '/i/status/1' }],
  });
  assert.deepEqual(withMedia.value, {
    version: CURRENT_VERSION,
    pool: [],
    ownMedia: [{ key: 'clip-a', link: '/i/status/1' }],
  });
});

test('a legacy photo pool fills the defaults for missing containers', () => {
  const legacy = { handle: 'alice', photos: [{ statusId: '123' }] };
  const result = migrateRecord('photos:alice', legacy);
  assert.equal(result.ok, true);
  assert.equal(result.migrated, true);
  assert.deepEqual(result.value, {
    version: CURRENT_VERSION,
    handle: 'alice',
    capturedAt: null,
    mixPics: false,
    mixRatio: 1,
    cursor: 0,
    photos: [{ statusId: '123' }],
  });

  const missingHandle = migrateRecord('photos:bob', { photos: [] });
  assert.equal(missingHandle.ok, true);
  assert.equal(missingHandle.value.handle, 'bob');
});

test('a legacy library fills harvest defaults and never invents wrapperOf', () => {
  const item = {
    statusId: '111',
    author: 'someone',
    url: 'https://x.com/someone/status/111',
    media: 'video',
    used: false,
    availability: 'unknown',
  };
  const result = migrateRecord('library:alice', { handle: 'alice', items: [item] });
  assert.equal(result.ok, true);
  assert.equal(result.migrated, true);
  assert.deepEqual(result.value, {
    version: CURRENT_VERSION,
    handle: 'alice',
    capturedAt: null,
    harvest: { found: 0, duplicates: 0, unresolved: 0 },
    items: [item],
  });
  assert.equal('wrapperOf' in result.value.items[0], false);
  assert.equal(result.value.items[0].wrapperOf, undefined);

  const withWrapper = {
    statusId: '222',
    author: 'orig',
    wrapperOf: { id: '333', author: 'wrapper' },
  };
  const wrapped = migrateRecord('library:alice', {
    handle: 'alice',
    harvest: { found: 1, duplicates: 0, unresolved: 0 },
    items: [withWrapper],
  });
  assert.equal(wrapped.value.items[0].wrapperOf.id, '333');
  assert.equal(wrapped.value.harvest.found, 1);
});

test('legacy communities, dm and analytics records upgrade with their containers', () => {
  const communities = migrateRecord('communities:alice', { collections: [] });
  assert.equal(communities.ok, true);
  assert.equal(communities.migrated, true);
  assert.deepEqual(communities.value, {
    version: CURRENT_VERSION,
    handle: 'alice',
    collections: [],
    sessions: {},
  });

  const dm = migrateRecord('dm:alice', { rules: [], log: { version: 1, entries: [] } });
  assert.equal(dm.ok, true);
  assert.equal(dm.migrated, true);
  assert.deepEqual(dm.value, {
    version: CURRENT_VERSION,
    handle: 'alice',
    rules: [],
    log: { version: 1, entries: [] },
  });

  const analytics = migrateRecord('analytics:alice', { posts: [] });
  assert.equal(analytics.ok, true);
  assert.equal(analytics.migrated, true);
  assert.deepEqual(analytics.value, {
    version: CURRENT_VERSION,
    handle: 'alice',
    savedAt: null,
    threshold: undefined,
    posts: [],
  });
});

test('wrong-version, corrupt and non-object records fail closed', () => {
  assert.equal(migrateRecord('captions::alice', null).ok, false);
  assert.equal(migrateRecord('captions::alice', []).ok, false);
  assert.equal(migrateRecord('captions::alice', { version: 2, pool: [] }).ok, false);
  assert.equal(migrateRecord('captions::alice', { pool: 'not-array' }).ok, false);
  assert.equal(migrateRecord('photos:alice', { handle: 'alice', photos: [] }).ok, true);
  assert.equal(
    migrateRecord('photos:alice', { handle: 'alice', photos: [], mixPics: 'yes' }).ok,
    false
  );
  assert.equal(migrateRecord('library:alice', { handle: 'alice', items: 'x' }).ok, false);
  assert.equal(migrateRecord('communities:alice', { collections: {} }).ok, false);
  assert.equal(migrateRecord('dm:alice', { rules: 'x' }).ok, false);
  assert.equal(migrateRecord('analytics:alice', { posts: 'x' }).ok, false);
});
