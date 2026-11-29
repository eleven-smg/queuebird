'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createProfileBook,
  readProfileBook,
  addProfile,
  removeProfile,
  selectProfile,
  getProfile,
  listProfiles,
  activeProfile,
  exportProfiles,
  importProfiles,
  EXPORT_VERSION,
} = require('../core/profiles.js');

function empty() {
  const result = createProfileBook();
  assert.equal(result.ok, true, result.reason);
  return result.book;
}

function add(book, handle, extra) {
  const result = addProfile(book, { handle, ...extra });
  assert.equal(result.ok, true, `${handle}: ${result.reason}`);
  return result.book;
}

function three() {
  let book = empty();
  book = add(book, 'alice', { displayName: 'Alice', timezone: 'Africa/Lagos' });
  book = add(book, 'bob', { status: 'paused', warmupStage: 7 });
  book = add(book, 'carol', { limits: { posts: 3, replies: 1, follows: 0 } });
  return book;
}

test('createProfileBook starts empty and frozen', () => {
  const result = createProfileBook();

  assert.deepEqual(result.book, { profiles: {}, order: [], selected: null });
  assert.equal(Object.isFrozen(result.book), true);
  assert.equal(Object.isFrozen(result.book.profiles), true);
  assert.equal(Object.isFrozen(result.book.order), true);
});

test('addProfile normalizes the handle and keeps insertion order', () => {
  let book = add(empty(), '@Alice');
  book = add(book, 'bob');

  assert.deepEqual(book.order, ['alice', 'bob']);
  assert.deepEqual(Object.keys(book.profiles), ['alice', 'bob']);
  assert.equal(book.selected, null);
});

test('addProfile applies the documented defaults', () => {
  const book = add(empty(), 'alice');
  const profile = book.profiles.alice;

  assert.equal(profile.handle, 'alice');
  assert.equal(profile.displayName, 'alice');
  assert.equal(profile.timezone, 'UTC');
  assert.equal(profile.createdAt, null);
  assert.equal(profile.warmupStage, 0);
  assert.deepEqual(profile.limits, { posts: 0, replies: 0, follows: 0 });
  assert.equal(profile.status, 'active');
  assert.equal(Object.isFrozen(profile), true);
  assert.equal(Object.isFrozen(profile.limits), true);
});

test('addProfile rejects an invalid profile without changing the book', () => {
  const book = empty();
  const result = addProfile(book, { handle: 'not a handle' });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid-handle');
  assert.equal(result.book, null);
  assert.deepEqual(book.order, []);
});

test('addProfile refuses a duplicate handle in any spelling', () => {
  const book = add(empty(), 'alice');

  for (const handle of ['alice', '@Alice', ' ALICE ']) {
    const result = addProfile(book, { handle });
    assert.equal(result.reason, 'duplicate-profile', handle);
    assert.equal(result.book, null);
  }
  assert.equal(book.order.length, 1);
});

test('addProfile never mutates the input book', () => {
  const book = add(empty(), 'alice');
  const next = add(book, 'bob');

  assert.deepEqual(book.order, ['alice']);
  assert.deepEqual(next.order, ['alice', 'bob']);
  assert.notEqual(next, book);
});

test('removeProfile removes the profile and keeps the order of the rest', () => {
  const book = three();
  const result = removeProfile(book, '@BOB');

  assert.equal(result.ok, true);
  assert.deepEqual(result.book.order, ['alice', 'carol']);
  assert.equal(Object.prototype.hasOwnProperty.call(result.book.profiles, 'bob'), false);
  assert.deepEqual(book.order, ['alice', 'bob', 'carol']);
});

test('removeProfile clears the selection only when the selected profile goes', () => {
  let book = three();
  book = selectProfile(book, 'bob').book;

  assert.equal(removeProfile(book, 'alice').book.selected, 'bob');
  assert.equal(removeProfile(book, 'bob').book.selected, null);
});

