'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createGMAdapter } = require('../adapters/userscript/storage.js');
const { createProfileStore } = require('../adapters/userscript/profiles.js');
const { createStore } = require('../core/storage.js');
const profiles = require('../core/profiles.js');

function harness(options) {
  const opts = options || {};
  const map = new Map();
  let gets = 0;
  let sets = 0;
  const adapter = createGMAdapter({
    prefix: opts.prefix === undefined ? 'qb:' : opts.prefix,
    getValue(key, fallback) {
      gets += 1;
      return map.has(key) ? map.get(key) : fallback;
    },
    setValue(key, value) {
      sets += 1;
      map.set(key, value);
    },
  });
  const store = createStore(adapter);
  const profileStore = createProfileStore({
    store,
    key: opts.key,
    ...(opts.profiles ? { profiles: opts.profiles } : {}),
  });
  return {
    map,
    adapter,
    store,
    profileStore,
    counts: () => ({ gets, sets }),
    raw: (key) => map.get(`${opts.prefix === undefined ? 'qb:' : opts.prefix}${key || 'profiles'}`),
  };
}

function bookWith(entries, selected) {
  let book = profiles.createProfileBook().book;
  for (const entry of entries) {
    const added = profiles.addProfile(book, entry);
    assert.equal(added.ok, true, added.reason);
    book = added.book;
  }
  if (selected) {
    const chosen = profiles.selectProfile(book, selected);
    assert.equal(chosen.ok, true, chosen.reason);
    book = chosen.book;
  }
  return book;
}

const ALICE = { handle: '@Alice', displayName: 'Alice', timezone: 'Europe/London', createdAt: 1000 };
const BOB = { handle: 'bob', displayName: 'Bob', timezone: 'UTC', createdAt: 2000 };

test('a fresh store loads an empty book without writing anything', () => {
  const h = harness();
  const result = h.profileStore.load();

  assert.equal(result.ok, true);
  assert.equal(result.reason, 'empty');
  assert.equal(result.revision, 0);
  assert.deepEqual(result.book.order, []);
  assert.deepEqual(result.book.profiles, {});
  assert.equal(result.book.selected, null);
  assert.equal(h.counts().sets, 0);
});

test('save then load round-trips profiles, order and selection', () => {
  const h = harness();
  const book = bookWith([ALICE, BOB], 'alice');

  const saved = h.profileStore.save(book);
  assert.equal(saved.ok, true, saved.reason);
  assert.equal(saved.revision, 1);

  const loaded = h.profileStore.load();
  assert.equal(loaded.ok, true, loaded.reason);
  assert.equal(loaded.reason, 'ok');
  assert.equal(loaded.revision, 1);
  assert.deepEqual(loaded.book.order, ['alice', 'bob']);
  assert.equal(loaded.book.selected, 'alice');
  assert.equal(loaded.book.profiles.alice.displayName, 'Alice');
  assert.equal(loaded.book.profiles.alice.timezone, 'Europe/London');
  assert.equal(loaded.book.profiles.bob.createdAt, 2000);
});

test('the stored value is the internal book shape with only documented fields', () => {
  const h = harness();
  h.profileStore.save(bookWith([ALICE], 'alice'));

  const envelope = JSON.parse(h.raw('profiles'));
  assert.equal(envelope.revision, 1);
  assert.deepEqual(Object.keys(envelope.value).sort(), ['order', 'profiles', 'selected']);
  assert.equal(envelope.value.selected, 'alice');
  assert.deepEqual(envelope.value.order, ['alice']);
  assert.equal(envelope.value.version, undefined);
  assert.deepEqual(Object.keys(envelope.value.profiles.alice).sort(), [
    'createdAt',
    'displayName',
    'handle',
    'limits',
    'status',
    'timezone',
    'warmupStage',
  ]);
});

test('the default key is namespaced by the adapter prefix', () => {
  const h = harness();
  h.profileStore.save(bookWith([ALICE]));

  assert.equal(h.map.has('qb:profiles'), true);
  assert.equal(h.map.has('profiles'), false);
  assert.equal(h.profileStore.key, 'profiles');
});

