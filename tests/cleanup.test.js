'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createCleanupPlan,
  createCleanupLedger,
  recordCleanupResult,
  cleanupSummary,
  nextCleanupAction,
  authorizeCleanup,
  cleanupAuditEntries,
  KINDS,
} = require('../core/cleanup.js');
const { createLog, appendEntry } = require('../core/log.js');

function proof(at, method) {
  return method === undefined ? { verified: true, at } : { verified: true, at, method };
}

function item(id, kind, at) {
  return { id, kind, proof: proof(at === undefined ? 1000 : at) };
}

function planOf(items, extra) {
  const result = createCleanupPlan({ items, ...extra });
  assert.equal(result.ok, true, `${result.reason} ${result.index}`);
  return result.plan;
}

function ledgerOf(plan) {
  const result = createCleanupLedger(plan);
  assert.equal(result.ok, true, result.reason);
  return result.ledger;
}

function record(ledger, id, status, extra) {
  const result = recordCleanupResult(ledger, {
    id,
    status,
    at: 2000,
    ...extra,
  });
  assert.equal(result.ok, true, `${id} ${status}: ${result.reason}`);
  return result.ledger;
}

test('createCleanupPlan defaults to dry-run and an empty plan is valid', () => {
  const result = createCleanupPlan({ items: [] });

  assert.equal(result.ok, true);
  assert.equal(result.plan.dryRun, true);
  assert.equal(result.plan.total, 0);
  assert.deepEqual(result.plan.actions, []);
  assert.deepEqual(result.plan.blocked, []);
  assert.equal(Object.isFrozen(result.plan), true);
});

test('a verified proof puts an item in the actions in input order', () => {
  const plan = planOf([
    item('111', 'unlike'),
    item('222', 'unbookmark', 500),
    item('333', 'delete', 600),
  ]);

  assert.deepEqual(
    plan.actions.map((action) => `${action.kind}:${action.id}`),
    ['unlike:111', 'unbookmark:222', 'delete:333']
  );
  assert.deepEqual(plan.blocked, []);
  assert.equal(plan.total, 3);
  assert.deepEqual(plan.actions[0].proof, { verified: true, at: 1000 });
});

test('an item without a verified save is blocked, not actioned', () => {
  const plan = planOf([
    { id: '111', kind: 'unlike' },
    { id: '222', kind: 'delete', proof: { verified: false, at: 1000 } },
    item('333', 'unlike'),
  ]);

  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].id, '333');
  assert.deepEqual(
    plan.blocked.map((entry) => `${entry.id}:${entry.reason}`),
    ['111:unverified-save', '222:unverified-save']
  );
});

test('a malformed proof is treated as unverified, not as a bad item', () => {
  const proofs = [
    null,
    'yes',
    {},
    { verified: true },
    { verified: true, at: -1 },
    { verified: true, at: 1.5 },
    { verified: true, at: 1000, method: '' },
    { verified: true, at: 1000, method: 'a'.repeat(41) },
    { verified: true, at: 1000, method: 'a\u0001b' },
  ];

  for (const bad of proofs) {
    const plan = planOf([{ id: '111', kind: 'unlike', proof: bad }]);
    assert.equal(plan.actions.length, 0, JSON.stringify(bad));
    assert.equal(plan.blocked.length, 1, JSON.stringify(bad));
    assert.equal(plan.blocked[0].reason, 'unverified-save');
  }
});

test('a proof method is trimmed and kept', () => {
  const plan = planOf([{ id: '111', kind: 'delete', proof: proof(1000, '  bookmark  ') }]);

  assert.equal(plan.actions[0].proof.method, 'bookmark');
});

test('a malformed item fails the whole plan with its index', () => {
  const cases = [
    ['not an object', 'invalid-item'],
    [{ kind: 'unlike', proof: proof(1) }, 'invalid-id'],
    [{ id: '', kind: 'unlike', proof: proof(1) }, 'invalid-id'],
    [{ id: 'a'.repeat(101), kind: 'unlike', proof: proof(1) }, 'invalid-id'],
    [{ id: 'a\u0000b', kind: 'unlike', proof: proof(1) }, 'invalid-id'],
    [{ id: '111', kind: 'like', proof: proof(1) }, 'invalid-kind'],
    [{ id: '111', proof: proof(1) }, 'invalid-kind'],
  ];

  for (const [bad, reason] of cases) {
    const result = createCleanupPlan({ items: [item('000', 'unlike'), bad] });
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.equal(result.plan, null);
    assert.equal(result.reason, reason, JSON.stringify(bad));
    assert.equal(result.index, 1);
  }
});