test('removeProfile rejects an unknown handle or an invalid one', () => {
  const book = three();

  assert.equal(removeProfile(book, 'dave').reason, 'profile-not-found');
  assert.equal(removeProfile(book, 'not a handle').reason, 'invalid-handle');
  assert.equal(removeProfile(null, 'alice').reason, 'invalid-book');
});

test('selectProfile selects an existing profile and refuses an unknown one', () => {
  const book = three();
  const selected = selectProfile(book, '@Carol');

  assert.equal(selected.ok, true);
  assert.equal(selected.book.selected, 'carol');
  assert.equal(book.selected, null);

  const missing = selectProfile(book, 'dave');
  assert.equal(missing.reason, 'profile-not-found');
  assert.equal(missing.book, null);
  assert.equal(selectProfile(book, 'x!').reason, 'invalid-handle');
});

test('getProfile normalizes the handle and reports a miss', () => {
  const book = three();

  assert.equal(getProfile(book, '@Alice').profile.displayName, 'Alice');
  assert.equal(getProfile(book, 'dave').reason, 'profile-not-found');
  assert.equal(getProfile(book, '').reason, 'invalid-handle');
  assert.equal(getProfile(null, 'alice').reason, 'invalid-book');
});

test('listProfiles returns every profile in insertion order', () => {
  const book = three();
  const result = listProfiles(book);

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.profiles.map((profile) => profile.handle),
    ['alice', 'bob', 'carol']
  );
  assert.equal(listProfiles(empty()).profiles.length, 0);
  assert.equal(listProfiles(null).reason, 'invalid-book');
});

test('activeProfile reports the selection or its absence', () => {
  let book = three();
  assert.equal(activeProfile(book).reason, 'no-selection');

  book = selectProfile(book, 'bob').book;
  const active = activeProfile(book);

  assert.equal(active.ok, true);
  assert.equal(active.profile.handle, 'bob');
  assert.equal(active.profile.status, 'paused');
});

test('exportProfiles is deterministic and carries the selection', () => {
  let book = three();
  book = selectProfile(book, 'alice').book;

  const first = exportProfiles(book);
  const second = exportProfiles(book);

  assert.equal(first.ok, true);
  assert.deepEqual(first.value, second.value);
  assert.equal(first.value.version, EXPORT_VERSION);
  assert.equal(first.value.selected, 'alice');
  assert.deepEqual(
    first.value.profiles.map((profile) => profile.handle),
    ['alice', 'bob', 'carol']
  );
  assert.deepEqual(first.value.profiles[2].limits, { posts: 3, replies: 1, follows: 0 });
});

test('exportProfiles returns plain copies, not the frozen book internals', () => {
  const book = three();
  const exported = exportProfiles(book).value;

  assert.equal(Object.isFrozen(exported), false);
  assert.equal(Object.isFrozen(exported.profiles[0]), false);
  exported.profiles[0].displayName = 'Changed';
  assert.equal(book.profiles.alice.displayName, 'Alice');
});

test('importProfiles accepts a bare array and preserves its order', () => {
  const result = importProfiles(empty(), [
    { handle: 'bob' },
    { handle: '@Alice', displayName: 'Alice' },
  ]);

  assert.equal(result.ok, true);
  assert.equal(result.added, 2);
  assert.deepEqual(result.book.order, ['bob', 'alice']);
  assert.equal(result.book.profiles.alice.displayName, 'Alice');
});

test('export then import round-trips a book, selection included', () => {
  let book = three();
  book = selectProfile(book, 'carol').book;

  const restored = importProfiles(empty(), exportProfiles(book).value);

  assert.equal(restored.ok, true);
  assert.deepEqual(restored.book, book);
  assert.equal(restored.book.selected, 'carol');
});

test('importProfiles accepts the exported JSON string', () => {
  const book = three();
  const json = JSON.stringify(exportProfiles(book).value);
  const restored = importProfiles(empty(), json);

  assert.equal(restored.ok, true);
  assert.deepEqual(restored.book.order, book.order);
});

test('importProfiles refuses an unsupported version without changing anything', () => {
  const book = three();
  const result = importProfiles(book, { version: 2, profiles: [] });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported-version');
  assert.equal(result.book, null);
  assert.deepEqual(book.order, ['alice', 'bob', 'carol']);
});

