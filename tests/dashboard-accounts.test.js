'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const profiles = require('../core/profiles.js');
const accounts = require('../extension/dashboard/accounts-model.js');

function bookWith(handles) {
  let book = profiles.createProfileBook().book;
  for (const handle of handles) {
    const added = profiles.addProfile(book, { handle });
    assert.equal(added.ok, true, added.reason);
    book = added.book;
  }
  return book;
}

function entriesFor(book, revision) {
  return {
    profiles: {
      value: {
        profiles: book.profiles,
        order: book.order.slice(),
        selected: book.selected,
      },
      revision: typeof revision === 'number' ? revision : 1,
    },
  };
}

test('a missing profile record is an empty install, not an error', () => {
  for (const input of [undefined, null, {}, { entries: {} }, { entries: { queue: {} } }]) {
    const state = accounts.buildAccountsState(input);
    assert.equal(state.ok, true);
    assert.equal(state.state, 'empty');
    assert.equal(state.active, null);
    assert.equal(state.count, 0);
    assert.deepEqual(state.profiles, []);
  }
});

test('an empty book is empty and has no active profile', () => {
  const state = accounts.buildAccountsState({ entries: entriesFor(bookWith([])) });

  assert.equal(state.ok, true);
  assert.equal(state.state, 'empty');
  assert.equal(state.active, null);
  assert.equal(state.count, 0);
  assert.equal(state.selected, null);
});

test('a valid book reports the active profile and every profile', () => {
  const book = profiles.selectProfile(bookWith(['alice', 'bob']), 'bob').book;
  const state = accounts.buildAccountsState({ entries: entriesFor(book, 7) });

  assert.equal(state.ok, true);
  assert.equal(state.state, 'ok');
  assert.equal(state.count, 2);
  assert.equal(state.selected, 'bob');
  assert.equal(state.revision, 7);
  assert.equal(state.active.handle, 'bob');
  assert.deepEqual(
    state.profiles.map((profile) => profile.handle),
    ['alice', 'bob']
  );
  assert.deepEqual(state.active.limits, { posts: 0, replies: 0, follows: 0 });
});

test('a stored book with no selection has profiles but no active profile', () => {
  const state = accounts.buildAccountsState({ entries: entriesFor(bookWith(['alice'])) });

  assert.equal(state.state, 'ok');
  assert.equal(state.count, 1);
  assert.equal(state.active, null);
  assert.equal(state.selected, null);
});

test('an unreadable profile record is corrupt and is not repaired', () => {
  const cases = [
    { profiles: { value: { profiles: {}, order: [], selected: 'missing' }, revision: 1 } },
    { profiles: { value: { profiles: { alice: { handle: 'alice' } }, order: ['alice'], selected: null }, revision: 1 } },
    { profiles: { value: 'not-a-book', revision: 1 } },
    { profiles: { value: null, revision: 1 } },
    { profiles: 5 },
  ];

  for (const entries of cases) {
    const state = accounts.buildAccountsState({ entries });
    assert.equal(state.ok, false, JSON.stringify(entries));
    assert.equal(state.state, 'corrupt');
    assert.equal(state.active, null);
    assert.deepEqual(state.profiles, []);
  }
});

test('buildAccountsState never mutates its input', () => {
  const book = bookWith(['alice']);
  const entries = entriesFor(book);
  const copy = JSON.parse(JSON.stringify(entries));

  accounts.buildAccountsState({ entries });

  assert.deepEqual(entries, copy);
});

test('addProfile adds a profile with documented defaults', () => {
  const result = accounts.addProfile(bookWith([]), 'Alice_1');

  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.book.order, ['alice_1']);
  assert.equal(result.book.profiles.alice_1.displayName, 'alice_1');
  assert.equal(result.book.profiles.alice_1.timezone, 'UTC');
  assert.equal(result.book.profiles.alice_1.status, 'active');
  assert.equal(result.book.profiles.alice_1.warmupStage, 0);
});

test('addProfile refuses a duplicate handle', () => {
  const result = accounts.addProfile(bookWith(['alice']), 'alice');

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'duplicate-profile');
  assert.equal(result.book, null);
});

