'use strict';

/*
 * Integration tests for the userscript storage migration (#190).
 *
 * Each case runs in a fresh process because the shipped artifact installs its
 * GM_* fallback at load time. Supplying our own GM_* globals first lets us seed
 * an installed copy's legacy values, then require the real artifact and check
 * what it does with them.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function inFreshProcess(source) {
  const output = execFileSync(process.execPath, ['-e', source], {
    cwd: root,
    encoding: 'utf8',
  });
  const lines = output.trim().split(/\r?\n/);
  return JSON.parse(lines[lines.length - 1]);
}

const PRELUDE = `
  const store = new Map();
  globalThis.GM_getValue = (key, fallback) => store.has(key) ? store.get(key) : fallback;
  globalThis.GM_setValue = (key, value) => { store.set(key, value); };
`;

test('a legacy queue and posted set are imported once and left in place', () => {
  const result = inFreshProcess(`
    ${PRELUDE}
    store.set('xbs_account', 'alice');
    store.set('xbs_queue::alice', JSON.stringify([{ id: 'a', state: 'queued' }]));
    store.set('xbs_posted_ids::alice', JSON.stringify(['1']));
    const userscript = require('./src/x-bulk-scheduler.user.js');

    const migrated = JSON.parse(store.get('qb:queue::alice'));
    userscript.store.addPosted('2');
    userscript.store.setQueue([{ id: 'b', state: 'queued' }]);
    const after = JSON.parse(store.get('qb:queue::alice'));
    const posted = JSON.parse(store.get('qb:posted::alice'));
    const again = userscript.migrateStorage();

    console.log(JSON.stringify({
      queue: userscript.store.getQueue().map((item) => item.id),
      posted: [...userscript.store.getPosted()].sort(),
      migrated,
      after,
      postedEnvelope: posted,
      again: again.migrated,
      legacyQueue: store.get('xbs_queue::alice'),
      legacyPosted: store.get('xbs_posted_ids::alice'),
    }));
  `);

  assert.deepEqual(result.queue, ['b']);
  assert.deepEqual(result.posted, ['1', '2']);
  assert.deepEqual(result.migrated, { value: [{ id: 'a', state: 'queued' }], revision: 1 });
  assert.deepEqual(result.after, { value: [{ id: 'b', state: 'queued' }], revision: 2 });
  assert.deepEqual(result.postedEnvelope, { value: ['1', '2'], revision: 2 });
  assert.deepEqual(result.again, []);
  assert.equal(result.legacyQueue, JSON.stringify([{ id: 'a', state: 'queued' }]));
  assert.equal(result.legacyPosted, JSON.stringify(['1']));
});

test('switching accounts keeps the two v2 pools apart', () => {
  const result = inFreshProcess(`
    ${PRELUDE}
    store.set('xbs_account', 'alice');
    store.set('xbs_queue::alice', JSON.stringify([{ id: 'alice-only' }]));
    const userscript = require('./src/x-bulk-scheduler.user.js');

    userscript.setAccount('bob', false);
    userscript.store.setQueue([{ id: 'bob-only' }]);
    const bob = userscript.store.getQueue().map((item) => item.id);
    userscript.setAccount('alice', false);
    const alice = userscript.store.getQueue().map((item) => item.id);

    console.log(JSON.stringify({ alice, bob, account: userscript.getAccount() }));
  `);

  assert.deepEqual(result, { alice: ['alice-only'], bob: ['bob-only'], account: 'alice' });
});

test('a corrupt legacy value is preserved and no v2 key is created', () => {
  const result = inFreshProcess(`
    ${PRELUDE}
    store.set('xbs_account', 'alice');
    store.set('xbs_queue::alice', '{not json');
    const userscript = require('./src/x-bulk-scheduler.user.js');
    const migration = userscript.migrateStorage();

    console.log(JSON.stringify({
      queue: userscript.store.getQueue(),
      legacy: store.get('xbs_queue::alice'),
      v2: store.has('qb:queue::alice'),
      skipped: migration.skipped,
    }));
  `);

  assert.deepEqual(result.queue, []);
  assert.equal(result.legacy, '{not json');
  assert.equal(result.v2, false);
  assert.ok(result.skipped.some((row) => row.base === 'queue' && row.reason === 'unreadable'));
});