test('a custom key is used verbatim under the prefix', () => {
  const h = harness({ key: 'accounts-v2' });
  h.profileStore.save(bookWith([ALICE]));

  assert.equal(h.map.has('qb:accounts-v2'), true);
  assert.equal(h.profileStore.load().book.order.length, 1);
});

test('a second save increments the revision', () => {
  const h = harness();
  const first = h.profileStore.save(bookWith([ALICE]));
  const second = h.profileStore.save(bookWith([ALICE, BOB]));

  assert.equal(first.revision, 1);
  assert.equal(second.revision, 2);
  assert.equal(h.profileStore.load().revision, 2);
  assert.deepEqual(h.profileStore.load().book.order, ['alice', 'bob']);
});

test('an expectedRevision conflict is reported and nothing is overwritten', () => {
  const h = harness();
  h.profileStore.save(bookWith([ALICE]));

  const result = h.profileStore.save(bookWith([ALICE, BOB]), { expectedRevision: 0 });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'conflict');
  assert.equal(result.revision, 1);
  assert.deepEqual(h.profileStore.load().book.order, ['alice']);
});

test('a matching expectedRevision is accepted', () => {
  const h = harness();
  const first = h.profileStore.save(bookWith([ALICE]));

  const result = h.profileStore.save(bookWith([ALICE, BOB]), {
    expectedRevision: first.revision,
  });

  assert.equal(result.ok, true, result.reason);
  assert.equal(result.revision, 2);
});

test('an invalid book is refused before anything is read or written', () => {
  const h = harness();
  const before = h.counts();

  for (const bad of [null, {}, { profiles: {}, order: [], selected: 'nobody' }]) {
    const result = h.profileStore.save(bad);
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.equal(result.reason, 'invalid-book');
  }
  assert.equal(h.counts().gets, before.gets);
  assert.equal(h.counts().sets, 0);
});

test('a corrupt stored value is reported and preserved', () => {
  const h = harness();
  h.map.set('qb:profiles', '{not json');

  const result = h.profileStore.load();

  assert.equal(result.ok, false);
  assert.equal(result.book, null);
  assert.equal(result.reason, 'corrupt');
  assert.equal(h.raw('profiles'), '{not json');
});

test('an export-shaped payload is rejected instead of guessed', () => {
  const h = harness();
  h.map.set(
    'qb:profiles',
    JSON.stringify({ revision: 1, value: profiles.exportProfiles(bookWith([ALICE])).value })
  );

  const result = h.profileStore.load();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'corrupt');
  assert.equal(result.revision, 1);
});

test('a profiles/order mismatch is corrupt', () => {
  const h = harness();
  const value = { profiles: {}, order: ['alice'], selected: null };
  h.map.set('qb:profiles', JSON.stringify({ revision: 1, value }));

  assert.equal(h.profileStore.load().reason, 'corrupt');
});

test('a stored value missing a profile field is corrupt rather than defaulted', () => {
  const h = harness();
  const saved = profiles.readProfileBook(bookWith([ALICE]));
  const value = JSON.parse(JSON.stringify(saved));
  delete value.profiles.alice.status;
  h.map.set('qb:profiles', JSON.stringify({ revision: 1, value }));

  const result = h.profileStore.load();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'corrupt');
});

test('a corrupt record is not overwritten without allowOverwrite', () => {
  const h = harness();
  h.map.set('qb:profiles', '{not json');

  const result = h.profileStore.save(bookWith([ALICE]));

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'corrupt');
  assert.equal(h.raw('profiles'), '{not json');
});

test('allowOverwrite replaces a corrupt record deliberately', () => {
  const h = harness();
  h.map.set('qb:profiles', '{not json');

  const result = h.profileStore.save(bookWith([ALICE]), { allowOverwrite: true });

  assert.equal(result.ok, true, result.reason);
  assert.equal(result.revision, 1);
  assert.equal(h.profileStore.load().book.order[0], 'alice');
});