test('addProfile refuses an invalid handle and a bad book', () => {
  assert.equal(accounts.addProfile(bookWith([]), '').reason, 'invalid-handle');
  assert.equal(accounts.addProfile(bookWith([]), 'not a handle').reason, 'invalid-handle');
  assert.equal(accounts.addProfile(bookWith([]), null).reason, 'invalid-handle');
  assert.equal(accounts.addProfile(null, 'alice').reason, 'invalid-book');
});

test('selectProfile selects an existing handle and refuses an unknown one', () => {
  const selected = accounts.selectProfile(bookWith(['alice', 'bob']), 'bob');
  assert.equal(selected.ok, true);
  assert.equal(selected.book.selected, 'bob');

  const unknown = accounts.selectProfile(bookWith(['alice']), 'carol');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, 'profile-not-found');
});

test('emptyBook is valid and accepts the first profile', () => {
  const book = accounts.emptyBook();
  assert.deepEqual(profiles.readProfileBook(book), book);

  const added = accounts.addProfile(book, 'alice');
  assert.equal(added.ok, true, added.reason);
  assert.deepEqual(added.book.order, ['alice']);
});

test('toStorageValue round-trips through the strict reader', () => {
  const book = profiles.selectProfile(bookWith(['alice', 'bob']), 'alice').book;
  const value = accounts.toStorageValue(book);

  assert.deepEqual(profiles.readProfileBook(value), book);
  assert.equal(accounts.toStorageValue({ order: ['x'] }), null);
});

test('exportProfileData returns a portable payload', () => {
  const book = profiles.selectProfile(bookWith(['alice', 'bob']), 'bob').book;
  const exported = accounts.exportProfileData(book);

  assert.equal(exported.ok, true);
  assert.equal(exported.value.version, 1);
  assert.equal(exported.value.selected, 'bob');
  assert.deepEqual(
    exported.value.profiles.map((profile) => profile.handle),
    ['alice', 'bob']
  );
  assert.equal(accounts.exportProfileData(null).ok, false);
});

test('updateProfile changes the zone and limits and preserves identity fields', () => {
  const book = bookWith(['alice', 'bob']);
  const before = profiles.getProfile(book, 'alice').profile;
  const result = accounts.updateProfile(book, 'alice', {
    timezone: 'Africa/Lagos',
    limits: { posts: 6, replies: 3, follows: 1 },
  });

  assert.equal(result.ok, true, result.reason);
  const after = profiles.getProfile(result.book, 'alice').profile;
  assert.equal(after.timezone, 'Africa/Lagos');
  assert.deepEqual(after.limits, { posts: 6, replies: 3, follows: 1 });
  assert.equal(after.status, before.status);
  assert.equal(after.createdAt, before.createdAt);
  assert.equal(after.warmupStage, before.warmupStage);
  assert.equal(after.displayName, before.displayName);
  assert.equal(profiles.getProfile(result.book, 'bob').profile.timezone, 'UTC');
});

test('updateProfile refuses an unknown handle, a bad zone and bad limits', () => {
  const book = bookWith(['alice']);

  assert.equal(accounts.updateProfile(book, 'bob', {}).ok, false);
  assert.equal(
    accounts.updateProfile(book, 'alice', { timezone: 'Not/AZone' }).ok,
    false
  );
  assert.equal(
    accounts.updateProfile(book, 'alice', {
      limits: { posts: -1, replies: 0, follows: 0 },
    }).ok,
    false
  );
  assert.equal(accounts.updateProfile(null, 'alice', {}).reason, 'corrupt');
});

test('updateProfile never mutates the stored book', () => {
  const book = bookWith(['alice']);
  const before = JSON.stringify(book);
  accounts.updateProfile(book, 'alice', { timezone: 'Africa/Lagos' });
  assert.equal(JSON.stringify(book), before);
});

