'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../extension/dashboard/communities-model.js');

test('storeKeys scopes to lowercase handle and refuses junk', () => {
  assert.deepEqual(model.storeKeys('@WinnieGoonX'), {
    state: 'communities:winniegoonx',
    done: 'communities-done:winniegoonx',
  });
  assert.equal(model.storeKeys(''), null);
  assert.equal(model.storeKeys('bad handle'), null);
  assert.equal(model.storeKeys(null), null);
});

test('readState: missing is empty, corrupt is refused, valid parses', () => {
  const missing = model.readState(null, 'me');
  assert.equal(missing.ok, true);
  assert.equal(missing.reason, 'empty');
  assert.deepEqual(missing.state.collections, []);
  assert.equal(model.readState({ collections: 'nope' }, 'me').reason, model.CORRUPT);
  const valid = model.readState(
    {
      version: 1,
      handle: 'me',
      collections: [
        {
          name: 'Tech',
          communities: [
            { id: '123', name: 'Tech Talk', url: 'https://x.com/i/communities/123' },
          ],
        },
      ],
      sessions: { '1': 'Tech' },
    },
    'me'
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.state.collections.length, 1);
});

test('queueFromLibrary keeps live, unused posts and their links', () => {
  const out = model.queueFromLibrary({
    items: [
      { statusId: '101', url: 'https://x.com/me/status/101', availability: 'available', used: false },
      { statusId: '102', url: 'https://x.com/me/status/102', availability: 'available', used: true },
      { statusId: '103', url: 'https://x.com/me/status/103', availability: 'unavailable', used: false },
      { statusId: '104', url: 'https://x.com/me/status/104', availability: 'unknown', used: false },
      { statusId: 'bad', url: 'https://x.com/me/status/1', availability: 'available', used: false },
    ],
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.queue, [
    { id: '101', url: 'https://x.com/me/status/101' },
    { id: '104', url: 'https://x.com/me/status/104' },
  ]);
  assert.equal(model.queueFromLibrary({ items: 'nope' }).reason, model.INVALID_LIBRARY);
  assert.deepEqual(model.queueFromLibrary(null).queue, []);
});

test('summaries, rows, next session and session mapping read the state', () => {
  const state = {
    collections: [
      {
        name: 'Tech',
        communities: [{ id: '1', name: 'One', url: 'https://x.com/i/communities/1' }],
      },
      {
        name: 'Art',
        communities: [
          { id: '2', name: 'Two', url: 'https://x.com/i/communities/2' },
          { id: '3', name: 'Three', url: 'https://x.com/i/communities/3' },
        ],
      },
    ],
    sessions: { '1': 'Tech' },
  };
  assert.deepEqual(model.summarize(state), { collections: 2, communities: 3, sessions: 1 });
  assert.deepEqual(model.rows(state).map((r) => r.collection + ':' + r.id), ['Tech:1', 'Art:2', 'Art:3']);
  assert.equal(model.nextSession(state), 2);
  assert.equal(model.collectionForSession(state, 1), 'Tech');
  assert.equal(model.collectionForSession(state, 3), null);
});

test('all twelve sessions mapped has no next session', () => {
  const sessions = {};
  for (let n = 1; n <= 12; n += 1) sessions[String(n)] = 'Tech';
  assert.equal(model.nextSession({ collections: [], sessions }), null);
});

test('readState refuses an explicit version other than 1', () => {
  assert.equal(model.readState({ version: 2, collections: [] }, 'me').reason, model.CORRUPT);
  assert.equal(model.readState({ version: 1, collections: [] }, 'me').ok, true);
});
