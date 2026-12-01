'use strict';

/*
 * Parity tests against the real userscript.
 *
 * #88 phase 2 makes `src/x-bulk-scheduler.user.js` requireable under Node so
 * these tests exercise the shipped code instead of a re-implementation. The
 * userscript installs its own in-memory GM_* fallback and skips the DOM
 * bootstrap when `document` is absent; everything below runs against that
 * export surface.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const userscript = require('../src/x-bulk-scheduler.user.js');
const { parseStatusUrl } = require('../core/url.js');
const { spread } = require('../core/spread.js');

const root = path.resolve(__dirname, '..');

/**
 * Runs a snippet in a fresh Node process so the GM_* fallback is evaluated
 * against a known global environment. Prints are parsed from the last line.
 */
function inFreshProcess(source) {
  const output = execFileSync(process.execPath, ['-e', source], {
    cwd: root,
    encoding: 'utf8',
  });
  const lines = output.trim().split(/\r?\n/);
  return JSON.parse(lines[lines.length - 1]);
}

function ids(items) {
  return items.map((item) => item.id).sort();
}

function queuedItem(id, overrides) {
  return Object.assign(
    {
      id,
      url: `https://x.com/author${id}/status/${1000 + Number(id)}`,
      kind: 'link',
      media: 'video',
      state: 'queued',
      day: 0,
      session: 0,
      slot: 0,
      scheduledAt: null,
      source: 'parity',
      errors: [],
    },
    overrides
  );
}

test('the userscript imports without a DOM and exposes its internals', () => {
  assert.equal(typeof globalThis.document, 'undefined');
  for (const name of [
    'CONFIG',
    'store',
    'selfTest',
    'buildSchedule',
    'shuffleQueue',
    'spreadShuffleQueue',
    'spreadSameAuthor',
    'authorOf',
    'isSchedulable',
    'isPhotoItem',
    'buildSearchUrl',
    'buildUrl',
    'extractStatusId',
    'statusSummary',
    'scopedKey',
    'setAccount',
    'getAccount',
    'getGeneral',
    'setGeneral',
    'planCommunityPosts',
  ]) {
    assert.ok(name in userscript, `missing export: ${name}`);
  }
});

test('the in-panel self-test still passes 51/51 off-device', () => {
  const result = userscript.selfTest();

  assert.equal(result.total, 51);
  assert.equal(result.passed, 51);
  assert.deepEqual(result.failed, []);
});

test('dedupeQueue collapses ids and wrapper aliases without dropping malformed records', () => {
  const deduped = userscript.dedupeQueue([
    { id: '1' },
    { id: '1' },
    { id: '2', wrapperId: '3' },
    { id: '3' },
    { nope: true },
    { nope: true },
  ]);

  assert.deepEqual(deduped.map((item) => item.id || 'malformed'), ['1', '2', 'malformed', 'malformed']);
});

test('spreadOrder is deterministic, retains every record and rejects an invalid group size', () => {
  const pool = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));
  const first = userscript.spreadOrder(pool, 3, 7);
  const second = userscript.spreadOrder(pool, 3, 7);

  assert.equal(first.ok, true);
  assert.deepEqual(first.items.map((item) => item.id), second.items.map((item) => item.id));
  assert.deepEqual(
    new Set(first.items.map((item) => item.id)),
    new Set(pool.map((item) => item.id))
  );
  assert.equal(pool.map((item) => item.id).join(), 'a,b,c,d,e,f', 'input must not be reordered');
  assert.equal(userscript.spreadOrder(pool, 1, 7).ok, false);
});

test('a fresh process gets an in-memory GM_* fallback, not a DOM', () => {
  const result = inFreshProcess(`
    require('./src/x-bulk-scheduler.user.js');
    GM_setValue('probe', 'value');
    let network = 'no-throw';
    try { GM_xmlhttpRequest({}); } catch (error) { network = error.message; }
    console.log(JSON.stringify({
      roundTrip: GM_getValue('probe', 'fallback'),
      missing: GM_getValue('absent', 'fallback'),
      document: typeof document,
      network,
    }));
  `);

  assert.equal(result.roundTrip, 'value');
  assert.equal(result.missing, 'fallback');
  assert.equal(result.document, 'undefined');
  assert.match(result.network, /GM_xmlhttpRequest is unavailable/);
});