test('importProfileData merges a portable export into the book', () => {
  const book = bookWith(['alice']);
  const payload = {
    version: 1,
    selected: 'bob',
    profiles: [
      {
        handle: 'bob',
        displayName: 'Bob',
        timezone: 'Europe/London',
        warmupStage: 2,
        limits: { posts: 4, replies: 2, follows: 1 },
        status: 'active',
      },
    ],
  };

  const result = accounts.importProfileData(book, JSON.stringify(payload));
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.added, 1);
  assert.equal(result.book.selected, 'bob');
  assert.deepEqual(result.book.order, ['alice', 'bob']);
  assert.equal(result.book.profiles.bob.timezone, 'Europe/London');
  assert.deepEqual(result.book.profiles.bob.limits, {
    posts: 4,
    replies: 2,
    follows: 1,
  });
});

test('importProfileData refuses duplicates and malformed payloads whole', () => {
  const book = bookWith(['alice']);
  const before = JSON.stringify(book);

  const duplicate = accounts.importProfileData(
    book,
    JSON.stringify({ version: 1, profiles: [{ handle: 'alice' }] })
  );
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, 'duplicate-import');

  const malformed = accounts.importProfileData(book, '{"version":1,');
  assert.equal(malformed.reason, 'invalid-json');

  const badEntry = accounts.importProfileData(
    book,
    JSON.stringify({ version: 1, profiles: [{ handle: 'not a handle' }] })
  );
  assert.equal(badEntry.ok, false);
  assert.equal(badEntry.reason, 'invalid-profile');
  assert.equal(badEntry.index, 0);

  assert.equal(JSON.stringify(book), before);
});

test('importProfileData refuses a corrupt book, non-text and oversize text', () => {
  const book = bookWith(['alice']);

  assert.equal(accounts.importProfileData(null, '{}').reason, 'corrupt');
  assert.equal(accounts.importProfileData(book, 42).reason, 'invalid-input');
  assert.equal(
    accounts.importProfileData(book, 'x'.repeat(512 * 1024 + 1)).reason,
    'too-large'
  );
});

test('checkIdentity allows the matching detected handle', () => {
  const profile = profiles.getProfile(bookWith(['alice']), 'alice').profile;

  assert.deepEqual(accounts.checkIdentity(profile, 'alice'), {
    ok: true,
    decision: 'allow',
    reason: 'ok',
  });
  assert.equal(accounts.checkIdentity(profile, '@Alice').ok, true);
});

test('checkIdentity blocks a missing, mismatched or unknown profile', () => {
  const profile = profiles.getProfile(bookWith(['alice']), 'alice').profile;

  assert.equal(accounts.checkIdentity(profile, '').reason, 'identity-unconfirmed');
  assert.equal(accounts.checkIdentity(profile, 'bob').reason, 'identity-mismatch');
  assert.equal(
    accounts.checkIdentity({ ...profile, status: 'unknown' }, 'alice').reason,
    'profile-unknown'
  );
  assert.equal(accounts.checkIdentity(null, 'alice').reason, 'no-profile');
});

test('checkIdentity lets a paused profile through but still needs the handle', () => {
  const profile = profiles.getProfile(bookWith(['alice']), 'alice').profile;
  const paused = { ...profile, status: 'paused' };

  assert.equal(accounts.checkIdentity(paused, 'alice').ok, true);
  assert.equal(accounts.checkIdentity(paused, 'bob').reason, 'identity-mismatch');
});

test('identityGate blocks publish and cleanup until the account is confirmed', () => {
  const profile = profiles.getProfile(bookWith(['alice']), 'alice').profile;

  assert.equal(accounts.identityGate({ active: profile }, 'alice').ok, true);
  assert.equal(accounts.identityGate({ active: profile }, '').reason, 'identity-unconfirmed');
  assert.equal(accounts.identityGate({ active: profile }, 'bob').reason, 'identity-mismatch');
  assert.equal(accounts.identityGate({ active: null }, 'alice').reason, 'no-profile');
  assert.equal(accounts.identityGate(null, 'alice').reason, 'no-profile');
  assert.equal(
    accounts.identityGate({ active: { ...profile, status: 'unknown' } }, 'alice').reason,
    'profile-unknown'
  );
  // A corrupt state has no active profile, so no action is allowed.
  assert.equal(accounts.identityGate({ ok: false, state: 'corrupt' }, 'alice').reason, 'no-profile');
});
