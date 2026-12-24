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

// ---------------------------------------------------------------------------
// Rebuild Stage B: tab scan state, save-proof, resumable record, delete gate
// ---------------------------------------------------------------------------

const NOW = Date.parse('2026-12-24T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function scanRow(id, extra = {}) {
  return { id, text: 'post ' + id, hasVideo: false, hasPhoto: false, at: null, ...extra };
}

test('runKey normalizes the handle and refuses bad ones', () => {
  assert.equal(model.runKey('Alice'), 'cleanup:alice');
  assert.equal(model.runKey('@ALICE'), 'cleanup:alice');
  assert.equal(model.runKey('  alice  '), 'cleanup:alice');
  for (const bad of ['', '@', 'bad handle', null, 42, 'a'.repeat(16)]) {
    assert.equal(model.runKey(bad), null, String(bad));
  }
});

test('scanItems validates tab rows and requires numeric status ids', () => {
  const ok = model.scanItems([
    { id: ' 1001 ', text: 'hi', hasVideo: true, at: NOW },
    { id: '1002', text: 7, hasPhoto: 'yes' },
  ]);
  assert.equal(ok.ok, true, ok.reason);
  assert.deepEqual(ok.items[0], {
    id: '1001',
    text: 'hi',
    at: NOW,
    hasVideo: true,
    hasPhoto: false,
  });
  assert.equal(ok.items[1].text, '');
  assert.equal(ok.items[1].at, null);
  assert.equal(ok.items[1].hasPhoto, false);

  assert.equal(model.scanItems(null).reason, 'invalid-rows');
  assert.equal(model.scanItems([null]).reason, 'invalid-item');
  assert.equal(model.scanItems([{ id: 'abc' }]).reason, 'invalid-id');
  assert.equal(model.scanItems([{ id: '1001' }, { id: '1001' }]).reason, 'duplicate-id');
  assert.equal(model.scanItems([{ id: '1001', at: -1 }]).reason, 'invalid-item');
  assert.equal(
    model.scanItems(Array.from({ length: 501 }, (_, index) => ({ id: String(index + 1) }))).reason,
    'invalid-rows'
  );
});

test('buildScanState turns likes into unlike and booksmarks into unbookmark', () => {
  const rows = [scanRow('1001'), scanRow('1002')];
  const likes = model.buildScanState({
    rows,
    surface: 'likes',
    rule: 'all',
    now: NOW,
    library: [{ statusId: '1001', availability: 'available' }],
  });
  assert.equal(likes.ok, true, likes.reason);
  assert.equal(likes.kind, 'unlike');
  assert.equal(likes.rule, 'all');
  assert.deepEqual(likes.actionable, ['1001']);
  assert.deepEqual(likes.blocked.map((item) => item.id), ['1002']);
  assert.deepEqual(
    likes.candidates.map((item) => [item.id, item.kind, item.verified, item.method]),
    [
      ['1001', 'unlike', true, 'library'],
      ['1002', 'unlike', false, null],
    ]
  );
  assert.equal(likes.counts.scanned, 2);
  assert.equal(likes.counts.candidates, 2);
  assert.equal(likes.counts.actionable, 1);
  assert.equal(likes.counts.blocked, 1);
  assert.equal(likes.next.id, '1001');
  assert.equal(likes.plan.dryRun, true);
  assert.equal(likes.plan.actions.length, 1);
  assert.equal(likes.plan.blocked[0].reason, 'unverified-save');

  const bookmarks = model.buildScanState({
    rows,
    surface: 'bookmarks',
    rule: 'all',
    now: NOW,
  });
  assert.equal(bookmarks.ok, true);
  assert.equal(bookmarks.kind, 'unbookmark');
  assert.equal(bookmarks.candidates[0].kind, 'unbookmark');
});

test('buildScanState proves saves from the general queue and photo pool', () => {
  const rows = [scanRow('1001'), scanRow('1002'), scanRow('1003')];
  const state = model.buildScanState({
    rows,
    surface: 'likes',
    rule: 'all',
    now: NOW,
    library: [],
    generalQueue: ['1002'],
    harvested: ['1003'],
  });
  assert.equal(state.ok, true, state.reason);
  assert.deepEqual(
    state.candidates.map((item) => [item.id, item.verified, item.method]),
    [
      ['1001', false, null],
      ['1002', true, 'general-queue'],
      ['1003', true, 'harvested'],
    ]
  );
  assert.deepEqual(state.actionable, ['1002', '1003']);
});

