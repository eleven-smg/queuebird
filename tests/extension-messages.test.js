'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { TYPES, REASONS, normalizeRequest } = require('../extension/src/messages.js');

test('ping, list and open need no payload', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.PING }), {
    ok: true,
    type: TYPES.PING,
  });
  assert.deepEqual(normalizeRequest({ type: TYPES.LIST }), {
    ok: true,
    type: TYPES.LIST,
  });
  assert.deepEqual(normalizeRequest({ type: TYPES.OPEN }), {
    ok: true,
    type: TYPES.OPEN,
  });
});

test('read requires a non-empty string key', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.READ, key: 'plan' }), {
    ok: true,
    type: TYPES.READ,
    key: 'plan',
  });
  for (const key of ['', 1, null, undefined, {}]) {
    assert.deepEqual(normalizeRequest({ type: TYPES.READ, key }), {
      ok: false,
      reason: REASONS.INVALID_KEY,
    });
  }
});

test('write requires a key and a defined value', () => {
  assert.deepEqual(
    normalizeRequest({ type: TYPES.WRITE, key: 'plan', value: { days: 2 } }),
    {
      ok: true,
      type: TYPES.WRITE,
      key: 'plan',
      value: { days: 2 },
      expectedRevision: undefined,
    }
  );
  assert.deepEqual(normalizeRequest({ type: TYPES.WRITE, key: 'plan' }), {
    ok: false,
    reason: REASONS.INVALID_VALUE,
  });
  assert.deepEqual(
    normalizeRequest({ type: TYPES.WRITE, key: 'plan', value: undefined }),
    { ok: false, reason: REASONS.INVALID_VALUE }
  );
});

test('write validates expectedRevision when present', () => {
  assert.deepEqual(
    normalizeRequest({
      type: TYPES.WRITE,
      key: 'plan',
      value: 1,
      expectedRevision: 4,
    }),
    {
      ok: true,
      type: TYPES.WRITE,
      key: 'plan',
      value: 1,
      expectedRevision: 4,
    }
  );
  for (const expectedRevision of [1.5, '4', NaN, true]) {
    assert.deepEqual(
      normalizeRequest({ type: TYPES.WRITE, key: 'plan', value: 1, expectedRevision }),
      { ok: false, reason: REASONS.INVALID_EXPECTED_REVISION }
    );
  }
  assert.deepEqual(
    normalizeRequest({
      type: TYPES.WRITE,
      key: 'plan',
      value: 1,
      expectedRevision: null,
    }),
    { ok: true, type: TYPES.WRITE, key: 'plan', value: 1, expectedRevision: null }
  );
});

test('unknown types and non-object messages are rejected without throwing', () => {
  for (const message of [null, undefined, 1, 'ping', [], true]) {
    assert.deepEqual(normalizeRequest(message), {
      ok: false,
      reason: REASONS.INVALID_MESSAGE,
    });
  }
  assert.deepEqual(normalizeRequest({ type: 'queuebird:nope' }), {
    ok: false,
    reason: REASONS.UNKNOWN_MESSAGE,
  });
  assert.deepEqual(normalizeRequest({ type: 7 }), {
    ok: false,
    reason: REASONS.INVALID_MESSAGE,
  });
});

test('hostile getters fail closed', () => {
  const hostile = {
    get type() {
      throw new Error('nope');
    },
  };
  assert.deepEqual(normalizeRequest(hostile), {
    ok: false,
    reason: REASONS.INVALID_MESSAGE,
  });
});

test('extra fields are dropped from the normalized request', () => {
  const request = normalizeRequest({
    type: TYPES.READ,
    key: 'plan',
    __proto__: { polluted: true },
    extra: 'ignored',
  });
  assert.deepEqual(request, { ok: true, type: TYPES.READ, key: 'plan' });
});

