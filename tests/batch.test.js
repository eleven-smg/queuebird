'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const batch = require('../core/batch.js');

function slots(count) {
  const base = 1767225600000; // 2026-01-01T00:00:00Z
  return Array.from({ length: count }, (_, index) => ({
    statusId: String(1000 + index),
    at: base + index * 60000,
  }));
}

test('createBatch copies plan slots into pending items', () => {
  const result = batch.createBatch({ slots: slots(3) });
  assert.equal(result.ok, true);
  assert.equal(result.items.length, 3);
  assert.equal(result.items[0].state, 'pending');
  assert.equal(result.items[0].statusId, '1000');
  assert.equal(result.stopped, false);
  assert.equal(result.reason, 'ok');
});

test('createBatch refuses malformed slots without throwing', () => {
  assert.equal(batch.createBatch(null).reason, batch.INVALID_SLOTS);
  assert.equal(batch.createBatch({ slots: 'nope' }).reason, batch.INVALID_SLOTS);
  assert.equal(batch.createBatch({ slots: [null] }).reason, batch.INVALID_SLOT);
  assert.equal(batch.createBatch({ slots: [{ statusId: ' ', at: 1 }] }).reason, batch.INVALID_STATUS_ID);
  assert.equal(batch.createBatch({ slots: [{ statusId: '1', at: 0 }] }).reason, batch.INVALID_AT);
  assert.equal(batch.createBatch({ slots: [{ statusId: '1', at: NaN }] }).reason, batch.INVALID_AT);
});

test('createBatch refuses duplicate status ids', () => {
  const result = batch.createBatch({
    slots: [
      { statusId: '1', at: 1000 },
      { statusId: ' 1 ', at: 2000 },
    ],
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, batch.DUPLICATE_STATUS_ID);
});

test('createBatch validates an optional run limit', () => {
  assert.equal(batch.createBatch({ slots: slots(2), limit: 0 }).reason, batch.INVALID_LIMIT);
  assert.equal(batch.createBatch({ slots: slots(2), limit: 1.5 }).reason, batch.INVALID_LIMIT);
  assert.equal(batch.createBatch({ slots: slots(2), limit: 1 }).ok, true);
});

test('next returns the first pending item and then null when stopped', () => {
  let run = batch.createBatch({ slots: slots(2) }).items;
  run = { ok: true, items: run, stopped: false, limit: null };
  assert.equal(batch.next(run).statusId, '1000');
  assert.equal(batch.next(batch.stop(run)), null);
});

test('attempt moves exactly one item to submitted and records the clock', () => {
  const created = batch.createBatch({ slots: slots(2) });
  const first = batch.attempt(created, '1000', 1767225660000);
  assert.equal(first.ok, true);
  assert.equal(first.batch.items[0].state, 'submitted');
  assert.equal(first.batch.items[0].attemptedAt, 1767225660000);
  assert.equal(first.batch.items[1].state, 'pending');
  assert.equal(created.items[0].state, 'pending', 'input must not be mutated');
});

test('a submitted item can never be attempted again', () => {
  const created = batch.createBatch({ slots: slots(1) });
  const first = batch.attempt(created, '1000', 1767225660000);
  const again = batch.attempt(first.batch, '1000', 1767225720000);
  assert.equal(again.ok, false);
  assert.equal(again.reason, batch.INVALID_STATE);
});

test('attempt refuses an unknown id, a bad clock and a stopped batch', () => {
  const created = batch.createBatch({ slots: slots(1) });
  assert.equal(batch.attempt(created, 'nope', 1767225660000).reason, batch.NOT_FOUND);
  assert.equal(batch.attempt(created, '1000', 0).reason, batch.INVALID_AT);
  assert.equal(batch.attempt(batch.stop(created), '1000', 1767225660000).reason, batch.STOPPED);
});

test('the run limit stops new attempts but keeps the tail pending', () => {
  const created = batch.createBatch({ slots: slots(3), limit: 1 });
  const first = batch.attempt(created, '1000', 1767225660000);
  assert.equal(batch.next(first.batch), null);
  assert.equal(batch.summary(first.batch).pending, 2);
  const second = batch.attempt(first.batch, '1001', 1767225720000);
  assert.equal(second.ok, false);
  assert.equal(second.reason, batch.INVALID_STATE);
});

test('verify is only reachable from submitted', () => {
  const created = batch.createBatch({ slots: slots(1) });
  assert.equal(batch.verify(created, '1000').reason, batch.INVALID_STATE);
  const submitted = batch.attempt(created, '1000', 1767225660000).batch;
  const verified = batch.verify(submitted, '1000');
  assert.equal(verified.ok, true);
  assert.equal(verified.batch.items[0].state, 'verified');
  assert.equal(batch.verify(verified.batch, '1000').reason, batch.INVALID_STATE);
});

test('fail records a reason and refuses a verified item', () => {
  const created = batch.createBatch({ slots: slots(1) });
  const failed = batch.fail(created, '1000', 'composer-mismatch');
  assert.equal(failed.ok, true);
  assert.equal(failed.batch.items[0].state, 'failed');
  assert.equal(failed.batch.items[0].reason, 'composer-mismatch');

  const submitted = batch.attempt(created, '1000', 1767225660000).batch;
  const verified = batch.verify(submitted, '1000').batch;
  assert.equal(batch.fail(verified, '1000', 'late').reason, batch.INVALID_STATE);
});

test('summary and uncertain expose the items that need a human check', () => {
  const created = batch.createBatch({ slots: slots(3) });
  let run = batch.attempt(created, '1000', 1767225660000).batch;
  run = batch.verify(run, '1000').batch;
  run = batch.attempt(run, '1001', 1767225720000).batch;
  run = batch.fail(run, '1002', 'no-tab').batch;

  const counts = batch.summary(run);
  assert.deepEqual(counts, {
    total: 3,
    pending: 0,
    submitted: 1,
    verified: 1,
    failed: 1,
    stopped: false,
  });

  const open = batch.uncertain(run);
  assert.equal(open.length, 1);
  assert.equal(open[0].statusId, '1001');
});

test('stop is idempotent and keeps state', () => {
  const created = batch.createBatch({ slots: slots(2) });
  const stopped = batch.stop(batch.stop(created));
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.items.length, 2);
  assert.equal(batch.summary(stopped).total, 2);
  assert.equal(batch.summary(stopped).stopped, true);
});

test('invalid batches are handled without throwing', () => {
  assert.equal(batch.next(null), null);
  assert.deepEqual(batch.uncertain(undefined), []);
  assert.equal(batch.summary(null).total, 0);
  assert.equal(batch.attempt(null, '1', 1).reason, batch.INVALID_BATCH);
  assert.equal(batch.verify(null, '1').reason, batch.INVALID_BATCH);
  assert.equal(batch.fail(null, '1', 'x').reason, batch.INVALID_BATCH);
});