test('a duplicate id fails the whole plan', () => {
  const result = createCleanupPlan({
    items: [item('111', 'unlike'), item('111', 'delete')],
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'duplicate-id');
  assert.equal(result.index, 1);
});

test('a duplicate id is caught across actions and blocked items', () => {
  const result = createCleanupPlan({
    items: [{ id: '111', kind: 'unlike' }, item('111', 'unlike')],
  });

  assert.equal(result.reason, 'duplicate-id');
});

test('a bad dryRun is refused', () => {
  for (const dryRun of ['true', 1, null]) {
    const result = createCleanupPlan({ items: [], dryRun });
    assert.equal(result.reason, 'invalid-dry-run', String(dryRun));
  }
  assert.equal(createCleanupPlan({ items: [], dryRun: false }).plan.dryRun, false);
});

test('items must be an array within the cap', () => {
  for (const items of [undefined, null, 'items', {}, 5]) {
    assert.equal(createCleanupPlan({ items }).reason, 'invalid-items', String(items));
  }

  const tooMany = Array.from({ length: 501 }, (_, index) => item(`id-${index}`, 'unlike'));
  assert.equal(createCleanupPlan({ items: tooMany }).reason, 'invalid-items');
});

test('createCleanupPlan fails closed on hostile input', () => {
  assert.equal(createCleanupPlan(null).reason, 'invalid-input');
  assert.equal(createCleanupPlan([]).reason, 'invalid-input');
  assert.equal(
    createCleanupPlan({
      get items() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-input'
  );
  assert.equal(
    createCleanupPlan({
      items: [
        {
          get id() {
            throw new Error('nope');
          },
        },
      ],
    }).reason,
    'invalid-item'
  );
});

test('createCleanupPlan never mutates the input', () => {
  const items = [item('111', 'unlike')];
  const before = JSON.stringify(items);

  createCleanupPlan({ items });

  assert.equal(JSON.stringify(items), before);
});

test('a dry-run plan authorizes its actions without confirmation', () => {
  const plan = planOf([item('111', 'unlike')]);
  const result = authorizeCleanup(plan);

  assert.equal(result.ok, true);
  assert.equal(result.mode, 'dry-run');
  assert.deepEqual(
    result.actions.map((action) => action.id),
    ['111']
  );
});

test('a live plan needs an explicit confirmation', () => {
  const plan = planOf([item('111', 'unlike')], { dryRun: false });

  for (const options of [undefined, null, {}, { confirmed: false }, { confirmed: 'true' }]) {
    const result = authorizeCleanup(plan, options);
    assert.equal(result.ok, false, JSON.stringify(options));
    assert.equal(result.mode, 'live');
    assert.equal(result.reason, 'confirmation-required');
    assert.deepEqual(result.actions, []);
  }

  const confirmed = authorizeCleanup(plan, { confirmed: true });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.mode, 'live');
  assert.equal(confirmed.actions.length, 1);
});

test('authorizeCleanup never returns a blocked item', () => {
  const plan = planOf([item('111', 'unlike'), { id: '222', kind: 'delete' }], { dryRun: false });
  const result = authorizeCleanup(plan, { confirmed: true });

  assert.deepEqual(
    result.actions.map((action) => action.id),
    ['111']
  );
  assert.equal(plan.blocked.length, 1);
});

test('createCleanupLedger starts every action pending and skips blocked items', () => {
  const plan = planOf([item('111', 'unlike'), { id: '222', kind: 'delete' }, item('333', 'unbookmark')]);
  const ledger = ledgerOf(plan);

  assert.deepEqual(ledger.order, ['111', '333']);
  assert.deepEqual(Object.keys(ledger.entries), ['111', '333']);
  for (const id of ledger.order) {
    assert.equal(ledger.entries[id].status, 'pending');
    assert.equal(ledger.entries[id].attempts, 0);
    assert.equal(ledger.entries[id].at, null);
    assert.equal(ledger.entries[id].error, null);
  }
  assert.equal(Object.isFrozen(ledger), true);
});

test('recordCleanupResult settles one item and never mutates the ledger', () => {
  const ledger = ledgerOf(planOf([item('111', 'unlike')]));
  const next = record(ledger, '111', 'done');

  assert.equal(next.entries['111'].status, 'done');
  assert.equal(next.entries['111'].attempts, 1);
  assert.equal(next.entries['111'].at, 2000);
  assert.equal(ledger.entries['111'].status, 'pending');
  assert.notEqual(next, ledger);
});

test('a failed item can be retried and keeps counting attempts', () => {
  let ledger = ledgerOf(planOf([item('111', 'unlike')]));
  ledger = record(ledger, '111', 'failed', { error: '  network  ' });
  ledger = record(ledger, '111', 'failed', { error: 'still limited' });

  assert.equal(ledger.entries['111'].status, 'failed');
  assert.equal(ledger.entries['111'].attempts, 2);
  assert.equal(ledger.entries['111'].error, 'still limited');

  ledger = record(ledger, '111', 'done');
  assert.equal(ledger.entries['111'].status, 'done');
  assert.equal(ledger.entries['111'].attempts, 3);
  assert.equal(ledger.entries['111'].error, null);
});

test('a settled item cannot be rewritten', () => {
  for (const settled of ['done', 'skipped']) {
    const ledger = record(ledgerOf(planOf([item('111', 'unlike')])), '111', settled);
    const result = recordCleanupResult(ledger, { id: '111', status: 'done', at: 3000 });

    assert.equal(result.ok, false, settled);
    assert.equal(result.reason, 'already-settled');
    assert.equal(result.ledger, null);
  }
});

test('recordCleanupResult validates the result', () => {
  const ledger = ledgerOf(planOf([item('111', 'unlike')]));

  assert.equal(recordCleanupResult(ledger, null).reason, 'invalid-result');
  assert.equal(recordCleanupResult(ledger, { id: '999', status: 'done', at: 1 }).reason, 'unknown-item');
  assert.equal(recordCleanupResult(ledger, { id: '111', status: 'pending', at: 1 }).reason, 'invalid-status');
  assert.equal(recordCleanupResult(ledger, { id: '111', status: 'done' }).reason, 'invalid-at');
  assert.equal(recordCleanupResult(ledger, { id: '111', status: 'done', at: 1, error: '' }).reason, 'invalid-error');
  assert.equal(
    recordCleanupResult(ledger, { id: '111', status: 'failed', at: 1, error: 'a'.repeat(201) }).reason,
    'invalid-error'
  );
  assert.equal(recordCleanupResult(null, { id: '111', status: 'done', at: 1 }).reason, 'invalid-ledger');
});

test('cleanupSummary splits removed and retained ids for dedupe safety', () => {
  let ledger = ledgerOf(planOf([item('111', 'unlike'), item('222', 'unlike'), item('333', 'unlike')]));
  ledger = record(ledger, '111', 'done');
  ledger = record(ledger, '222', 'failed', { error: 'blocked' });

  const summary = cleanupSummary(ledger);

  assert.deepEqual(summary.counts, { pending: 1, done: 1, failed: 1, skipped: 0 });
  assert.deepEqual(summary.removed, ['111']);
  assert.deepEqual(summary.retained, ['222', '333']);
});

test('nextCleanupAction takes pending first, then retries failures up to the cap', () => {
  let ledger = ledgerOf(planOf([item('111', 'unlike'), item('222', 'unlike')]));
  ledger = record(ledger, '111', 'done');

  assert.equal(nextCleanupAction(ledger).action.id, '222');

  ledger = record(ledger, '222', 'failed');
  assert.equal(nextCleanupAction(ledger).action.id, '222');

  ledger = record(ledger, '222', 'failed');
  assert.equal(nextCleanupAction(ledger).action, null);
  assert.equal(nextCleanupAction(ledger).reason, 'no-action');

  assert.equal(nextCleanupAction(ledger, { maxAttempts: 3 }).action.id, '222');
  assert.equal(nextCleanupAction(ledger, { maxAttempts: 0 }).reason, 'invalid-input');
});

test('a skipped item is settled and never returned', () => {
  const ledger = record(ledgerOf(planOf([item('111', 'unlike')])), '111', 'skipped');

  assert.equal(nextCleanupAction(ledger).action, null);
  assert.deepEqual(cleanupSummary(ledger).retained, ['111']);
});

test('cleanupAuditEntries covers settled actions and omits pending ones', () => {
  let ledger = ledgerOf(planOf([item('111', 'unlike'), item('222', 'unbookmark'), item('333', 'delete')]));
  ledger = record(ledger, '111', 'done');
  ledger = record(ledger, '222', 'failed', { error: 'rate limited' });

  const result = cleanupAuditEntries(ledger);

  assert.equal(result.ok, true);
  assert.equal(result.entries.length, 2);
  assert.deepEqual(
    result.entries.map((entry) => `${entry.level}:${entry.message}`),
    ['info:unliked 111', 'warn:cleanup failed for 222']
  );
  assert.deepEqual(result.entries[1].data, {
    id: '222',
    kind: 'unbookmark',
    status: 'failed',
    attempts: 1,
    error: 'rate limited',
  });
  assert.equal(result.entries[0].at, 2000);
});

test('audit entries are accepted by core/log appendEntry', () => {
  let ledger = ledgerOf(planOf([item('111', 'unlike')]));
  ledger = record(ledger, '111', 'done');

  const log = createLog().log;
  const entry = cleanupAuditEntries(ledger).entries[0];
  const appended = appendEntry(log, entry);

  assert.equal(appended.ok, true, appended.reason);
  assert.equal(appended.log.entries[0].type, 'cleanup');
  assert.equal(appended.log.entries[0].data.id, '111');
});

test('a tampered plan or ledger fails closed', () => {
  const plan = planOf([item('111', 'unlike'), { id: '222', kind: 'delete' }]);
  const tampered = { ...plan, total: plan.total + 1 };

  assert.equal(createCleanupLedger(tampered).reason, 'invalid-plan');
  assert.equal(authorizeCleanup(tampered).reason, 'invalid-plan');
  assert.equal(cleanupSummary(null).reason, 'invalid-ledger');
  assert.equal(nextCleanupAction({}).reason, 'invalid-ledger');
  assert.equal(cleanupAuditEntries({ order: ['111'], entries: {} }).reason, 'invalid-ledger');
});

test('the exported vocabularies are frozen', () => {
  assert.deepEqual([...KINDS], ['unlike', 'unbookmark', 'delete']);
  assert.equal(Object.isFrozen(KINDS), true);
});