test('publish requests default to dry run and carry a complete payload', () => {
  const base = {
    type: TYPES.PUBLISH,
    text: 'A queued post',
    link: 'https://x.com/example/status/1001',
    at: 1796145480000,
    handle: 'alice',
    timezone: 'UTC',
  };

  assert.deepEqual(normalizeRequest(base), {
    ok: true,
    type: TYPES.PUBLISH,
    text: 'A queued post',
    link: 'https://x.com/example/status/1001',
    at: 1796145480000,
    handle: 'alice',
    timezone: 'UTC',
    dryRun: true,
    confirm: '',
  });

  assert.deepEqual(normalizeRequest({ ...base, dryRun: false, confirm: 'publish @alice' }), {
    ok: true,
    type: TYPES.PUBLISH,
    text: 'A queued post',
    link: 'https://x.com/example/status/1001',
    at: 1796145480000,
    handle: 'alice',
    timezone: 'UTC',
    dryRun: false,
    confirm: 'publish @alice',
  });
});

test('a live publish without a confirmation is refused', () => {
  const base = {
    type: TYPES.PUBLISH,
    text: 'A queued post',
    link: 'https://x.com/example/status/1001',
    at: 1796145480000,
    handle: 'alice',
    timezone: 'UTC',
    dryRun: false,
  };
  assert.deepEqual(normalizeRequest(base), {
    ok: false,
    reason: REASONS.INVALID_CONFIRM,
  });
});

test('publish requests reject malformed fields without throwing', () => {
  const base = {
    type: TYPES.PUBLISH,
    text: 'A queued post',
    link: 'https://x.com/example/status/1001',
    at: 1796145480000,
    handle: 'alice',
    timezone: 'UTC',
  };
  for (const patch of [
    { text: '' },
    { text: 42 },
    { link: '' },
    { at: -1 },
    { at: 1.5 },
    { handle: '' },
    { timezone: '' },
    { dryRun: 'yes' },
    { confirm: 42 },
  ]) {
    assert.equal(
      normalizeRequest({ ...base, ...patch }).reason,
      REASONS.INVALID_VALUE,
      JSON.stringify(patch)
    );
  }
});

test('harvest requests carry an optional bounded limit', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.HARVEST }), {
    ok: true,
    type: TYPES.HARVEST,
    limit: undefined,
  });
  assert.deepEqual(normalizeRequest({ type: TYPES.HARVEST, limit: 50 }), {
    ok: true,
    type: TYPES.HARVEST,
    limit: 50,
  });
  for (const limit of [0, 201, 1.5, '50']) {
    assert.equal(
      normalizeRequest({ type: TYPES.HARVEST, limit }).reason,
      REASONS.INVALID_VALUE
    );
  }
});

test('harvest requests can ask for scrolling and pass known ids', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.HARVEST, scroll: true }), {
    ok: true,
    type: TYPES.HARVEST,
    limit: undefined,
    scroll: true,
  });
  assert.deepEqual(normalizeRequest({ type: TYPES.HARVEST, anyPage: true }), {
    ok: true,
    type: TYPES.HARVEST,
    limit: undefined,
    anyPage: true,
  });
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST, anyPage: 'yes' }).reason,
    REASONS.INVALID_VALUE
  );
  assert.deepEqual(
    normalizeRequest({ type: TYPES.HARVEST, knownIds: ['100', '200'] }),
    {
      ok: true,
      type: TYPES.HARVEST,
      limit: undefined,
      knownIds: ['100', '200'],
    }
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST, scroll: 'yes' }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST, knownIds: 'nope' }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST, knownIds: [''] }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST, knownIds: [1] }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST, knownIds: new Array(5001).fill('1') }).reason,
    REASONS.INVALID_VALUE
  );
});

test('harvest requests accept a strict photos flag for the parked photo pool', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.HARVEST, photos: true }), {
    ok: true,
    type: TYPES.HARVEST,
    limit: undefined,
    photos: true,
  });
  assert.deepEqual(normalizeRequest({ type: TYPES.HARVEST, photos: false }), {
    ok: true,
    type: TYPES.HARVEST,
    limit: undefined,
    photos: false,
  });
  // Omitting the flag keeps the old shape: no `photos` key at all.
  assert.equal('photos' in normalizeRequest({ type: TYPES.HARVEST }), false);
  for (const photos of ['yes', 1, 0, null, {}]) {
    assert.equal(
      normalizeRequest({ type: TYPES.HARVEST, photos }).reason,
      REASONS.INVALID_VALUE,
      JSON.stringify(photos)
    );
  }
});