test('buildScanState rules: pastWeek, linkDeadEmbed and liveMedia fail closed', () => {
  const rows = [
    scanRow('1001', { at: NOW - 10 * DAY, hasPhoto: true }),
    scanRow('1002', { at: NOW - 2 * DAY }),
    scanRow('1003', { at: null, hasVideo: true }),
  ];
  const old = model.buildScanState({
    rows,
    surface: 'likes',
    rule: 'pastWeek',
    windowDays: 7,
    now: NOW,
  });
  assert.equal(old.ok, true);
  assert.deepEqual(old.candidates.map((c) => c.id), ['1001']);
  assert.deepEqual(
    old.skipped.map((s) => [s.id, s.reason]),
    [
      ['1002', 'too-recent'],
      ['1003', 'no-date'],
    ]
  );
  assert.equal(
    model.buildScanState({ rows, surface: 'likes', rule: 'pastWeek' }).reason,
    'invalid-now'
  );

  const deadRows = [scanRow('1001'), scanRow('1002'), scanRow('1003')];
  const dead = model.buildScanState({
    rows: deadRows,
    surface: 'likes',
    rule: 'linkDeadEmbed',
    now: NOW,
    library: [
      { statusId: '1001', availability: 'unavailable' },
      { statusId: '1002', availability: 'unknown' },
      { statusId: '1003', availability: 'available' },
    ],
  });
  assert.equal(dead.ok, true);
  assert.deepEqual(dead.candidates.map((c) => c.id), ['1001']);
  assert.deepEqual(dead.candidates[0].availability, 'unavailable');
  assert.deepEqual(
    dead.skipped.map((s) => [s.id, s.reason]),
    [
      ['1002', 'not-confirmed-dead'],
      ['1003', 'not-confirmed-dead'],
    ]
  );

  // A post missing from the Library is unknown, never confirmed dead.
  const unknown = model.buildScanState({
    rows: [scanRow('1001')],
    surface: 'likes',
    rule: 'linkDeadEmbed',
    now: NOW,
  });
  assert.equal(unknown.ok, true);
  assert.equal(unknown.candidates.length, 0);
  assert.equal(unknown.skipped[0].reason, 'not-confirmed-dead');

  const media = model.buildScanState({
    rows: [
      scanRow('1001', { hasVideo: true }),
      scanRow('1002'),
      scanRow('1003', { hasPhoto: true }),
    ],
    surface: 'likes',
    rule: 'liveMedia',
    now: NOW,
    library: [{ statusId: '1003', availability: 'unavailable' }],
  });
  assert.deepEqual(media.candidates.map((c) => c.id), ['1001']);
  assert.deepEqual(
    media.skipped.map((s) => [s.id, s.reason]),
    [
      ['1002', 'no-media'],
      ['1003', 'confirmed-dead'],
    ]
  );
});

test('buildScanState fails closed on bad input and never mutates it', () => {
  const base = { rows: [scanRow('1001')], surface: 'likes', rule: 'all', now: NOW };
  assert.equal(model.buildScanState(null).reason, 'invalid-input');
  assert.equal(model.buildScanState({ ...base, now: 'now' }).reason, 'invalid-now');
  assert.equal(model.buildScanState({ ...base, surface: 'home' }).reason, 'invalid-surface');
  assert.equal(model.buildScanState({ ...base, rule: 'nope' }).reason, 'invalid-rule');
  assert.equal(model.buildScanState({ ...base, rows: null }).reason, 'invalid-rows');
  assert.equal(model.buildScanState({ ...base, library: 'nope' }).reason, 'invalid-pools');
  assert.equal(model.buildScanState({ ...base, generalQueue: 'nope' }).reason, 'invalid-pools');

  const input = {
    rows: [scanRow('1001')],
    surface: 'likes',
    rule: 'firstN',
    count: 1,
    now: NOW,
    library: [{ statusId: '1001', availability: 'available' }],
    generalQueue: [],
    harvested: [],
  };
  const before = JSON.stringify(input);
  const state = model.buildScanState(input);
  assert.equal(state.ok, true);
  assert.equal(JSON.stringify(input), before);
});