test('the fallback never replaces a GM_* global the environment provided', () => {
  const result = inFreshProcess(`
    const seen = [];
    globalThis.GM_setValue = (key, value) => { seen.push([key, value]); };
    require('./src/x-bulk-scheduler.user.js');
    GM_setValue('probe', '1');
    console.log(JSON.stringify({
      captured: seen.some(([key, value]) => key === 'probe' && value === '1'),
      getInstalled: typeof GM_getValue,
    }));
  `);

  assert.equal(result.captured, true);
  assert.equal(result.getInstalled, 'function');
});

test('extractStatusId agrees with the core URL parser', () => {
  const urls = [
    'https://x.com/alice/status/1234567890',
    'https://twitter.com/bob_2/status/42/video/1',
    'https://x.com/carol/status/9/photo/1',
  ];

  for (const url of urls) {
    const core = parseStatusUrl(url);
    assert.equal(core.ok, true, url);
    assert.equal(userscript.extractStatusId(url), core.id, url);
  }
  assert.equal(userscript.extractStatusId('https://x.com/alice'), null);
});

test('buildUrl produces URLs the core parser accepts', () => {
  const saved = userscript.CONFIG.appendVideoSuffix;
  try {
    userscript.CONFIG.appendVideoSuffix = true;

    const cases = [
      ['1234567890', 'alice', 'video'],
      ['42', 'bob_2', 'photo'],
      ['7', 'carol', null],
    ];
    for (const [id, author, media] of cases) {
      const url = userscript.buildUrl(id, author, media);
      const parsed = parseStatusUrl(url);
      assert.equal(parsed.ok, true, url);
      assert.equal(parsed.id, id);
      assert.equal(parsed.author, author);
      assert.equal(parsed.media, media);
    }

    userscript.CONFIG.appendVideoSuffix = false;
    assert.equal(userscript.buildUrl('5', 'dave', 'video'), 'https://x.com/dave/status/5');
  } finally {
    userscript.CONFIG.appendVideoSuffix = saved;
  }
});

test('isSchedulable follows the Mix Pics setting', () => {
  const saved = userscript.CONFIG.mixPictures;
  try {
    userscript.CONFIG.mixPictures = false;
    assert.equal(userscript.isPhotoItem({ media: 'photo' }), true);
    assert.equal(userscript.isSchedulable({ media: 'photo' }), false);
    assert.equal(userscript.isSchedulable({ media: 'video' }), true);

    userscript.CONFIG.mixPictures = true;
    assert.equal(userscript.isSchedulable({ media: 'photo' }), true);
  } finally {
    userscript.CONFIG.mixPictures = saved;
  }
});

test('spreadShuffleQueue keeps the pool intact and leaves parked items alone', () => {
  const saved = userscript.CONFIG.mixPictures;
  try {
    userscript.CONFIG.mixPictures = false;
    const pool = Array.from({ length: 12 }, (_, index) => queuedItem(index + 1));
    const posted = queuedItem(99, { state: 'posted' });
    const photo = queuedItem(98, { media: 'photo' });
    userscript.store.setQueue([...pool, posted, photo]);

    userscript.spreadShuffleQueue(3);
    const after = userscript.store.getQueue();

    // Nothing added, dropped or duplicated.
    assert.deepEqual(ids(after), ids([...pool, posted, photo]));
    // Parked and already-posted items keep their state.
    assert.equal(after.find((item) => item.id === 99).state, 'posted');
    assert.equal(after.find((item) => item.id === 98).state, 'queued');
    // A re-shuffle invalidates the stamped schedule for the pool.
    for (const item of after) {
      if (item.id === 99 || item.id === 98) continue;
      assert.equal(item.scheduledAt, null);
      assert.equal(item.day, 0);
      assert.equal(item.session, 0);
      assert.equal(item.slot, 0);
    }
  } finally {
    userscript.CONFIG.mixPictures = saved;
  }
});

test('spreadShuffleQueue floors the group size at 2', () => {
  const saved = userscript.CONFIG.mixPictures;
  try {
    userscript.CONFIG.mixPictures = false;
    const pool = Array.from({ length: 6 }, (_, index) => queuedItem(index + 1));
    userscript.store.setQueue(pool);

    assert.doesNotThrow(() => userscript.spreadShuffleQueue(1));
    assert.deepEqual(ids(userscript.store.getQueue()), ids(pool));
  } finally {
    userscript.CONFIG.mixPictures = saved;
  }
});

