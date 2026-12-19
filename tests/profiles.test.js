'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeHandle,
  createProfile,
  identityGuard,
  profileKeys,
  STATUSES,
  LIMIT_FIELDS,
} = require('../core/profiles.js');

test('normalizeHandle lower-cases and strips one leading @', () => {
  assert.equal(normalizeHandle('@Alice'), 'alice');
  assert.equal(normalizeHandle('  ALICE  '), 'alice');
  assert.equal(normalizeHandle('bob_2'), 'bob_2');
  assert.equal(normalizeHandle('a'.repeat(15)), 'a'.repeat(15));
});

test('normalizeHandle rejects anything outside the X handle shape', () => {
  for (const value of [
    '',
    '@',
    '   ',
    'a-b',
    'a b',
    'a'.repeat(16),
    'alice@example.com',
    null,
    undefined,
    1,
    {},
    [],
  ]) {
    assert.equal(normalizeHandle(value), null, String(value));
  }
});

test('createProfile fills safe defaults from a handle alone', () => {
  const result = createProfile({ handle: '@Alice' });

  assert.equal(result.ok, true);
  assert.equal(result.reason, 'ok');
  assert.deepEqual(result.profile, {
    handle: 'alice',
    displayName: 'alice',
    timezone: 'UTC',
    createdAt: null,
    warmupStage: 0,
    limits: { posts: 0, replies: 0, follows: 0 },
    status: 'active',
    proxy: null,
  });
});

test('createProfile keeps a supplied display name, trimmed', () => {
  const result = createProfile({ handle: 'alice', displayName: '  Alice A.  ' });

  assert.equal(result.profile.displayName, 'Alice A.');
});

test('createProfile rejects an invalid handle', () => {
  for (const handle of ['', 'a-b', 'a'.repeat(16), 5, null]) {
    const result = createProfile({ handle });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-handle');
    assert.equal(result.profile, null);
  }
});

test('createProfile rejects an empty or over-long display name', () => {
  for (const displayName of ['', '   ', 'a'.repeat(51), 7]) {
    assert.equal(
      createProfile({ handle: 'alice', displayName }).reason,
      'invalid-display-name'
    );
  }
});

test('createProfile accepts a known timezone and rejects an unknown one', () => {
  assert.equal(createProfile({ handle: 'alice', timezone: 'UTC' }).profile.timezone, 'UTC');
  assert.equal(
    createProfile({ handle: 'alice', timezone: 'Africa/Lagos' }).profile.timezone,
    'Africa/Lagos'
  );
  for (const timezone of ['', 'Not/AZone', '  ', 5, null]) {
    assert.equal(
      createProfile({ handle: 'alice', timezone }).reason,
      'invalid-timezone'
    );
  }
});

test('createProfile accepts createdAt as a non-negative safe integer or null', () => {
  assert.equal(createProfile({ handle: 'alice', createdAt: 0 }).profile.createdAt, 0);
  assert.equal(
    createProfile({ handle: 'alice', createdAt: 1764547200000 }).profile.createdAt,
    1764547200000
  );
  assert.equal(createProfile({ handle: 'alice', createdAt: null }).profile.createdAt, null);
  for (const createdAt of [-1, 1.5, '5', NaN, Infinity, true]) {
    assert.equal(
      createProfile({ handle: 'alice', createdAt }).reason,
      'invalid-created-at'
    );
  }
});

test('createProfile bounds the warm-up stage', () => {
  assert.equal(createProfile({ handle: 'alice', warmupStage: 0 }).profile.warmupStage, 0);
  assert.equal(createProfile({ handle: 'alice', warmupStage: 365 }).profile.warmupStage, 365);
  for (const warmupStage of [-1, 366, 1.5, '2', null]) {
    assert.equal(
      createProfile({ handle: 'alice', warmupStage }).reason,
      'invalid-warmup-stage'
    );
  }
});

test('createProfile fills missing limits and rejects bad ones', () => {
  assert.deepEqual(
    createProfile({ handle: 'alice', limits: { posts: 3 } }).profile.limits,
    { posts: 3, replies: 0, follows: 0 }
  );
  assert.deepEqual(
    createProfile({
      handle: 'alice',
      limits: { posts: 1, replies: 2, follows: 3, extra: 9 },
    }).profile.limits,
    { posts: 1, replies: 2, follows: 3 }
  );
  for (const limits of [
    { posts: -1 },
    { replies: 1.5 },
    { follows: '2' },
    [],
    'limits',
    4,
  ]) {
    assert.equal(
      createProfile({ handle: 'alice', limits }).reason,
      'invalid-limits'
    );
  }
});

test('createProfile accepts only the declared statuses', () => {
  for (const status of STATUSES) {
    assert.equal(createProfile({ handle: 'alice', status }).profile.status, status);
  }
  for (const status of ['banned', '', 1, null]) {
    assert.equal(createProfile({ handle: 'alice', status }).reason, 'invalid-status');
  }
});

test('createProfile drops unknown fields instead of copying them', () => {
  const input = { handle: 'alice', secret: 'nope' };
  Object.defineProperty(input, '__proto__', {
    value: { polluted: true },
    enumerable: true,
  });

  const result = createProfile(input);

  assert.equal(result.ok, true);
  assert.equal('secret' in result.profile, false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.profile, '__proto__'), false);
  assert.equal(Object.getPrototypeOf(result.profile), Object.prototype);
  assert.equal({}.polluted, undefined);
});