test('runRecordValue and readRunRecord round-trip a valid ledger and fail closed on tampering', () => {
  const state = model.buildScanState({
    rows: [scanRow('1001'), scanRow('1002'), scanRow('1003')],
    surface: 'likes',
    rule: 'all',
    now: NOW,
    library: [{ statusId: '1001' }, { statusId: '1002' }],
  });
  assert.equal(state.ok, true);
  const built = model.runRecordValue({
    handle: 'Alice',
    surface: 'likes',
    items: state.candidates.map((candidate) => ({
      id: candidate.id,
      kind: candidate.kind,
      proof: candidate.proof,
    })),
    ledger: state.ledger,
    savedAt: NOW,
  });
  assert.equal(built.ok, true, built.reason);
  assert.equal(built.value.version, 1);
  assert.equal(built.value.handle, 'alice');
  assert.equal(built.value.surface, 'likes');
  assert.equal(built.value.ledger.order.length, 2);

  assert.equal(model.readRunRecord(null, 'alice').reason, 'missing');
  assert.equal(model.readRunRecord(built.value, 'bob').reason, 'handle-mismatch');
  assert.equal(model.readRunRecord(built.value, 'bad handle').reason, 'invalid-handle');
  assert.equal(model.readRunRecord({ ...built.value, version: 2 }, 'alice').reason, 'invalid-record');

  const read = model.readRunRecord(JSON.parse(JSON.stringify(built.value)), '@alice');
  assert.equal(read.ok, true, read.reason);
  assert.deepEqual(read.summary, { pending: 2, done: 0, failed: 0, skipped: 0 });
  assert.deepEqual(read.ledger.order, ['1001', '1002']);

  // Tampered ledger: order swapped, kind changed, or a "done" without attempts.
  const swapped = JSON.parse(JSON.stringify(built.value));
  swapped.ledger.order = ['1002', '1001'];
  assert.equal(model.readRunRecord(swapped, 'alice').ok, false);

  const wrongKind = JSON.parse(JSON.stringify(built.value));
  wrongKind.ledger.entries['1001'].kind = 'delete';
  assert.equal(model.readRunRecord(wrongKind, 'alice').ok, false);

  const noAttempts = JSON.parse(JSON.stringify(built.value));
  noAttempts.ledger.entries['1001'].status = 'done';
  noAttempts.ledger.entries['1001'].at = NOW;
  assert.equal(model.readRunRecord(noAttempts, 'alice').ok, false);

  const badKind = JSON.parse(JSON.stringify(built.value));
  badKind.items[0].kind = 'delete';
  assert.equal(model.readRunRecord(badKind, 'alice').ok, false);
});

test('recordRunResults maps rail outcomes and rebuilds a resumable ledger', () => {
  const state = model.buildScanState({
    rows: ['1', '2', '3', '4', '5'].map((id) => scanRow(id)),
    surface: 'bookmarks',
    rule: 'firstN',
    count: 4,
    now: NOW,
    generalQueue: ['1', '2', '3', '4'],
  });
  assert.equal(state.ok, true);
  assert.equal(state.actionable.length, 4);
  const before = JSON.stringify(state.ledger);

  const recorded = model.recordRunResults(
    state.ledger,
    [
      { statusId: '1', outcome: 'done' },
      { statusId: '2', outcome: 'already' },
      { statusId: '3', outcome: 'missing' },
    ],
    NOW + 1000
  );
  assert.equal(recorded.ok, true, recorded.reason);
  assert.equal(recorded.applied, 3);
  assert.equal(JSON.stringify(state.ledger), before);
  assert.equal(recorded.ledger.entries['1'].status, 'done');
  assert.equal(recorded.ledger.entries['1'].kind, 'unbookmark');
  assert.equal(recorded.ledger.entries['1'].at, NOW + 1000);
  assert.equal(recorded.ledger.entries['2'].status, 'skipped');
  assert.equal(recorded.ledger.entries['2'].error, 'already');
  assert.equal(recorded.ledger.entries['3'].status, 'failed');
  assert.equal(recorded.ledger.entries['3'].error, 'not-found');
  assert.equal(recorded.ledger.entries['3'].attempts, 1);
  assert.equal(recorded.ledger.entries['4'].status, 'pending');

  // Round-trip through a stored record keeps the settled state.
  const saved = model.runRecordValue({
    handle: 'alice',
    surface: 'bookmarks',
    items: state.candidates.map((c) => ({ id: c.id, kind: c.kind, proof: c.proof })),
    ledger: recorded.ledger,
    savedAt: NOW + 1000,
  });
  assert.equal(saved.ok, true, saved.reason);
  const read = model.readRunRecord(JSON.parse(JSON.stringify(saved.value)), 'alice');
  assert.equal(read.ok, true, read.reason);
  assert.deepEqual(read.summary, { pending: 1, done: 1, failed: 1, skipped: 1 });
});

test('recordRunResults fails the whole call on any bad or repeated outcome', () => {
  const state = model.buildScanState({
    rows: [scanRow('1'), scanRow('2')],
    surface: 'likes',
    rule: 'all',
    now: NOW,
    library: ['1', '2'],
  });
  assert.equal(state.ok, true);
  assert.equal(model.recordRunResults(state.ledger, 'nope', NOW).reason, 'invalid-results');
  assert.equal(model.recordRunResults(state.ledger, [], -1).reason, 'invalid-now');
  assert.equal(
    model.recordRunResults(state.ledger, [{ statusId: '1', outcome: 'exploded' }], NOW).reason,
    'invalid-outcome'
  );
  assert.equal(
    model.recordRunResults(state.ledger, [{ statusId: '999', outcome: 'done' }], NOW).reason,
    'unknown-item'
  );
  const repeated = model.recordRunResults(
    state.ledger,
    [
      { statusId: '1', outcome: 'done' },
      { statusId: '1', outcome: 'done' },
    ],
    NOW
  );
  assert.equal(repeated.ok, false);
  assert.equal(repeated.reason, 'already-settled');
  assert.equal(repeated.index, 1);
  assert.equal(repeated.ledger, null);

  // Already settled in the input ledger also refuses.
  const once = model.recordRunResults(state.ledger, [{ statusId: '1', outcome: 'done' }], NOW);
  assert.equal(once.ok, true);
  assert.equal(
    model.recordRunResults(once.ledger, [{ statusId: '1', outcome: 'failed' }], NOW).reason,
    'already-settled'
  );
});