test('spreadShuffleQueue refuses a pool of fewer than two items', () => {
  const single = [queuedItem(1)];
  userscript.store.setQueue(single);

  assert.doesNotThrow(() => userscript.spreadShuffleQueue(3));
  assert.deepEqual(ids(userscript.store.getQueue()), ids(single));
});

test('spreadSameAuthor is a pure swap pass, never add or drop', () => {
  const input = [
    { id: 1, url: 'https://x.com/a/status/1' },
    { id: 2, url: 'https://x.com/a/status/2' },
    { id: 3, url: 'https://x.com/b/status/3' },
    { id: 4, url: 'https://x.com/c/status/4' },
  ];
  const copy = input.slice();

  userscript.spreadSameAuthor(input);

  assert.deepEqual(ids(input), ids(copy));
  assert.equal(input.length, copy.length);
  // The second item from author `a` is moved off the first one.
  assert.notEqual(userscript.authorOf(input[0]), userscript.authorOf(input[1]));
});

test('the userscript and core shufflers are both permutations of the input', () => {
  const items = Array.from({ length: 12 }, (_, index) => ({ id: index + 1 }));
  const before = items.map((item) => item.id);

  const core = spread(items, { groupSize: 3, seed: 20261129 });
  assert.equal(core.ok, true);
  assert.deepEqual(ids(core.items), ids(before.map((id) => ({ id }))));
  assert.equal(core.adjacentSameGroup, 0);
  // Core never mutates the caller's array.
  assert.deepEqual(items.map((item) => item.id), before);

  const saved = userscript.CONFIG.mixPictures;
  try {
    userscript.CONFIG.mixPictures = false;
    const pool = items.map((item) => queuedItem(item.id));
    userscript.store.setQueue(pool);
    userscript.spreadShuffleQueue(3);
    assert.deepEqual(ids(userscript.store.getQueue()), ids(pool));
  } finally {
    userscript.CONFIG.mixPictures = saved;
  }
});

test('authorOf agrees with the core parser on canonical URLs', () => {
  const urls = [
    'https://x.com/alice/status/1234567890',
    'https://twitter.com/bob_2/status/42/video/1',
    'https://x.com/carol/status/9/photo/1',
  ];

  for (const url of urls) {
    const parsed = parseStatusUrl(url);
    assert.equal(parsed.ok, true, url);
    assert.equal(userscript.authorOf({ url }), parsed.author, url);
  }

  // Items without a status URL fall back to their source label.
  assert.equal(userscript.authorOf({ url: '', source: 'bookmarks' }), 'bookmarks');
  assert.equal(userscript.authorOf({}), '');
});

test('untrusted article text never marks a post dead', () => {
  const fake = (text, video) => ({
    querySelector: (selector) => (video && /video/i.test(selector) ? {} : null),
    innerText: text,
  });

  assert.equal(userscript.isTombstone(fake('This post was deleted.', false)), false);
  assert.equal(userscript.isTombstone(fake('This post is unavailable', false)), false);
  assert.equal(userscript.isTombstone(fake('Account suspended', false)), false);
  assert.equal(userscript.isTombstone(fake('This post was deleted.', true)), false);
});

test('composer insertion never appends and requires real input', () => {
  const text = 'queuebird test post';
  const original = global.document;
  try {
    const makeBox = (value) => ({
      tagName: 'TEXTAREA',
      value,
      focus() {},
    });

    let calls = 0;
    const empty = makeBox('');
    global.document = { execCommand: (_cmd, _ui, data) => { calls += 1; empty.value = data; return true; } };
    assert.equal(userscript.insertIntoComposer(empty, text), true);
    assert.equal(empty.value, text);
    assert.equal(calls, 1);

    calls = 0;
    const same = makeBox(text);
    global.document = { execCommand: () => { calls += 1; return true; } };
    assert.equal(userscript.insertIntoComposer(same, text), true);
    assert.equal(calls, 0);

    calls = 0;
    const draft = makeBox('someone else wrote this');
    global.document = { execCommand: () => { calls += 1; return true; } };
    assert.equal(userscript.insertIntoComposer(draft, text), false);
    assert.equal(draft.value, 'someone else wrote this');
    assert.equal(calls, 0);

    const failing = makeBox('');
    global.document = { execCommand: () => false };
    assert.equal(userscript.insertIntoComposer(failing, text), false);
    assert.equal(failing.value, '');
  } finally {
    global.document = original;
  }
});