test('createProfile fails closed on hostile input', () => {
  const hostile = {
    get handle() {
      throw new Error('nope');
    },
  };

  assert.deepEqual(createProfile(hostile), {
    ok: false,
    profile: null,
    reason: 'invalid-input',
  });

  const hostileLimits = {
    get posts() {
      throw new Error('nope');
    },
  };
  assert.deepEqual(createProfile({ handle: 'alice', limits: hostileLimits }), {
    ok: false,
    profile: null,
    reason: 'invalid-limits',
  });

  for (const input of [null, undefined, [], 'alice', 1]) {
    assert.equal(createProfile(input).reason, 'invalid-input');
  }
});

test('the identity guard blocks when there is no profile', () => {
  for (const profile of [null, undefined, {}, { handle: 'a-b' }, 'alice']) {
    assert.deepEqual(identityGuard({ profile, detectedHandle: 'alice' }), {
      ok: false,
      decision: 'block',
      reason: 'no-profile',
    });
  }
});

test('the identity guard blocks an unconfirmed profile', () => {
  for (const status of ['unknown', 'banned', undefined, 1]) {
    assert.equal(
      identityGuard({ profile: { handle: 'alice', status }, detectedHandle: 'alice' })
        .reason,
      'profile-unknown'
    );
  }
});

test('the identity guard blocks when the detected handle is missing or invalid', () => {
  const profile = { handle: 'alice', status: 'active' };

  for (const detectedHandle of [undefined, null, '', '@', 'a-b', 5]) {
    assert.deepEqual(identityGuard({ profile, detectedHandle }), {
      ok: false,
      decision: 'block',
      reason: 'identity-unconfirmed',
    });
  }
});

test('the identity guard blocks a mismatch instead of guessing', () => {
  const profile = { handle: 'alice', status: 'active' };

  assert.deepEqual(identityGuard({ profile, detectedHandle: 'bob' }), {
    ok: false,
    decision: 'block',
    reason: 'identity-mismatch',
  });
});

test('the identity guard allows a confirmed match, including a paused profile', () => {
  assert.deepEqual(
    identityGuard({ profile: { handle: 'alice', status: 'active' }, detectedHandle: '@Alice' }),
    { ok: true, decision: 'allow', reason: 'ok' }
  );
  assert.deepEqual(
    identityGuard({ profile: { handle: 'alice', status: 'paused' }, detectedHandle: 'alice' }),
    { ok: true, decision: 'allow', reason: 'ok' }
  );
});

test('the identity guard fails closed on hostile input', () => {
  assert.deepEqual(identityGuard(null), {
    ok: false,
    decision: 'block',
    reason: 'invalid-input',
  });

  const hostile = {
    get profile() {
      throw new Error('nope');
    },
    detectedHandle: 'alice',
  };
  assert.deepEqual(identityGuard(hostile), {
    ok: false,
    decision: 'block',
    reason: 'invalid-input',
  });

  const hostileStatus = {
    handle: 'alice',
    get status() {
      throw new Error('nope');
    },
  };
  assert.deepEqual(identityGuard({ profile: hostileStatus, detectedHandle: 'alice' }), {
    ok: false,
    decision: 'block',
    reason: 'invalid-input',
  });
});

test('profileKeys scopes and de-duplicates base names', () => {
  const result = profileKeys('@Alice', ['queue', 'queue', ' settings ']);

  assert.equal(result.ok, true);
  assert.equal(result.handle, 'alice');
  assert.deepEqual(result.keys, ['queue::alice', 'settings::alice']);
});

test('profileKeys returns no keys for an unconfirmed identity', () => {
  for (const handle of ['', 'a-b', null, 5]) {
    const result = profileKeys(handle, ['queue']);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-handle');
    assert.deepEqual(result.keys, []);
  }
});

test('profileKeys rejects malformed base lists', () => {
  for (const bases of [null, 'queue', ['queue', ''], ['queue', 5]]) {
    const result = profileKeys('alice', bases);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-bases');
    assert.deepEqual(result.keys, []);
  }

  const hostile = new Proxy(['queue'], {
    get() {
      throw new Error('nope');
    },
  });
  assert.deepEqual(profileKeys('alice', hostile), {
    ok: false,
    handle: 'alice',
    keys: [],
    reason: 'invalid-bases',
  });
});

test('profileKeys never produces a shared fallback key', () => {
  const alice = profileKeys('alice', ['xbs_queue']);
  const bob = profileKeys('bob', ['xbs_queue']);
  const unknown = profileKeys('', ['xbs_queue']);

  assert.deepEqual(alice.keys, ['xbs_queue::alice']);
  assert.deepEqual(bob.keys, ['xbs_queue::bob']);
  assert.deepEqual(unknown.keys, []);
  assert.equal(alice.keys[0] === bob.keys[0], false);
});

test('the exported vocabularies are frozen and complete', () => {
  assert.deepEqual([...STATUSES], ['active', 'paused', 'unknown']);
  assert.deepEqual([...LIMIT_FIELDS], ['posts', 'replies', 'follows']);
  assert.equal(Object.isFrozen(STATUSES), true);
  assert.equal(Object.isFrozen(LIMIT_FIELDS), true);
});