test('harvest cleanup requests are strictly validated because they click', () => {
  assert.deepEqual(
    normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['111', '222'] }),
    { ok: true, type: TYPES.HARVEST_CLEANUP, statusIds: ['111', '222'] }
  );
  assert.deepEqual(
    normalizeRequest({
      type: TYPES.HARVEST_CLEANUP,
      statusIds: ['111'],
      unlike: true,
      unbookmark: false,
      dryRun: true,
    }),
    {
      ok: true,
      type: TYPES.HARVEST_CLEANUP,
      statusIds: ['111'],
      unlike: true,
      unbookmark: false,
      dryRun: true,
    }
  );
  // Missing ids, bad shapes and non-numeric ids are refused.
  assert.equal(normalizeRequest({ type: TYPES.HARVEST_CLEANUP }).reason, REASONS.INVALID_VALUE);
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: 'nope' }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: [111] }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['abc'] }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['1; DROP'] }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: new Array(201).fill('1') }).reason,
    REASONS.INVALID_VALUE
  );
  // A flag that is not a real boolean never reaches the content script.
  for (const value of ['yes', 1, null, {}]) {
    assert.equal(
      normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['1'], unlike: value }).reason,
      REASONS.INVALID_VALUE
    );
    assert.equal(
      normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['1'], unbookmark: value }).reason,
      REASONS.INVALID_VALUE
    );
    assert.equal(
      normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['1'], dryRun: value }).reason,
      REASONS.INVALID_VALUE
    );
  }
});

test('harvest cleanup accepts an optional bounded paceMs', () => {
  assert.deepEqual(
    normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['111'], paceMs: 1800 }),
    { ok: true, type: TYPES.HARVEST_CLEANUP, statusIds: ['111'], paceMs: 1800 }
  );
  for (const paceMs of [299, 10001, 1.5, '1800', NaN, -1, null]) {
    assert.equal(
      normalizeRequest({ type: TYPES.HARVEST_CLEANUP, statusIds: ['111'], paceMs }).reason,
      REASONS.INVALID_VALUE,
      String(paceMs)
    );
  }
});

test('cleanup scan requests are read-only and bounded', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.CLEANUP_SCAN }), {
    ok: true,
    type: TYPES.CLEANUP_SCAN,
  });
  assert.deepEqual(normalizeRequest({ type: TYPES.CLEANUP_SCAN, limit: 200, scroll: false }), {
    ok: true,
    type: TYPES.CLEANUP_SCAN,
    limit: 200,
    scroll: false,
  });
  for (const limit of [0, 201, 1.5, '50', NaN]) {
    assert.equal(
      normalizeRequest({ type: TYPES.CLEANUP_SCAN, limit }).reason,
      REASONS.INVALID_VALUE,
      String(limit)
    );
  }
  for (const scroll of ['yes', 1, null]) {
    assert.equal(
      normalizeRequest({ type: TYPES.CLEANUP_SCAN, scroll }).reason,
      REASONS.INVALID_VALUE,
      String(scroll)
    );
  }
});

test('harvest requests carry the cleanup opt-in flags', () => {
  assert.deepEqual(
    normalizeRequest({ type: TYPES.HARVEST, unlike: true, unbookmark: false, dryRun: true }),
    {
      ok: true,
      type: TYPES.HARVEST,
      limit: undefined,
      unlike: true,
      unbookmark: false,
      dryRun: true,
    }
  );
  for (const value of ['yes', 1, null]) {
    assert.equal(
      normalizeRequest({ type: TYPES.HARVEST, unlike: value }).reason,
      REASONS.INVALID_VALUE
    );
  }
});

