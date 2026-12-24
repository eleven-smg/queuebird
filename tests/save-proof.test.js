'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const proof = require('../core/save-proof.js');
const cleanup = require('../core/cleanup.js');

const AT = Date.parse('2026-12-24T00:00:00.000Z');

test('verifySave checks library, then general queue, then harvested pool', () => {
  const pools = {
    library: ['111'],
    generalQueue: ['222'],
    harvested: ['333'],
  };
  assert.deepEqual(proof.verifySave('111', pools, { at: AT }), {
    verified: true,
    method: 'library',
    at: AT,
  });
  assert.deepEqual(proof.verifySave('222', pools, { at: AT }), {
    verified: true,
    method: 'general-queue',
    at: AT,
  });
  assert.deepEqual(proof.verifySave('333', pools, { at: AT }), {
    verified: true,
    method: 'harvested',
    at: AT,
  });
  // Library wins when the same id sits in more than one pool.
  assert.equal(
    proof.verifySave('111', { library: ['111'], generalQueue: ['111'], harvested: ['111'] }, { at: AT })
      .method,
    'library'
  );
});

test('an id in no pool is unverified and every pool proves nothing when empty', () => {
  assert.deepEqual(proof.verifySave('999', { library: ['111'] }, { at: AT }), {
    verified: false,
    reason: 'unverified',
  });
  assert.deepEqual(proof.verifySave('111', {}, { at: AT }), {
    verified: false,
    reason: 'unverified',
  });
  assert.deepEqual(proof.verifySave('111', { library: [], generalQueue: [], harvested: [] }, { at: AT }), {
    verified: false,
    reason: 'unverified',
  });
});

test('junk entries in a pool never create a proof', () => {
  const pools = {
    library: ['111', '  222  ', 42, null, {}, '333; DROP'],
    generalQueue: undefined,
    harvested: null,
  };
  assert.equal(proof.verifySave('111', pools, { at: AT }).verified, true);
  assert.equal(proof.verifySave('222', pools, { at: AT }).verified, true);
  assert.equal(proof.verifySave('42', pools, { at: AT }).verified, false);
  assert.equal(proof.verifySave('333', pools, { at: AT }).verified, false);
});

test('verifyBatch returns per-id proofs in order and keeps the proven shape', () => {
  const pools = { library: ['1'], generalQueue: ['2'], harvested: ['3'] };
  const batch = proof.verifyBatch(['3', '2', '1', '9'], pools, { at: AT });
  assert.equal(batch.ok, true);
  assert.deepEqual(batch.proofs, [
    { verified: true, method: 'harvested', at: AT },
    { verified: true, method: 'general-queue', at: AT },
    { verified: true, method: 'library', at: AT },
    { verified: false, reason: 'unverified' },
  ]);

  // The verified proofs are accepted by core/cleanup.js as save proofs.
  const plan = cleanup.createCleanupPlan({
    dryRun: true,
    items: batch.proofs.map((item, index) => ({
      id: String(index + 1),
      kind: 'unlike',
      proof: item.verified === true ? item : null,
    })),
  });
  assert.equal(plan.ok, true, plan.reason);
  assert.deepEqual(plan.plan.actions.map((action) => action.id), ['1', '2', '3']);
  assert.deepEqual(plan.plan.blocked.map((item) => item.id), ['4']);
});

test('at is required and never read from the clock', () => {
  const pools = { library: ['1'] };
  for (const options of [undefined, null, {}, { at: 'now' }, { at: -1 }, { at: 1.5 }]) {
    assert.equal(proof.verifySave('1', pools, options).reason, 'invalid-at', String(options));
    assert.equal(proof.verifyBatch(['1'], pools, options).reason, 'invalid-at', String(options));
  }
});

test('malformed pools, ids and options fail closed', () => {
  for (const pools of [undefined, null, [], 'pools', { library: 'nope' }, { harvested: {} }]) {
    assert.equal(proof.verifySave('1', pools, { at: AT }).reason, 'invalid-pools', String(pools));
  }
  assert.equal(
    proof.verifySave('1', { library: new Array(5001).fill('1') }, { at: AT }).reason,
    'invalid-pools'
  );
  assert.equal(proof.verifySave('', { library: [] }, { at: AT }).reason, 'invalid-id');
  assert.equal(proof.verifySave(123, { library: [] }, { at: AT }).reason, 'invalid-id');
  assert.equal(proof.verifyBatch('1', { library: [] }, { at: AT }).reason, 'invalid-ids');
  assert.equal(proof.verifySave('1', { library: [], generalQueue: 7 }, { at: AT }).reason, 'invalid-pools');
});

test('a duplicate or malformed id in a batch fails the whole call', () => {
  const pools = { library: ['1', '2'] };
  const duplicate = proof.verifyBatch(['1', '1'], pools, { at: AT });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, 'duplicate-id');
  assert.equal(duplicate.index, 1);

  const bad = proof.verifyBatch(['1', 7], pools, { at: AT });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'invalid-id');
  assert.equal(bad.index, 1);
});

test('the proof functions never mutate their input', () => {
  const pools = Object.freeze({
    library: Object.freeze(['1']),
    generalQueue: Object.freeze([]),
    harvested: Object.freeze(['2']),
  });
  const before = JSON.stringify(pools);
  const result = proof.verifyBatch(['1', '2'], pools, { at: AT });
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(pools), before);
  assert.equal(Object.isFrozen(result.proofs[0]), true);
});

test('module constants are exported', () => {
  assert.deepEqual(proof.POOL_NAMES, ['library', 'generalQueue', 'harvested']);
  assert.equal(proof.UNVERIFIED, 'unverified');
});
