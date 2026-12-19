'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const communities = require('../core/communities.js');

const ID_A = '1493446837214187523';
const ID_B = '1588123456789012345';

function stateWith(collections, sessions) {
  return { version: 1, handle: 'me', collections: collections || [], sessions: sessions || {} };
}

function collection(name, ids) {
  return {
    name,
    communities: ids.map((id) => ({ id, name: 'C' + id.slice(-2), url: 'https://x.com/i/communities/' + id })),
  };
}

test('community ids normalize from bare id, path and full URL', () => {
  assert.equal(communities.normalizeCommunity(ID_A).id, ID_A);
  assert.equal(communities.normalizeCommunity('/i/communities/' + ID_A).id, ID_A);
  assert.equal(communities.normalizeCommunity('x.com/i/communities/' + ID_A).id, ID_A);
  assert.equal(
    communities.normalizeCommunity('https://x.com/someone/communities/' + ID_A).id,
    ID_A
  );
  assert.equal(
    communities.normalizeCommunity('https://twitter.com/i/communities/' + ID_A + '?ref=share').id,
    ID_A
  );
  const out = communities.normalizeCommunity({ id: 12345 });
  assert.equal(out.id, '12345', 'small numeric ids survive a JSON round-trip');
  assert.equal(out.url, 'https://x.com/i/communities/12345');
  assert.equal(
    communities.normalizeCommunity({ id: Number(ID_A) }),
    null,
    'a 19-digit id is not a safe JS integer; precision loss is refused'
  );
});

test('bad community values are refused', () => {
  for (const bad of ['', '   ', 'not-a-community', 'https://x.com/home', 42.5, null, {}, [], ID_A + 'x']) {
    assert.equal(communities.normalizeCommunity(bad), null, String(bad));
  }
  assert.equal(communities.normalizeCommunity({ id: ID_A, name: 'x'.repeat(61) }), null);
});

test('parseState refuses duplicates, too many collections and unknown sessions', () => {
  assert.equal(communities.parseState(null).ok, true);
  assert.equal(communities.parseState('nope').ok, false);
  const dup = stateWith([collection('Tech', [ID_A]), collection('tech', [ID_B])]);
  assert.equal(communities.parseState(dup).reason, communities.DUPLICATE);
  const many = stateWith(['A', 'B', 'C', 'D', 'E', 'F'].map((n) => collection(n, [ID_A])));
  assert.equal(communities.parseState(many).reason, communities.TOO_MANY_COLLECTIONS);
  const unknown = stateWith([collection('Tech', [ID_A])], { '1': 'Art' });
  assert.equal(communities.parseState(unknown).reason, communities.UNKNOWN_COLLECTION);
  const badSession = stateWith([collection('Tech', [ID_A])], { '13': 'Tech' });
  assert.equal(communities.parseState(badSession).reason, communities.INVALID_SESSION);
  const dupCommunity = stateWith([collection('Tech', [ID_A, ID_A])]);
  assert.equal(communities.parseState(dupCommunity).reason, communities.DUPLICATE);
});

test('collections add, dedupe and remove without mutating the input', () => {
  let state = communities.emptyState('Me');
  const snapshot = JSON.stringify(state);
  let out = communities.addCollection(state, collection('Tech', [ID_A]));
  assert.equal(out.ok, true);
  assert.equal(JSON.stringify(state), snapshot, 'input is untouched');
  state = out.state;
  out = communities.addCollection(state, collection('tech', [ID_B]));
  assert.equal(out.ok, false);
  assert.equal(out.reason, communities.DUPLICATE);
  out = communities.addCollection(state, collection('Art', [ID_B]));
  state = out.state;
  assert.equal(state.collections.length, 2);
  out = communities.removeCollection(state, 'TECH');
  assert.equal(out.removed, true);
  assert.deepEqual(out.state.collections.map((c) => c.name), ['Art']);
});

test('five collections is the ceiling', () => {
  let state = communities.emptyState('me');
  for (const name of ['A', 'B', 'C', 'D', 'E']) {
    const out = communities.addCollection(state, collection(name, [ID_A]));
    assert.equal(out.ok, true, name);
    state = out.state;
  }
  const sixth = communities.addCollection(state, collection('F', [ID_A]));
  assert.equal(sixth.ok, false);
  assert.equal(sixth.reason, communities.TOO_MANY_COLLECTIONS);
});

test('communities add, dedupe and remove inside a collection', () => {
  let state = communities.addCollection(
    communities.emptyState('me'),
    collection('Tech', [ID_A])
  ).state;
  let out = communities.addCommunity(state, 'Tech', ID_B);
  assert.equal(out.ok, true);
  state = out.state;
  assert.equal(state.collections[0].communities.length, 2);
  out = communities.addCommunity(state, 'Tech', ID_B);
  assert.equal(out.reason, communities.DUPLICATE);
  out = communities.addCommunity(state, 'Nope', ID_B);
  assert.equal(out.reason, communities.UNKNOWN_COLLECTION);
  out = communities.removeCommunity(state, 'Tech', ID_A);
  assert.equal(out.removed, true);
  assert.deepEqual(out.state.collections[0].communities.map((c) => c.id), [ID_B]);
});

