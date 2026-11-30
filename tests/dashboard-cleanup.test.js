'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const cleanup = require('../core/cleanup.js');
const model = require('../extension/dashboard/cleanup-model.js');

test('parseScanText splits verified and unverified items', () => {
  const parsed = model.parseScanText(
    '1001,unlike,2026-11-20\n1002,unbookmark,\n1003,delete,1763683200000\n'
  );

  assert.equal(parsed.ok, true, parsed.reason);
  assert.equal(parsed.plan.dryRun, true);
  assert.equal(parsed.plan.total, 3);
  assert.deepEqual(
    parsed.plan.actions.map((item) => item.id),
    ['1001', '1003']
  );
  assert.deepEqual(
    parsed.plan.blocked.map((item) => item.id),
    ['1002']
  );
  assert.equal(parsed.plan.actions[0].proof.at, Date.parse('2026-11-20'));
  assert.equal(parsed.plan.actions[1].proof.at, 1763683200000);
});

test('blank input is empty, not a malformed plan', () => {
  for (const text of ['', '   ', '\n\n']) {
    const parsed = model.parseScanText(text);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.reason, 'empty');
    assert.equal(parsed.line, null);
  }
});

test('a malformed line fails the whole parse with its line number', () => {
  const parsed = model.parseScanText('1001,unlike,2026-11-20\n1002,unlike\n1003,delete,');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'invalid-line');
  assert.equal(parsed.line, 2);
  assert.equal(parsed.plan, null);
});

test('an unreadable proof date is named', () => {
  for (const proof of ['yesterday', '2026-13-40', '2026-11-20T25:00Z']) {
    const parsed = model.parseScanText(`1001,unlike,${proof}`);
    assert.equal(parsed.ok, false, proof);
    assert.equal(parsed.reason, 'invalid-proof');
    assert.equal(parsed.line, 1);
  }
});

test('core item errors keep their line number', () => {
  const kind = model.parseScanText('1001,like,2026-11-20');
  assert.equal(kind.ok, false);
  assert.equal(kind.reason, 'invalid-kind');
  assert.equal(kind.line, 1);

  const duplicate = model.parseScanText('1001,unlike,2026-11-20\n1001,delete,');
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, 'duplicate-id');
  assert.equal(duplicate.line, 2);
});

test('more than 500 items fails as a plan, not a partial preview', () => {
  const text = Array.from({ length: 501 }, (_, index) => `${index + 1},unlike,`).join('\n');
  const parsed = model.parseScanText(text);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'invalid-items');
});

test('buildCleanupState is a dry run with every entry pending', () => {
  const plan = model.parseScanText('1001,unlike,2026-11-20\n1002,delete,').plan;
  const state = model.buildCleanupState(plan);

  assert.equal(state.ok, true, state.reason);
  assert.equal(state.state, 'ok');
  assert.equal(state.mode, 'dry-run');
  assert.equal(state.actions.length, 1);
  assert.equal(state.blocked.length, 1);
  assert.deepEqual(state.counts, { pending: 1, done: 0, failed: 0, skipped: 0 });
  assert.deepEqual(state.removed, []);
  assert.deepEqual(state.retained, ['1001']);
  assert.equal(state.next.id, '1001');
  assert.deepEqual(state.audit, []);
});

test('a live plan without confirmation is refused', () => {
  const live = cleanup.createCleanupPlan({
    items: [{ id: '1001', kind: 'unlike', proof: { verified: true, at: 1 } }],
    dryRun: false,
  });
  const state = model.buildCleanupState(live.plan);

  assert.equal(state.ok, false);
  assert.equal(state.state, 'invalid');
  assert.equal(state.reason, 'confirmation-required');
});

test('previewScanText combines parsing and the dry-run state', () => {
  const preview = model.previewScanText('1001,unlike,2026-11-20');
  assert.equal(preview.ok, true, preview.reason);
  assert.equal(preview.mode, 'dry-run');
  assert.equal(preview.plan.total, 1);
  assert.equal(preview.next.id, '1001');
});

test('previewScanText returns the parse error without a plan', () => {
  const preview = model.previewScanText('1001,like,');
  assert.equal(preview.ok, false);
  assert.equal(preview.reason, 'invalid-kind');
  assert.equal(preview.line, 1);
});

test('parseProofAt and proofLabel are stable', () => {
  assert.equal(model.parseProofAt('2026-11-20'), Date.parse('2026-11-20'));
  assert.equal(model.parseProofAt('1763683200000'), 1763683200000);
  assert.equal(model.parseProofAt(''), null);
  assert.equal(model.parseProofAt('nope'), null);
  assert.equal(model.proofLabel({ verified: true, at: Date.parse('2026-11-20') }), '2026-11-20');
  assert.equal(model.proofLabel(null), 'unverified');
});

test('the model never mutates its input', () => {
  const text = '1001,unlike,2026-11-20';
  const plan = model.parseScanText(text).plan;
  const copy = JSON.parse(JSON.stringify(plan));
  model.buildCleanupState(plan);
  assert.deepEqual(plan, copy);
});
