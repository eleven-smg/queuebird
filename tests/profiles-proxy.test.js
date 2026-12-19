'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const profiles = require('../core/profiles.js');
const accountsModel = require('../extension/dashboard/accounts-model.js');

const PROXY = { type: 'http', host: 'proxy.example.com', port: 8080 };

test('createProfile: proxy defaults to null and validates when present', () => {
  const plain = profiles.createProfile({ handle: 'alice' });
  assert.equal(plain.ok, true);
  assert.equal(plain.profile.proxy, null);

  const proxied = profiles.createProfile({ handle: 'alice', proxy: PROXY });
  assert.equal(proxied.ok, true);
  assert.deepEqual(proxied.profile.proxy, { type: 'http', host: 'proxy.example.com', port: 8080 });
  assert.ok(Object.isFrozen(proxied.profile.proxy));

  const socks = profiles.createProfile({
    handle: 'alice',
    proxy: { type: 'socks5', host: '10.0.0.1', port: 1080 },
  });
  assert.equal(socks.ok, true);
  assert.equal(socks.profile.proxy.type, 'socks5');
});

test('createProfile: refuses bad type, host, port, credentials and extra keys', () => {
  const cases = [
    { proxy: { type: 'ftp', host: 'h', port: 21 } },
    { proxy: { type: 'http', host: '', port: 80 } },
    { proxy: { type: 'http', host: '   ', port: 80 } },
    { proxy: { type: 'http', host: 'http://h', port: 80 } },
    { proxy: { type: 'http', host: 'h:8080', port: 80 } },
    { proxy: { type: 'http', host: '-bad.example.com', port: 80 } },
    { proxy: { type: 'http', host: 'a'.repeat(254), port: 80 } },
    { proxy: { type: 'http', host: 'h', port: 0 } },
    { proxy: { type: 'http', host: 'h', port: 65536 } },
    { proxy: { type: 'http', host: 'h', port: '8080' } },
    { proxy: { type: 'http', host: 'h', port: 80.5 } },
    { proxy: { type: 'http', host: 'h', port: 80, username: 'u' } },
    { proxy: { type: 'http', host: 'h', port: 80, password: 'p' } },
    { proxy: { type: 'http', host: 'h' } },
    { proxy: 'http://h:8080' },
    { proxy: 5 },
    { proxy: [] },
  ];
  for (const input of cases) {
    const built = profiles.createProfile({ handle: 'alice', ...input });
    assert.equal(built.ok, false, JSON.stringify(input));
    assert.equal(built.reason, 'invalid-proxy');
    assert.equal(built.profile, null);
  }

  // A hostile getter is an unreadable input, not a proxy value.
  const hostile = { handle: 'alice' };
  Object.defineProperty(hostile, 'proxy', {
    get() {
      throw new Error('boom');
    },
  });
  const guarded = profiles.createProfile(hostile);
  assert.equal(guarded.ok, false);
  assert.equal(guarded.reason, 'invalid-input');
});

test('old stored profile books without a proxy field still read', () => {
  const legacy = {
    profiles: {
      alice: {
        handle: 'alice',
        displayName: 'Alice',
        timezone: 'UTC',
        createdAt: 1000,
        warmupStage: 2,
        limits: { posts: 5, replies: 3, follows: 1 },
        status: 'active',
      },
    },
    order: ['alice'],
    selected: 'alice',
  };
  const book = profiles.readProfileBook(legacy);
  assert.ok(book !== null, 'a legacy book must not become corrupt');
  assert.equal(book.profiles.alice.proxy, null);
});

test('a book saved with a proxy round-trips through storage, export and import', () => {
  const built = profiles.addProfile(profiles.createProfileBook().book, {
    handle: 'alice',
    proxy: PROXY,
  });
  assert.equal(built.ok, true);

  const stored = JSON.parse(JSON.stringify(built.book));
  const read = profiles.readProfileBook(stored);
  assert.ok(read !== null);
  assert.deepEqual(read.profiles.alice.proxy, PROXY);

  const exported = profiles.exportProfiles(read);
  assert.equal(exported.ok, true);
  assert.deepEqual(exported.value.profiles[0].proxy, PROXY);

  const imported = profiles.importProfiles(profiles.createProfileBook().book, JSON.stringify(exported.value));
  assert.equal(imported.ok, true);
  assert.deepEqual(imported.book.profiles.alice.proxy, PROXY);
});

test('accounts-model: updateProfile keeps proxy when saving other fields and can change it', () => {
  const built = accountsModel.addProfile(accountsModel.emptyBook(), 'alice');
  assert.equal(built.ok, true);

  const withProxy = accountsModel.updateProfile(built.book, 'alice', { proxy: PROXY });
  assert.equal(withProxy.ok, true);
  assert.deepEqual(withProxy.book.profiles.alice.proxy, PROXY);

  const savedOther = accountsModel.updateProfile(withProxy.book, 'alice', {
    timezone: 'Africa/Lagos',
    limits: { posts: 4, replies: 2, follows: 0 },
  });
  assert.equal(savedOther.ok, true);
  assert.deepEqual(savedOther.book.profiles.alice.proxy, PROXY);
  assert.equal(savedOther.book.profiles.alice.timezone, 'Africa/Lagos');

  const cleared = accountsModel.updateProfile(withProxy.book, 'alice', { proxy: null });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.book.profiles.alice.proxy, null);

  const badProxy = accountsModel.updateProfile(withProxy.book, 'alice', {
    proxy: { type: 'http', host: 'bad host', port: 80 },
  });
  assert.equal(badProxy.ok, false);
  assert.equal(badProxy.reason, 'invalid-proxy');
});

test('accounts-model: buildAccountsState exposes the active profile proxy', () => {
  const built = accountsModel.addProfile(accountsModel.emptyBook(), 'alice');
  const selected = accountsModel.selectProfile(built.book, 'alice');
  assert.equal(selected.ok, true);
  const withProxy = accountsModel.updateProfile(selected.book, 'alice', { proxy: PROXY });
  const state = accountsModel.buildAccountsState({
    entries: { profiles: { value: accountsModel.toStorageValue(withProxy.book), revision: 1 } },
  });
  assert.equal(state.ok, true);
  assert.deepEqual(state.active.proxy, PROXY);
});