test('like/save requests require a confirm flag, a handle and one action', () => {
  const valid = {
    type: TYPES.LIKE,
    count: 25,
    like: true,
    bookmark: false,
    handle: 'winniegoonx',
    confirm: true,
    rails: true,
  };
  assert.deepEqual(normalizeRequest(valid), {
    ok: true,
    type: TYPES.LIKE,
    count: 25,
    like: true,
    bookmark: false,
    handle: 'winniegoonx',
    confirm: true,
    rails: true,
  });

  const withoutConfirm = { ...valid, confirm: false };
  assert.equal(normalizeRequest(withoutConfirm).reason, REASONS.INVALID_CONFIRM);
  assert.equal(normalizeRequest({ ...valid, confirm: 'yes' }).reason, REASONS.INVALID_CONFIRM);

  for (const count of [0, -1, 1.5, '25', 100001]) {
    assert.equal(
      normalizeRequest({ ...valid, count }).reason,
      REASONS.INVALID_VALUE,
      String(count)
    );
  }

  assert.equal(
    normalizeRequest({ ...valid, like: false, bookmark: false }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(normalizeRequest({ ...valid, like: 'yes' }).reason, REASONS.INVALID_VALUE);
  assert.equal(
    normalizeRequest({ ...valid, handle: '' }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(normalizeRequest({ ...valid, rails: 'no' }).reason, REASONS.INVALID_VALUE);

  assert.deepEqual(normalizeRequest({ type: TYPES.LIKE_STOP }), {
    ok: true,
    type: TYPES.LIKE_STOP,
  });
});

test('post-now requests carry the text, handle and confirmation', () => {
  const valid = {
    type: TYPES.POST_NOW,
    text: 'caption\nhttps://x.com/i/status/123',
    handle: 'winniegoonx',
    confirm: 'post-now @winniegoonx',
  };
  assert.deepEqual(normalizeRequest(valid), {
    ok: true,
    type: TYPES.POST_NOW,
    text: valid.text,
    handle: valid.handle,
    confirm: valid.confirm,
  });
  assert.equal(normalizeRequest({ ...valid, confirm: '' }).reason, REASONS.INVALID_CONFIRM);
  assert.equal(normalizeRequest({ ...valid, text: '' }).reason, REASONS.INVALID_VALUE);
  assert.equal(normalizeRequest({ ...valid, text: 42 }).reason, REASONS.INVALID_VALUE);
  assert.equal(normalizeRequest({ ...valid, handle: '' }).reason, REASONS.INVALID_VALUE);
  assert.deepEqual(normalizeRequest({ type: TYPES.POST_NOW_STOP }), {
    ok: true,
    type: TYPES.POST_NOW_STOP,
  });
});

test('DM scan needs no payload', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.DM_SCAN }), {
    ok: true,
    type: TYPES.DM_SCAN,
  });
});

test('DM reply requires messageId, text, handle and confirmation', () => {
  const valid = {
    type: TYPES.DM_REPLY,
    messageId: '1234567890123456789',
    text: 'Thanks for reaching out! [automated]',
    handle: 'alice',
    confirm: 'dm-reply @alice',
  };
  assert.deepEqual(normalizeRequest(valid), {
    ok: true,
    type: TYPES.DM_REPLY,
    messageId: valid.messageId,
    text: valid.text,
    handle: valid.handle,
    confirm: valid.confirm,
  });
  assert.equal(normalizeRequest({ ...valid, confirm: '' }).reason, REASONS.INVALID_CONFIRM);
  assert.equal(normalizeRequest({ ...valid, messageId: '' }).reason, REASONS.INVALID_VALUE);
  assert.equal(normalizeRequest({ ...valid, messageId: 42 }).reason, REASONS.INVALID_VALUE);
  assert.equal(normalizeRequest({ ...valid, text: '' }).reason, REASONS.INVALID_VALUE);
  assert.equal(normalizeRequest({ ...valid, text: 42 }).reason, REASONS.INVALID_VALUE);
  assert.equal(normalizeRequest({ ...valid, handle: '' }).reason, REASONS.INVALID_VALUE);
});

test('DM stop needs no payload', () => {
  assert.deepEqual(normalizeRequest({ type: TYPES.DM_STOP }), {
    ok: true,
    type: TYPES.DM_STOP,
  });
});