test('importProfiles is all-or-nothing on a duplicate or an invalid entry', () => {
  const book = three();

  const duplicate = importProfiles(book, [{ handle: 'dave' }, { handle: 'Alice' }]);
  assert.equal(duplicate.reason, 'duplicate-import');
  assert.equal(duplicate.index, 1);
  assert.equal(duplicate.book, null);

  const repeated = importProfiles(empty(), [{ handle: 'dave' }, { handle: '@dave' }]);
  assert.equal(repeated.reason, 'duplicate-import');
  assert.equal(repeated.index, 1);

  const invalid = importProfiles(book, [{ handle: 'dave' }, { handle: 'bad handle' }]);
  assert.equal(invalid.reason, 'invalid-profile');
  assert.equal(invalid.index, 1);

  assert.deepEqual(book.order, ['alice', 'bob', 'carol']);
});

test('importProfiles applies or clears the selection from the payload', () => {
  const book = three();

  const selected = importProfiles(book, { version: 1, selected: 'dave', profiles: [{ handle: 'dave' }] });
  assert.equal(selected.book.selected, 'dave');

  const cleared = importProfiles(book, { version: 1, selected: null, profiles: [] });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.book.selected, null);

  const unknown = importProfiles(book, { version: 1, selected: 'dave', profiles: [] });
  assert.equal(unknown.reason, 'invalid-import');
});

test('importProfiles fails closed on malformed or hostile input', () => {
  const book = three();

  for (const value of [null, 5, 'not json', {}, { version: 1 }, { version: 1, profiles: 'x' }]) {
    const result = importProfiles(book, value);
    assert.equal(result.ok, false, String(value));
    assert.equal(result.reason, 'invalid-import');
  }

  assert.equal(
    importProfiles(book, {
      get profiles() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-import'
  );

  const tooMany = Array.from({ length: 51 }, (_, index) => ({ handle: `user${index}` }));
  assert.equal(importProfiles(book, tooMany).reason, 'invalid-import');
});

test('importProfiles never mutates the input book', () => {
  const book = three();
  const before = JSON.stringify(book);

  importProfiles(book, [{ handle: 'dave' }]);

  assert.equal(JSON.stringify(book), before);
});

test('reading a malformed book fails closed', () => {
  const profile = exportProfiles(three()).value.profiles[0];

  const cases = [
    null,
    { profiles: {}, order: [] },
    { profiles: {}, order: [], selected: 'alice' },
    { profiles: { alice: profile }, order: [], selected: null },
    { profiles: { bob: profile }, order: ['bob'], selected: null },
    {
      profiles: { alice: { ...profile, handle: 'bob' } },
      order: ['alice'],
      selected: null,
    },
  ];

  for (const book of cases) {
    assert.equal(addProfile(book, { handle: 'dave' }).reason, 'invalid-book', JSON.stringify(book));
  }

  const missingStatus = { ...profile };
  delete missingStatus.status;
  assert.equal(
    addProfile({ profiles: { alice: missingStatus }, order: ['alice'], selected: null }, { handle: 'dave' })
      .reason,
    'invalid-book'
  );
});

test('the exported vocabulary is stable', () => {
  assert.equal(EXPORT_VERSION, 1);
});

test('readProfileBook hydrates a valid book and rejects everything else', () => {
  const book = add(empty(), 'alice');

  const read = readProfileBook(book);
  assert.equal(Object.isFrozen(read), true);
  assert.deepEqual(read.order, ['alice']);

  for (const bad of [null, undefined, {}, [], 'alice', { profiles: {}, order: [] }]) {
    assert.equal(readProfileBook(bad), null, JSON.stringify(bad));
  }
});

test('readProfileBook does not apply defaults to a stored profile', () => {
  const book = add(empty(), 'alice');
  const profile = JSON.parse(JSON.stringify(book.profiles.alice));
  delete profile.status;

  const stored = { profiles: { alice: profile }, order: ['alice'], selected: null };

  assert.equal(readProfileBook(stored), null);
});