test('session mapping only accepts a real collection and can be cleared', () => {
  let state = communities.addCollection(
    communities.emptyState('me'),
    collection('Tech', [ID_A])
  ).state;
  let out = communities.setSession(state, 1, 'Tech');
  assert.equal(out.ok, true);
  assert.equal(out.state.sessions['1'], 'Tech');
  state = out.state;
  out = communities.setSession(state, 2, 'Missing');
  assert.equal(out.reason, communities.UNKNOWN_COLLECTION);
  out = communities.setSession(state, 13, 'Tech');
  assert.equal(out.reason, communities.INVALID_SESSION);
  out = communities.setSession(state, 1, '');
  assert.equal(out.ok, true);
  assert.deepEqual(out.state.sessions, {});
});

test('buildPlan spreads the queue and caps per community', () => {
  const state = stateWith(
    [collection('Tech', [ID_A, ID_B])],
    { '1': 'Tech' }
  );
  const queue = ['101', '102', '103', '104', '105'];
  const out = communities.buildPlan({ state, session: 1, queue, perCommunity: 2 });
  assert.equal(out.ok, true);
  assert.equal(out.communities, 2);
  assert.equal(out.plan.length, 4);
  const first = out.plan.filter((p) => p.communityId === ID_A).map((p) => p.id);
  const second = out.plan.filter((p) => p.communityId === ID_B).map((p) => p.id);
  assert.deepEqual(first, ['101', '102']);
  assert.deepEqual(second, ['103', '104'], 'the second community starts further down the queue');
  assert.equal(out.plan[0].communityUrl, 'https://x.com/i/communities/' + ID_A);
});

test('buildPlan skips links already posted to that community', () => {
  const state = stateWith([collection('Tech', [ID_A, ID_B])], { '1': 'Tech' });
  const out = communities.buildPlan({
    state,
    session: 1,
    queue: ['101', '102', '103'],
    perCommunity: 3,
    done: { [ID_A]: ['101'] },
  });
  assert.equal(out.ok, true);
  const forA = out.plan.filter((p) => p.communityId === ID_A).map((p) => p.id);
  const forB = out.plan.filter((p) => p.communityId === ID_B).map((p) => p.id);
  assert.deepEqual(forA, ['102', '103']);
  assert.deepEqual(forB, ['101', '102', '103']);
});

test('buildPlan refuses bad input with a reason', () => {
  const state = stateWith([collection('Tech', [ID_A])], {});
  const mapped = stateWith([collection('Tech', [ID_A])], { '1': 'Tech' });
  assert.equal(
    communities.buildPlan({ state, session: 1, queue: ['101'] }).reason,
    communities.UNKNOWN_COLLECTION
  );
  assert.equal(
    communities.buildPlan({ state: mapped, session: 0, queue: ['101'] }).reason,
    communities.INVALID_SESSION
  );
  assert.equal(
    communities.buildPlan({ state: mapped, session: 1, queue: [] }).reason,
    communities.EMPTY_QUEUE
  );
  assert.equal(
    communities.buildPlan({ state: mapped, session: 1, queue: ['not-an-id'] }).reason,
    communities.INVALID_QUEUE
  );
  assert.equal(
    communities.buildPlan({ state: mapped, session: 1, queue: ['101'], perCommunity: 99 }).reason,
    communities.INVALID_COUNT
  );
  const empty = stateWith([collection('Tech', [])], { '1': 'Tech' });
  assert.equal(
    communities.buildPlan({ state: empty, session: 1, queue: ['101'] }).reason,
    communities.EMPTY_COLLECTION
  );
});

test('buildPlan dedupes the queue and accepts records with links', () => {
  const state = stateWith([collection('Tech', [ID_A])], { '1': 'Tech' });
  const out = communities.buildPlan({
    state,
    session: 1,
    queue: [{ id: '101', url: 'https://x.com/i/status/101' }, '101', { id: '102' }],
    perCommunity: 5,
  });
  assert.equal(out.plan.length, 2);
  assert.equal(out.plan[0].link, 'https://x.com/i/status/101');
  assert.equal(out.plan[1].link, null);
});

test('markDone records ids once per community and never mutates', () => {
  const plan = [
    { communityId: ID_A, id: '101' },
    { communityId: ID_A, id: '101' },
    { communityId: ID_B, id: '101' },
  ];
  const done = { [ID_A]: ['100'] };
  const next = communities.markDone(done, plan);
  assert.deepEqual(next[ID_A], ['100', '101']);
  assert.deepEqual(next[ID_B], ['101']);
  assert.deepEqual(done, { [ID_A]: ['100'] }, 'input is untouched');
  assert.equal(communities.markDone({}, [{ communityId: 'bad', id: '101' }]), null);
});

test('a full round-trip survives JSON storage', () => {
  let state = communities.emptyState('me');
  state = communities.addCollection(state, collection('Tech', [ID_A, ID_B])).state;
  state = communities.setSession(state, 1, 'Tech').state;
  const stored = JSON.parse(JSON.stringify(state));
  const parsed = communities.parseState(stored);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.state, state);
});