test('nextBatch returns at most 25 ids in ledger order and retries failures once', () => {
  const rows = Array.from({ length: 30 }, (_, index) => scanRow(String(index + 1)));
  const state = model.buildScanState({
    rows,
    surface: 'likes',
    rule: 'firstN',
    count: 30,
    now: NOW,
    library: rows.map((row) => row.id),
  });
  assert.equal(state.actionable.length, 30);
  const first = model.nextBatch(state.ledger);
  assert.equal(first.ok, true);
  assert.equal(first.ids.length, 25);
  assert.equal(first.ids[0], '1');
  assert.equal(first.ids[24], '25');

  // Limit must be 1-25.
  assert.equal(model.nextBatch(state.ledger, 0).reason, 'invalid-limit');
  assert.equal(model.nextBatch(state.ledger, 26).reason, 'invalid-limit');
  assert.equal(model.nextBatch(state.ledger, 1.5).reason, 'invalid-limit');
  assert.deepEqual(model.nextBatch(state.ledger, 2).ids, ['1', '2']);
  assert.equal(model.nextBatch('nope').reason, 'invalid-ledger');

  // A failed item with attempts left leads the next batch; exhausted fails drop out.
  const failedOnce = model.recordRunResults(
    state.ledger,
    [
      { statusId: '1', outcome: 'done' },
      { statusId: '2', outcome: 'missing' },
    ],
    NOW
  );
  assert.equal(failedOnce.ok, true);
  const next = model.nextBatch(failedOnce.ledger, 3);
  assert.deepEqual(next.ids, ['2', '3', '4']);
  assert.equal(next.entries[0].status, 'failed');

  const failedTwice = model.recordRunResults(
    failedOnce.ledger,
    [{ statusId: '2', outcome: 'failed' }],
    NOW + 1
  );
  assert.equal(failedTwice.ok, true);
  assert.equal(failedTwice.ledger.entries['2'].attempts, 2);
  const after = model.nextBatch(failedTwice.ledger, 3);
  assert.deepEqual(after.ids, ['3', '4', '5']);
});

test('prepareDeleteRun requires the typed confirmation and confirmed-dead items, and still never executes', () => {
  const items = [{ id: '1001', availability: 'unavailable' }];
  assert.equal(
    model.prepareDeleteRun({ handle: 'alice', confirmation: 'cleanup @bob', items }).reason,
    'confirmation-required'
  );
  assert.equal(
    model.prepareDeleteRun({ handle: 'alice', confirmation: 'cleanup alice', items }).reason,
    'confirmation-required'
  );
  assert.equal(
    model.prepareDeleteRun({ handle: 'alice', confirmation: 'cleanup @alice', items: [] }).reason,
    'empty'
  );
  for (const availability of ['unknown', 'available', undefined, null, 'dead']) {
    const result = model.prepareDeleteRun({
      handle: 'alice',
      confirmation: 'cleanup @alice',
      items: [{ id: '1001', availability }],
    });
    assert.equal(result.ok, false, String(availability));
    assert.equal(result.reason, 'delete-not-confirmed', String(availability));
    assert.equal(result.executable, false);
  }
  assert.equal(
    model.prepareDeleteRun({
      handle: 'alice',
      confirmation: 'cleanup @alice',
      items: [{ id: '1001', availability: 'unavailable' }, { id: '1001', availability: 'unavailable' }],
    }).reason,
    'duplicate-id'
  );
  assert.equal(
    model.prepareDeleteRun({ handle: 'bad handle', confirmation: 'cleanup @bad handle', items }).reason,
    'invalid-handle'
  );

  const passed = model.prepareDeleteRun({
    handle: '@Alice',
    confirmation: 'cleanup @alice',
    items: [
      { id: '1001', availability: 'unavailable' },
      { id: '1002', availability: 'unavailable' },
    ],
  });
  assert.equal(passed.ok, true);
  assert.deepEqual(passed.ids, ['1001', '1002']);
  assert.equal(passed.executable, false);
  assert.equal(passed.runnable, false);
  assert.equal(passed.reason, 'delete-not-verified');
});