test('a malformed envelope is reported as corrupt on save too', () => {
  const h = harness();
  h.map.set('qb:profiles', JSON.stringify({ revision: 'one', value: {} }));

  const result = h.profileStore.save(bookWith([ALICE]));

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'corrupt');
});

test('a throwing read surfaces as unreadable and never throws', () => {
  const h = harness();
  const broken = createProfileStore({
    store: {
      read() {
        throw new Error('boom');
      },
      write() {
        throw new Error('boom');
      },
    },
  });

  const result = broken.load();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unreadable');
});

test('a throwing write surfaces as write-failed and keeps the old value', () => {
  const map = new Map();
  const adapter = createGMAdapter({
    getValue: (key, fallback) => (map.has(key) ? map.get(key) : fallback),
    setValue(key, value) {
      if (value !== undefined) throw new Error('quota');
      map.set(key, value);
    },
  });
  const store = createStore(adapter);
  const profileStore = createProfileStore({ store });

  const result = profileStore.save(bookWith([ALICE]));

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'write-failed');
  assert.equal(map.has('qb:profiles'), false);
});

test('a fresh save is possible even though the first read is missing', () => {
  const h = harness();
  const result = h.profileStore.save(bookWith([BOB]));

  assert.equal(result.ok, true, result.reason);
  assert.equal(result.revision, 1);
  assert.equal(h.profileStore.load().book.profiles.bob.displayName, 'Bob');
});

test('saving an empty book is valid and clears the selection', () => {
  const h = harness();
  h.profileStore.save(bookWith([ALICE], 'alice'));

  const empty = profiles.createProfileBook().book;
  const result = h.profileStore.save(empty);

  assert.equal(result.ok, true, result.reason);
  const loaded = h.profileStore.load();
  assert.deepEqual(loaded.book.order, []);
  assert.equal(loaded.book.selected, null);
});

test('invalid options are refused', () => {
  const h = harness();
  const book = bookWith([ALICE]);

  for (const options of [true, 'x', 5]) {
    assert.equal(h.profileStore.save(book, options).reason, 'invalid-options', String(options));
  }
  assert.equal(
    h.profileStore.save(book, { expectedRevision: -1 }).reason,
    'invalid-options'
  );
  assert.equal(
    h.profileStore.save(book, { expectedRevision: 1.5 }).reason,
    'invalid-options'
  );
});

test('hostile option getters fail closed', () => {
  const h = harness();
  const book = bookWith([ALICE]);

  const result = h.profileStore.save(book, {
    get expectedRevision() {
      throw new Error('nope');
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid-options');
});

test('an unusable store is reported instead of throwing', () => {
  for (const store of [null, {}, { read() {} }]) {
    const profileStore = createProfileStore({ store });
    assert.equal(profileStore.load().reason, 'invalid-store', String(store));
    assert.equal(profileStore.save(bookWith([ALICE])).reason, 'invalid-store');
    assert.equal(profileStore.status().usable, false);
  }
});

test('the loaded book is frozen and mutations return new books', () => {
  const h = harness();
  h.profileStore.save(bookWith([ALICE]));

  const loaded = h.profileStore.load();
  assert.equal(Object.isFrozen(loaded.book), true);
  assert.equal(Object.isFrozen(loaded.book.profiles.alice), true);

  const added = profiles.addProfile(loaded.book, BOB);
  assert.equal(added.ok, true);
  assert.equal(loaded.book.order.length, 1);
  assert.equal(added.book.order.length, 2);
});

test('a stored book with a selection pointing at a missing profile is corrupt', () => {
  const h = harness();
  const saved = profiles.readProfileBook(bookWith([ALICE]));
  const value = JSON.parse(JSON.stringify(saved));
  value.selected = 'ghost';
  h.map.set('qb:profiles', JSON.stringify({ revision: 1, value }));

  assert.equal(h.profileStore.load().reason, 'corrupt');
});

test('load does not write, even when the stored value is valid', () => {
  const h = harness();
  h.profileStore.save(bookWith([ALICE]));
  const sets = h.counts().sets;

  h.profileStore.load();
  h.profileStore.load();

  assert.equal(h.counts().sets, sets);
});
