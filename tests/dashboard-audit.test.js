'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const log = require('../core/log.js');
const audit = require('../extension/dashboard/audit-model.js');

function event(overrides) {
  return {
    at: 1000,
    type: 'profile-added',
    level: 'info',
    message: 'Added @alice',
    ...overrides,
  };
}

test('a missing log is empty, not corrupt', () => {
  const state = audit.buildAuditState(null);
  assert.equal(state.ok, true);
  assert.equal(state.state, 'empty');
  assert.deepEqual(state.entries, []);
});

test('appendAudit starts a log and the viewer returns newest first', () => {
  const first = audit.appendAudit(null, event());
  assert.equal(first.ok, true, first.reason);
  assert.equal(first.log.nextSeq, 2);
  assert.equal(first.log.entries.length, 1);

  const second = audit.appendAudit(
    first.log,
    event({ at: 2000, type: 'profile-selected', message: 'Selected @alice' })
  );
  assert.equal(second.ok, true);

  const state = audit.buildAuditState({ value: second.log, revision: 2 });
  assert.equal(state.state, 'ok');
  assert.equal(state.total, 2);
  assert.deepEqual(
    state.entries.map((entry) => entry.message),
    ['Selected @alice', 'Added @alice']
  );
});

test('a corrupt stored log is reported and not overwritten by append', () => {
  const corrupt = { limit: 300, nextSeq: 1, dropped: 0, entries: [{ seq: 1 }] };
  const state = audit.buildAuditState({ value: corrupt, revision: 1 });
  assert.equal(state.ok, false);
  assert.equal(state.state, 'corrupt');

  const result = audit.appendAudit(corrupt, event());
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'corrupt');
});

test('appendAudit refuses a bad event and never invents a sequence', () => {
  const base = audit.appendAudit(null, event()).log;

  assert.equal(audit.appendAudit(base, null).reason, 'invalid-input');
  assert.equal(audit.appendAudit(base, event({ type: 'Bad Type' })).ok, false);
  assert.equal(audit.appendAudit(base, event({ message: '   ' })).ok, false);
  assert.equal(audit.appendAudit(base, event({ seq: 9 })).ok, false);
});

test('clearAudit empties entries but keeps the sequence', () => {
  const base = audit.appendAudit(null, event()).log;
  const cleared = audit.clearAudit(base);

  assert.equal(cleared.ok, true);
  assert.equal(cleared.log.nextSeq, 2);
  assert.deepEqual(cleared.log.entries, []);
  assert.equal(audit.buildAuditState({ value: cleared.log }).state, 'empty');
});

test('eviction is counted and the viewer stays bounded', () => {
  let current = log.createLog({ limit: 2 }).log;
  for (let index = 0; index < 3; index += 1) {
    current = audit.appendAudit(
      current,
      event({ at: 1000 + index, message: 'Entry ' + index })
    ).log;
  }

  const state = audit.buildAuditState({ value: current });
  assert.equal(state.total, 2);
  assert.equal(state.dropped, 1);
  assert.deepEqual(
    state.entries.map((entry) => entry.message),
    ['Entry 2', 'Entry 1']
  );
});

test('formatAt returns a time for a valid entry and null otherwise', () => {
  assert.equal(typeof audit.formatAt({ at: 1000 }), 'string');
  assert.equal(audit.formatAt(null), null);
  assert.equal(audit.formatAt({ at: 'soon' }), null);
});
